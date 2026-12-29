/**
 * gsheet-sync.js - Đồng bộ đơn hàng song song lên Google Sheet (chia mỗi năm 1 trang tính: HoaDon_2026, HoaDon_2027...)
 * và cung cấp API truy vấn trực tiếp Google Sheet cho Bot BÁO MINI (ưu tiên dữ liệu nội bộ trước khi trùng MaDon).
 */
(function (global) {
  'use strict';

  const Store = global.AppStore;
  const C = global.AppCalc;

  const SHEET_HEADERS = [
    'MaDon', 'Ngay', 'Gio', 'SDT', 'KhachHang',
    'DoanhThu', 'PhuThu', 'GiamGia', 'DungVi', 'ThucThuDon',
    'TraTruoc', 'PhuongThuc', 'DaThanhToan', 'LaiRong', 'GhiChu'
  ];

  function getConfig() {
    return (Store && Store.getGoogleSheetConfig && Store.getGoogleSheetConfig()) || {
      enabled: false,
      webAppUrl: '',
      secretToken: '',
      sheetName: 'HoaDon'
    };
  }

  function isReady() {
    const cfg = getConfig();
    return Boolean(cfg.enabled && cfg.webAppUrl && cfg.secretToken);
  }

  function canQuerySheet() {
    const cfg = getConfig();
    return Boolean(cfg.webAppUrl && cfg.secretToken);
  }

  function resolveYearSheetName(baseName, dateStr) {
    const raw = String(baseName || 'HoaDon').trim() || 'HoaDon';
    const prefix = raw.replace(/_\d{4}$/, '') || 'HoaDon';
    const m = String(dateStr || '').trim().match(/^(\d{4})/);
    const year = (m && Number(m[1]) >= 2000 && Number(m[1]) <= 2100)
      ? m[1]
      : String(new Date().getFullYear());
    return `${prefix}_${year}`;
  }

  /**
   * Chuẩn hóa 1 đơn hàng sang đúng 15 cột của Google Sheet.
   */
  function mapOrderToSheetRow(order) {
    const o = order || {};
    const pubNote = String(o.publicNote || '').trim();
    const intNote = String(o.note || '').trim();
    let mergedNote = '';
    if (pubNote && intNote) {
      mergedNote = `[Công khai] ${pubNote} | [Nội bộ] ${intNote}`;
    } else {
      mergedNote = pubNote || intNote;
    }

    const revenue = C.toNonNegativeNumber(o.revenue !== undefined ? o.revenue : o.total);
    const orderNetTotal = C.toNonNegativeNumber(o.orderNetTotal !== undefined ? o.orderNetTotal : o.total);

    return {
      MaDon: String(o.id || '').trim(),
      Ngay: String(o.date || '').trim(),
      Gio: String(o.time || '').trim(),
      SDT: String(o.phone || '').trim(),
      KhachHang: String(o.customerName || 'Khách lẻ').trim(),
      DoanhThu: revenue,
      PhuThu: C.toNonNegativeNumber(o.surcharge),
      GiamGia: C.toNonNegativeNumber(o.discount),
      DungVi: C.toNonNegativeNumber(o.creditUsed),
      ThucThuDon: orderNetTotal,
      TraTruoc: C.toNonNegativeNumber(o.prepaid),
      PhuongThuc: String(o.paymentMethod || 'CASH').trim(),
      DaThanhToan: o.isPaid ? 'TRUE' : 'FALSE',
      LaiRong: Number(o.netProfit || 0),
      GhiChu: mergedNote
    };
  }

  /**
   * Gộp kết quả truy vấn nội bộ và Google Sheet:
   * - Luôn ưu tiên bản ghi NỘI BỘ lên trước (nhanh & đầy đủ chi tiết mã thẻ/hành động).
   * - Tự loại bỏ các đơn trên Sheet bị trùng MaDon với nội bộ.
   */
  function mergeLocalAndSheetOrders(localOrders, sheetRows) {
    const localList = Array.isArray(localOrders) ? localOrders : [];
    const sheetList = Array.isArray(sheetRows) ? sheetRows : [];
    const seenIds = new Set(localList.map(o => String(o.id || o.MaDon || '').trim().toUpperCase()).filter(Boolean));
    const sheetOnly = sheetList.filter(r => {
      const id = String(r.MaDon || r.id || '').trim().toUpperCase();
      if (!id || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    });
    return { localList, sheetOnly };
  }

  async function postToAppsScript(payload, overrideCfg) {
    const cfg = overrideCfg || getConfig();
    if (!cfg || !cfg.webAppUrl) {
      throw new Error('Chưa nhập Web App URL của Google Apps Script.');
    }
    if (!cfg.secretToken) {
      throw new Error('Chưa nhập Mã bí mật (Secret Token).');
    }

    const body = JSON.stringify({
      ...payload,
      token: cfg.secretToken,
      sheetName: cfg.sheetName || 'HoaDon'
    });

    const resp = await fetch(cfg.webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body
    });

    const text = await resp.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('Phản hồi từ Apps Script không phải JSON hợp lệ. Hãy kiểm tra quyền triển khai Web App là "Bất kỳ ai (Anyone)".');
    }
    if (!data || data.ok === false) {
      throw new Error((data && data.error) || 'Apps Script trả về lỗi không xác định.');
    }
    return data;
  }

  async function testGoogleSheetConnection(overrideCfg) {
    const cfg = overrideCfg || getConfig();
    return postToAppsScript({ action: 'ping' }, cfg);
  }

  async function queryOrdersFromSheet(queryType, queryText, extraOpts) {
    if (!canQuerySheet()) {
      throw new Error('Chưa cấu hình Google Sheet (Web App URL & Mã bí mật) trong Cài đặt → Dữ liệu.');
    }
    const opts = extraOpts || {};
    return postToAppsScript({
      action: 'query',
      queryType: queryType || 'auto',
      q: String(queryText || '').trim(),
      limit: opts.limit || 25,
      date: opts.date || '',
      year: opts.year || '',
      excludeIds: Array.isArray(opts.excludeIds) ? opts.excludeIds : []
    });
  }

  async function syncSingleOrder(order) {
    if (!isReady() || !order || !order.id) return null;
    try {
      return await postToAppsScript({
        action: 'upsert',
        row: mapOrderToSheetRow(order)
      });
    } catch (err) {
      console.warn('[GoogleSheet Sync] Lỗi đồng bộ đơn', order.id, err);
      return null;
    }
  }

  async function deleteSingleOrder(orderId, orderDate) {
    if (!isReady() || !orderId) return null;
    try {
      return await postToAppsScript({
        action: 'delete',
        MaDon: String(orderId).trim(),
        Ngay: String(orderDate || '').trim()
      });
    } catch (err) {
      console.warn('[GoogleSheet Sync] Lỗi xóa đơn trên Sheet', orderId, err);
      return null;
    }
  }

  async function syncAllOrdersToGoogleSheet() {
    const cfg = getConfig();
    if (!cfg.webAppUrl || !cfg.secretToken) {
      alert('Vui lòng nhập Web App URL và Mã bí mật Google Sheet rồi bấm Lưu cấu hình trước.');
      return;
    }

    const allOrders = Store.getAllHistory()
      .slice()
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

    if (allOrders.length === 0) {
      alert('Chưa có đơn hàng nào trên máy để đồng bộ lên Google Sheet.');
      return;
    }

    if (!confirm(`Đồng bộ toàn bộ ${allOrders.length} đơn hàng hiện có lên Google Sheet (tự chia theo từng năm ${cfg.sheetName || 'HoaDon'}_YYYY)?`)) {
      return;
    }

    if (global.AppUI) global.AppUI.openProgress(`Đang đồng bộ ${allOrders.length} đơn lên Google Sheet...`, 5);

    const batchSize = 50;
    let totalInserted = 0;
    let totalUpdated = 0;
    const touchedSet = new Set();

    try {
      for (let i = 0; i < allOrders.length; i += batchSize) {
        const slice = allOrders.slice(i, i + batchSize).map(mapOrderToSheetRow);
        const res = await postToAppsScript({ action: 'batchUpsert', rows: slice }, cfg);
        totalInserted += Number(res.inserted || 0);
        totalUpdated += Number(res.updated || 0);
        if (Array.isArray(res.sheets)) res.sheets.forEach(s => touchedSet.add(s));
        const done = Math.min(i + slice.length, allOrders.length);
        const pct = Math.round((done / allOrders.length) * 100);
        if (global.AppUI) {
          global.AppUI.updateProgress(pct, `Đã gửi ${done}/${allOrders.length} đơn (Thêm mới: ${totalInserted}, Cập nhật: ${totalUpdated})...`);
        }
      }
      const sheetsTxt = touchedSet.size > 0 ? ` [${Array.from(touchedSet).join(', ')}]` : '';
      if (global.AppUI) {
        global.AppUI.updateProgress(100, `✅ Hoàn tất đồng bộ Google Sheet${sheetsTxt}! Thêm mới: ${totalInserted}, Cập nhật: ${totalUpdated}.`);
      }
    } catch (err) {
      alert('Lỗi đồng bộ Google Sheet: ' + err.message);
    }
  }

  function bindStoreEvents() {
    if (!Store || !Store.on) return;
    Store.on('order:saved', (order) => {
      if (!isReady()) return;
      syncSingleOrder(order);
    });
    Store.on('order:deleted', ({ id, date }) => {
      if (!isReady()) return;
      deleteSingleOrder(id, date);
    });
  }

  bindStoreEvents();

  const AppGSheet = {
    SHEET_HEADERS,
    getConfig,
    isReady,
    canQuerySheet,
    resolveYearSheetName,
    mapOrderToSheetRow,
    mergeLocalAndSheetOrders,
    testGoogleSheetConnection,
    queryOrdersFromSheet,
    syncSingleOrder,
    deleteSingleOrder,
    syncAllOrdersToGoogleSheet
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppGSheet;
  } else {
    global.AppGSheet = AppGSheet;
  }
})(typeof window !== 'undefined' ? window : globalThis);
