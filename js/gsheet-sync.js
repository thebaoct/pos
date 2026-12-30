/**
 * gsheet-sync.js (v3) - Đồng bộ song song đầy đủ như Firebase lên Google Sheet qua Apps Script:
 * - Tách cấu hình Google Sheet theo từng tài khoản (uid) để không đẩy nhầm Sheet giữa các cửa hàng.
 * - Bắt trọn mọi sự kiện AppStore (Đơn hàng 15 cột + cột 16 ChiTietDon_JSON, Cấu hình, Sản phẩm, Kho thẻ, Khách hàng, Công nợ, Ví).
 * - Gom gói thông minh (Debounce 1.8 giây) thành 1 request batchSync duy nhất chống nghẽn LockService.
 * - Hàng đợi gửi bù bền vững khi rớt mạng (Retry Queue) + đèn trạng thái trực tiếp trên thanh Topbar.
 * - Đồng bộ toàn bộ lên Sheet & Khôi phục toàn bộ cửa hàng từ Sheet (chạy độc lập kể cả khi Firebase chết).
 */
(function (global) {
  'use strict';

  const Store = global.AppStore;
  const C = global.AppCalc;
  const Schema = global.AppSchema;

  const SHEET_HEADERS = [
    'MaDon', 'Ngay', 'Gio', 'SDT', 'KhachHang',
    'DoanhThu', 'PhuThu', 'GiamGia', 'DungVi', 'ThucThuDon',
    'TraTruoc', 'PhuongThuc', 'DaThanhToan', 'LaiRong', 'GhiChu'
  ];

  const SCOPED_CONFIGS_KEY = 'thebao_gsheet_configs_by_uid_v1';
  const RETRY_QUEUE_PREFIX = 'thebao_gsheet_retry_queue_v1_';
  const DEBOUNCE_MS = 1800;

  let currentAccountScope = 'offline';
  let suppressDepth = 0;
  let debounceTimer = null;
  let isFlushing = false;
  let retryQueue = []; // [{ key, op }]
  let memoryScopedConfigs = {};

  function isSuppressed() {
    return suppressDepth > 0;
  }

  function setSuppressSync(flag) {
    if (flag) suppressDepth++;
    else suppressDepth = Math.max(0, suppressDepth - 1);
  }

  function readScopedConfigMap() {
    try {
      if (typeof global.localStorage !== 'undefined') {
        const raw = global.localStorage.getItem(SCOPED_CONFIGS_KEY);
        if (raw) {
          memoryScopedConfigs = JSON.parse(raw) || {};
          return memoryScopedConfigs;
        }
      }
    } catch (e) {}
    return memoryScopedConfigs;
  }

  function writeScopedConfigMap(map) {
    memoryScopedConfigs = Object.assign({}, map || {});
    try {
      if (typeof global.localStorage !== 'undefined') {
        global.localStorage.setItem(SCOPED_CONFIGS_KEY, JSON.stringify(memoryScopedConfigs));
      }
    } catch (e) {}
  }

  function getQueueStorageKey(scope) {
    return RETRY_QUEUE_PREFIX + String(scope || currentAccountScope || 'offline');
  }

  function loadRetryQueue(scope) {
    try {
      if (typeof global.localStorage === 'undefined') return [];
      const raw = global.localStorage.getItem(getQueueStorageKey(scope));
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function persistRetryQueue() {
    try {
      if (typeof global.localStorage !== 'undefined') {
        global.localStorage.setItem(getQueueStorageKey(currentAccountScope), JSON.stringify(retryQueue));
      }
    } catch (e) {}
  }

  function getConfig() {
    const map = readScopedConfigMap();
    if (map[currentAccountScope]) {
      return Object.assign({ enabled: false, webAppUrl: '', secretToken: '', sheetName: 'HoaDon' }, map[currentAccountScope]);
    }
    // Fallback sang cấu hình mặc định trong Store CHỈ khi ở chế độ offline hoặc lần đầu nâng cấp từ bản cũ cùng tài khoản
    if (currentAccountScope === 'offline' && Store && Store.getGoogleSheetConfig) {
      return Store.getGoogleSheetConfig();
    }
    return { enabled: false, webAppUrl: '', secretToken: '', sheetName: 'HoaDon' };
  }

  function saveScopedConfig(cfg) {
    const clean = Object.assign({ enabled: false, webAppUrl: '', secretToken: '', sheetName: 'HoaDon' }, cfg || {});
    const map = readScopedConfigMap();
    map[currentAccountScope] = clean;
    writeScopedConfigMap(map);
    if (Store && Store.saveGoogleSheetConfig) {
      Store.saveGoogleSheetConfig(clean);
    }
    updateTopbarStatus();
    if (clean.enabled && retryQueue.length > 0) {
      scheduleFlush(300);
    }
    return clean;
  }

  /**
   * Chuyển phạm vi tài khoản (uid Firebase hoặc 'offline'):
   * - Đảm bảo mỗi cửa hàng/uid có bộ cấu hình Google Sheet & hàng đợi gửi bù riêng biệt,
   *   không bao giờ đẩy nhầm đơn của cửa hàng B sang Sheet của cửa hàng A!
   */
  function setAccountScope(uid) {
    const nextScope = String(uid || 'offline').trim() || 'offline';
    const prevScope = currentAccountScope;

    // Di chuyển 1 lần cấu hình cũ (nếu bản trước chưa gắn uid) vào tài khoản đầu tiên đang dùng
    if (nextScope !== 'offline') {
      const map = readScopedConfigMap();
      if (!map[nextScope] && Object.keys(map).length === 0 && Store && Store.getGoogleSheetConfig) {
        const legacy = Store.getGoogleSheetConfig();
        const lastUid = typeof global.localStorage !== 'undefined' ? global.localStorage.getItem('thebao_last_uid_v1') : null;
        if (legacy && legacy.webAppUrl && (!lastUid || lastUid === nextScope)) {
          map[nextScope] = legacy;
          writeScopedConfigMap(map);
        }
      }
    }

    currentAccountScope = nextScope;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    // Nạp đúng hàng đợi retry & cấu hình của tài khoản mới
    retryQueue = loadRetryQueue(nextScope);
    const activeCfg = getConfig();
    if (Store && Store.saveGoogleSheetConfig) {
      Store.saveGoogleSheetConfig(activeCfg);
    }
    updateTopbarStatus();

    if (prevScope !== nextScope && activeCfg.enabled && retryQueue.length > 0) {
      scheduleFlush(1000);
    }
    return activeCfg;
  }

  function clearPendingQueueForCurrentScope() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    retryQueue = [];
    persistRetryQueue();
    updateTopbarStatus();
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
   * Chuẩn hóa 1 đơn hàng sang đúng 15 cột báo cáo gốc + cột 16 ChiTietDon_JSON.
   */
  function mapOrderToSheetRow(order, includeDetailJson) {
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

    const row = {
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

    if (includeDetailJson) {
      row.ChiTietDon_JSON = JSON.stringify({
        items: Array.isArray(o.items) ? o.items : [],
        subTotal: C.toNonNegativeNumber(o.subTotal !== undefined ? o.subTotal : revenue),
        selectedBank: Number(o.selectedBank) || 1,
        publicNote: pubNote,
        internalNote: intNote,
        createdAt: o.createdAt || ''
      });
    }
    return row;
  }

  function sheetRowToStoreOrder(r) {
    let detail = {};
    if (r && r.ChiTietDon_JSON) {
      try { detail = JSON.parse(r.ChiTietDon_JSON); } catch (e) {}
    }
    const raw = {
      id: r.MaDon,
      date: r.Ngay,
      time: r.Gio || '00:00:00',
      phone: r.SDT,
      customerName: r.KhachHang || 'Khách lẻ',
      items: Array.isArray(detail.items) ? detail.items : [],
      subTotal: detail.subTotal !== undefined ? detail.subTotal : Number(r.DoanhThu) || 0,
      revenue: Number(r.DoanhThu) || 0,
      surcharge: Number(r.PhuThu) || 0,
      discount: Number(r.GiamGia) || 0,
      creditUsed: Number(r.DungVi) || 0,
      orderNetTotal: Number(r.ThucThuDon) || 0,
      total: Number(r.ThucThuDon) || 0,
      prepaid: Number(r.TraTruoc) || 0,
      paymentMethod: r.PhuongThuc || 'CASH',
      selectedBank: Number(detail.selectedBank) || 1,
      isPaid: Boolean(r.DaThanhToan),
      netProfit: Number(r.LaiRong) || 0,
      publicNote: detail.publicNote !== undefined ? detail.publicNote : '',
      note: detail.internalNote !== undefined ? detail.internalNote : (r.GhiChu || ''),
      createdAt: detail.createdAt || ''
    };
    return Schema ? Schema.normalizeOrder(raw) : raw;
  }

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

  // ==================== ĐÈN TRẠNG THÁI TOPBAR ====================
  function updateTopbarStatus(customState) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('gsheetStatusBadge');
    if (!el) return;
    const cfg = getConfig();
    if (!cfg.webAppUrl) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'inline-flex';

    if (!cfg.enabled) {
      el.textContent = 'Sheet: Đang tắt';
      el.className = 'cloud-badge offline';
      return;
    }
    if (customState === 'syncing' || isFlushing) {
      el.textContent = `Sheet: Đang gửi (${retryQueue.length})...`;
      el.className = 'cloud-badge warn';
      return;
    }
    if (retryQueue.length > 0) {
      el.textContent = `Sheet: ${retryQueue.length} mục chờ gửi`;
      el.className = 'cloud-badge warn';
      return;
    }
    el.textContent = 'Sheet: OK';
    el.className = 'cloud-badge online';
  }

  // ==================== GOM GÓI (DEBOUNCE) & HÀNG ĐỢI GỬI BÙ ====================
  function enqueueOp(dedupeKey, opPayload) {
    if (!isReady() || isSuppressed()) return;
    const idx = retryQueue.findIndex(item => item.key === dedupeKey);
    if (idx !== -1) {
      retryQueue[idx] = { key: dedupeKey, op: opPayload };
    } else {
      retryQueue.push({ key: dedupeKey, op: opPayload });
    }
    persistRetryQueue();
    updateTopbarStatus();
    scheduleFlush(DEBOUNCE_MS);
  }

  function scheduleFlush(delayMs) {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      flushPendingQueue(true);
    }, delayMs);
  }

  async function flushPendingQueue(silent) {
    if (!isReady() || retryQueue.length === 0 || isFlushing) {
      updateTopbarStatus();
      return { ok: true, sent: 0 };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      updateTopbarStatus();
      if (!silent) alert('Máy đang mất kết nối mạng. Hàng đợi sẽ tự gửi bù ngay khi có mạng lại.');
      return { ok: false, sent: 0 };
    }

    isFlushing = true;
    updateTopbarStatus('syncing');

    const snapshot = retryQueue.slice(0, 40);
    try {
      await postToAppsScript({
        action: 'batchSync',
        ops: snapshot.map(x => x.op)
      });
      // Xóa đúng các mục vừa gửi thành công khỏi đầu hàng đợi (giữ lại các mục mới phát sinh trong lúc đang gửi)
      const sentRefs = new Set(snapshot);
      retryQueue = retryQueue.filter(item => !sentRefs.has(item));
      persistRetryQueue();
      isFlushing = false;
      updateTopbarStatus();

      if (retryQueue.length > 0) {
        scheduleFlush(600);
      } else if (!silent && global.AppPOS && global.AppPOS.showToast) {
        global.AppPOS.showToast(`✅ Đã gửi bù ${snapshot.length} thay đổi lên Google Sheet!`);
      }
      return { ok: true, sent: snapshot.length };
    } catch (err) {
      console.warn('[GoogleSheet Queue] Gửi bù tạm thất bại, giữ lại trong hàng đợi:', err);
      isFlushing = false;
      updateTopbarStatus();
      if (!silent) alert('Chưa gửi bù được lên Google Sheet: ' + err.message);
      return { ok: false, sent: 0, error: err.message };
    }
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
    return postToAppsScript({ action: 'ping' }, overrideCfg || getConfig());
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

  // ==================== ĐỒNG BỘ TOÀN BỘ LÊN SHEET & KHÔI PHỤC TỪ SHEET ====================
  async function syncAllOrdersToGoogleSheet() {
    const cfg = getConfig();
    if (!cfg.webAppUrl || !cfg.secretToken) {
      alert('Vui lòng nhập Web App URL và Mã bí mật Google Sheet rồi bấm Lưu cấu hình trước.');
      return;
    }

    const ops = [];
    ops.push({ op: 'config_upsert', key: 'StoreConfig', value: Store.getStoreConfig() });
    ops.push({ op: 'config_upsert', key: 'ProductCatalog', value: Store.getCatalog() });

    const inv = Store.getInventory();
    for (const [skuKey, cards] of Object.entries(inv)) {
      if (Array.isArray(cards) && cards.length > 0) {
        ops.push({ op: 'inventory_upsert', skuKey, cards });
      }
    }

    for (const c of Object.values(Store.getCustomers())) {
      ops.push({ op: 'customer_upsert', customer: c });
    }

    for (const d of Store.getDebts()) {
      ops.push({ op: 'debt_upsert', debt: d });
    }

    for (const [phone, balance] of Object.entries(Store.getCustomerCredits())) {
      if (balance > 0) {
        ops.push({ op: 'credit_upsert', phone, balance });
      }
    }

    const allOrders = Store.getAllHistory()
      .slice()
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    for (const o of allOrders) {
      ops.push({ op: 'order_upsert', row: mapOrderToSheetRow(o, true) });
    }

    if (!confirm(`Đồng bộ TOÀN BỘ dữ liệu (${allOrders.length} đơn hàng + Cấu hình + Sản phẩm + Kho thẻ + Khách hàng + Công nợ + Ví) lên Google Sheet?`)) {
      return;
    }

    if (global.AppUI) global.AppUI.openProgress(`Đang đồng bộ ${ops.length} mục lên Google Sheet...`, 5);
    const batchSize = 40;
    const touchedSet = new Set();

    try {
      for (let i = 0; i < ops.length; i += batchSize) {
        const slice = ops.slice(i, i + batchSize);
        const res = await postToAppsScript({ action: 'batchSync', ops: slice }, cfg);
        if (Array.isArray(res.sheets)) res.sheets.forEach(s => touchedSet.add(s));
        const done = Math.min(i + slice.length, ops.length);
        const pct = Math.round((done / ops.length) * 100);
        if (global.AppUI) {
          global.AppUI.updateProgress(pct, `Đã gửi ${done}/${ops.length} mục lên Google Sheet...`);
        }
      }
      clearPendingQueueForCurrentScope();
      if (global.AppUI) {
        global.AppUI.updateProgress(100, `✅ Hoàn tất đồng bộ toàn bộ lên Google Sheet [${Array.from(touchedSet).join(', ')}]!`);
      }
    } catch (err) {
      alert('Lỗi đồng bộ toàn bộ lên Google Sheet: ' + err.message);
    }
  }

  async function restoreAllDataFromGoogleSheet(maxOrders = 0) {
    const cfg = getConfig();
    if (!cfg.webAppUrl || !cfg.secretToken) {
      alert('Vui lòng nhập Web App URL và Mã bí mật Google Sheet rồi bấm Lưu cấu hình trước.');
      return;
    }
    const limitOrders = Math.max(0, Number(maxOrders) || 0);
    const confirmMsg = limitOrders > 0
      ? `Đồng bộ Cấu hình, Sản phẩm, Kho thẻ, Khách hàng, Sổ nợ, Ví và ${limitOrders} đơn hàng gần nhất từ Google Sheet về máy?`
      : 'Khôi phục TOÀN BỘ dữ liệu cửa hàng (Cấu hình, Sản phẩm, Kho thẻ, Khách hàng, Sổ nợ, Ví và toàn bộ lịch sử Đơn hàng) từ Google Sheet về máy?\n(Dữ liệu mới sẽ được gộp/nạp về máy để chạy ngay kể cả khi không có Firebase.)';
    if (!confirm(confirmMsg)) {
      return;
    }

    const startMsg = limitOrders > 0
      ? `Đang tải Cấu hình, Danh bạ, Kho thẻ & ${limitOrders} đơn gần nhất từ Google Sheet...`
      : 'Đang tải Cấu hình, Danh bạ, Kho thẻ & đợt đơn đầu tiên từ Google Sheet...';
    if (global.AppUI) global.AppUI.openProgress(startMsg, 10);
    setSuppressSync(true);
    try {
      const PAGE_SIZE = limitOrders > 0 ? Math.min(400, limitOrders) : 400;
      let offset = 0;
      let hasMore = true;
      let totalOrders = 0;
      let totalCustomers = 0;
      let totalDebts = 0;
      let yearSheets = [];
      const allRestoredOrders = [];

      while (hasMore) {
        const isFirstPage = offset === 0;
        const reqSize = limitOrders > 0 ? Math.min(PAGE_SIZE, limitOrders - allRestoredOrders.length) : PAGE_SIZE;
        if (reqSize <= 0) break;
        const res = await postToAppsScript({
          action: 'fullRestore',
          orderOffset: offset,
          orderPageSize: reqSize,
          includeSystem: isFirstPage
        }, cfg);

        if (isFirstPage) {
          if (res.storeConfig) Store.saveStoreConfig(res.storeConfig);
          if (Array.isArray(res.productCatalog) && res.productCatalog.length > 0) Store.saveCatalog(res.productCatalog);
          if (res.inventory && typeof res.inventory === 'object' && Object.keys(res.inventory).length > 0) {
            Store.replaceInventory(res.inventory);
          }
          if (Array.isArray(res.customers) && res.customers.length > 0) Store.mergeCustomers(res.customers);
          if (Array.isArray(res.debts) && res.debts.length > 0) Store.mergeDebts(res.debts);
          if (res.credits && typeof res.credits === 'object') Store.replaceCustomerCredits(res.credits);
          if (Array.isArray(res.creditLogs) && Store.replaceCreditLogs) Store.replaceCreditLogs(res.creditLogs);
          totalCustomers = Array.isArray(res.customers) ? res.customers.length : 0;
          totalDebts = Array.isArray(res.debts) ? res.debts.length : 0;
          yearSheets = Array.isArray(res.yearSheets) ? res.yearSheets : [];
        }

        const batchOrders = Array.isArray(res.orders) ? res.orders.map(sheetRowToStoreOrder).filter(Boolean) : [];
        for (let i = 0; i < batchOrders.length; i++) allRestoredOrders.push(batchOrders[i]);

        totalOrders = Number(res.totalOrders) || allRestoredOrders.length;
        const pct = totalOrders > 0
          ? Math.min(92, Math.max(15, Math.round((allRestoredOrders.length / totalOrders) * 90)))
          : 90;
        if (global.AppUI) {
          global.AppUI.updateProgress(
            pct,
            `Đang tải lịch sử đơn từ Google Sheet: ${allRestoredOrders.length}/${totalOrders} đơn...`
          );
        }

        if (limitOrders > 0 && allRestoredOrders.length >= limitOrders) {
          hasMore = false;
        } else if (res.hasMoreOrders && Number(res.nextOffset) > offset) {
          offset = Number(res.nextOffset);
        } else {
          hasMore = false;
        }
      }

      if (global.AppUI) global.AppUI.updateProgress(95, `Đang nạp ${allRestoredOrders.length} đơn hàng vào bộ nhớ máy...`);
      if (allRestoredOrders.length > 0) Store.mergeOrders(allRestoredOrders);
      Store.syncDebtStatusToHistory(false);

      if (global.AppUI && global.AppUI.refreshAllViews) global.AppUI.refreshAllViews();
      const sheetsTxt = yearSheets.length ? ` [${yearSheets.join(', ')}]` : '';
      if (global.AppUI) {
        global.AppUI.updateProgress(
          100,
          limitOrders > 0 ? `✅ Đồng bộ thành công ${allRestoredOrders.length} đơn gần nhất từ Google Sheet${sheetsTxt}! (${totalCustomers} khách, ${totalDebts} công nợ).` : `✅ Khôi phục TOÀN BỘ thành công từ Google Sheet${sheetsTxt}! (${allRestoredOrders.length} đơn, ${totalCustomers} khách, ${totalDebts} công nợ).`
        );
      }
    } catch (err) {
      alert('Lỗi khôi phục từ Google Sheet: ' + err.message);
    } finally {
      setSuppressSync(false);
    }
  }


  async function logoutGoogleSheet(skipConfirm = false, skipReload = false) {
    if (!skipConfirm) {
      if (!confirm('Bạn có chắc muốn đăng xuất / ngắt kết nối Google Sheet?\n(Cấu hình Sheet và dữ liệu cửa hàng hiện tại trên máy sẽ được xóa sạch rồi tải lại trang để tránh lẫn khi nối tài khoản khác; dữ liệu trên Google Sheet vẫn giữ nguyên.)')) {
        return false;
      }
    }
    setSuppressSync(true);
    try {
      clearPendingQueueForCurrentScope();
      const map = readScopedConfigMap();
      delete map[currentAccountScope];
      writeScopedConfigMap(map);
      if (Store && Store.saveGoogleSheetConfig) {
        Store.saveGoogleSheetConfig({ enabled: false, webAppUrl: '', secretToken: '', sheetName: 'HoaDon' });
      }
      if (Store && Store.resetLocalDataForAccountSwitch) {
        await Store.resetLocalDataForAccountSwitch();
      }
      updateTopbarStatus();
    } finally {
      setSuppressSync(false);
    }
    if (!skipReload && typeof location !== 'undefined' && location.reload) {
      location.reload();
    }
    return true;
  }

  // ==================== BẮT TRỌN SỰ KIỆN TỪ APPSTORE ====================
  function bindStoreEvents() {
    if (!Store || !Store.on) return;

    Store.on('order:saved', (order) => {
      if (!order || !order.id) return;
      enqueueOp(`order:${order.id}`, { op: 'order_upsert', row: mapOrderToSheetRow(order, true) });
    });

    Store.on('order:deleted', ({ id, date }) => {
      if (!id) return;
      enqueueOp(`order:${id}`, { op: 'order_delete', MaDon: String(id).trim(), Ngay: String(date || '').trim() });
    });

    Store.on('storeConfig:saved', (cfg) => {
      enqueueOp('config:StoreConfig', { op: 'config_upsert', key: 'StoreConfig', value: cfg });
    });

    Store.on('catalog:saved', (catalog) => {
      enqueueOp('config:ProductCatalog', { op: 'config_upsert', key: 'ProductCatalog', value: catalog });
    });

    Store.on('inventory:updated', ({ skuKey, list }) => {
      if (!skuKey) return;
      enqueueOp(`inv:${skuKey}`, { op: 'inventory_upsert', skuKey, cards: Array.isArray(list) ? list : [] });
    });

    Store.on('customer:saved', (customer) => {
      if (!customer || !customer.phone) return;
      enqueueOp(`cust:${customer.phone}`, { op: 'customer_upsert', customer });
    });

    Store.on('customers:bulkSaved', (list) => {
      if (!Array.isArray(list)) return;
      for (const c of list) {
        if (c && c.phone) enqueueOp(`cust:${c.phone}`, { op: 'customer_upsert', customer: c });
      }
    });

    Store.on('customer:migrated', ({ oldPhone, newPhone, customer }) => {
      if (oldPhone) enqueueOp(`cust:${oldPhone}`, { op: 'customer_delete', phone: oldPhone });
      if (customer && newPhone) enqueueOp(`cust:${newPhone}`, { op: 'customer_upsert', customer });
      if (oldPhone) enqueueOp(`cred:${oldPhone}`, { op: 'credit_upsert', phone: oldPhone, balance: 0 });
      if (newPhone) {
        const bal = Store.getCustomerCredit(newPhone);
        enqueueOp(`cred:${newPhone}`, { op: 'credit_upsert', phone: newPhone, balance: bal });
      }
    });

    Store.on('customer:deleted', ({ phone, deletedOrderMeta, deletedDebtIds }) => {
      if (phone) {
        enqueueOp(`cust:${phone}`, { op: 'customer_delete', phone });
        enqueueOp(`cred:${phone}`, { op: 'credit_upsert', phone, balance: 0 });
      }
      for (const o of (deletedOrderMeta || [])) {
        enqueueOp(`order:${o.id}`, { op: 'order_delete', MaDon: o.id, Ngay: o.date || '' });
      }
      for (const did of (deletedDebtIds || [])) {
        enqueueOp(`debt:${did}`, { op: 'debt_delete', id: did });
      }
    });

    Store.on('debt:saved', (debt) => {
      if (!debt || !debt.id) return;
      enqueueOp(`debt:${debt.id}`, { op: 'debt_upsert', debt });
    });

    Store.on('debt:deleted', (debt) => {
      if (!debt || !debt.id) return;
      enqueueOp(`debt:${debt.id}`, { op: 'debt_delete', id: debt.id });
    });

    Store.on('credit:updated', ({ phone, balance, log }) => {
      if (!phone) return;
      enqueueOp(`cred:${phone}`, { op: 'credit_upsert', phone, balance: Number(balance) || 0, log: log || null });
    });
  }

  function initAutoRetryListeners() {
    retryQueue = loadRetryQueue(currentAccountScope);
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('online', () => {
        if (isReady() && retryQueue.length > 0) flushPendingQueue(true);
      });
    }
    if (typeof setInterval === 'function' && typeof window !== 'undefined') {
      setInterval(() => {
        if (isReady() && retryQueue.length > 0 && !isFlushing) {
          flushPendingQueue(true);
        }
      }, 30000);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('DOMContentLoaded', () => {
        setTimeout(() => {
          updateTopbarStatus();
          if (isReady() && retryQueue.length > 0) scheduleFlush(2000);
        }, 600);
      });
    }
  }

  bindStoreEvents();
  initAutoRetryListeners();

  const AppGSheet = {
    SHEET_HEADERS,
    getConfig,
    saveScopedConfig,
    setAccountScope,
    getAccountScope: () => currentAccountScope,
    clearPendingQueueForCurrentScope,
    setSuppressSync,
    getPendingCount: () => retryQueue.length,
    isReady,
    canQuerySheet,
    resolveYearSheetName,
    mapOrderToSheetRow,
    sheetRowToStoreOrder,
    mergeLocalAndSheetOrders,
    updateTopbarStatus,
    flushPendingQueue,
    testGoogleSheetConnection,
    queryOrdersFromSheet,
    syncAllOrdersToGoogleSheet,
    restoreAllDataFromGoogleSheet,
    restoreRecentOrdersFromGoogleSheet: (limit = 50) => restoreAllDataFromGoogleSheet(limit),
    logoutGoogleSheet
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppGSheet;
  } else {
    global.AppGSheet = AppGSheet;
  }
})(typeof window !== 'undefined' ? window : globalThis);
