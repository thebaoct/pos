/**
 * modals-history-debt.js - Quản lý Modal Sổ Nợ (3 tab: Đang nợ, Lịch sử/Đã trả, Tiền thừa),
 * Modal Lịch Sử Đơn Hàng (lọc, xóa hàng loạt, xuất Excel kèm __CartData_JSON__, backup Cloud),
 * và Modal Chi Tiết Hóa Đơn / Phiếu Tiền Thừa Khách Hàng.
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const Store = global.AppStore;
  const Media = global.AppMedia;
  const POS = global.AppPOS;

  let currentDebtTab = 'active'; // 'active' | 'history' | 'credit'
  let viewingHistoryOrder = null;

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.classList.remove('open');
  }

  // ==================== MODAL QUẢN LÝ CÔNG NỢ ====================
  function openDebtModal(presetSearch, tab) {
    if (presetSearch !== undefined && $('debtSearchInput')) {
      $('debtSearchInput').value = presetSearch;
    }
    currentDebtTab = tab || 'active';
    renderDebtModal();
    openModal('debtModal');
  }

  function switchDebtTab(tab) {
    currentDebtTab = tab;
    renderDebtModal();
  }

  function renderDebtModal() {
    const debts = Store.getDebts();
    const credits = Store.getCustomerCredits();
    const customers = Store.getCustomers();
    const q = ($('debtSearchInput')?.value || '').trim().toLowerCase();

    const totalReceivable = debts
      .filter(d => C.toNonNegativeNumber(d.remainingAmount) > 0)
      .reduce((s, d) => s + C.toNonNegativeNumber(d.remainingAmount), 0);

    const totalCredit = Object.values(credits)
      .reduce((s, v) => s + C.toNonNegativeNumber(v), 0);

    if ($('lblTotalReceivable')) $('lblTotalReceivable').textContent = C.formatMoneyVND(totalReceivable);
    if ($('lblTotalCreditAll')) $('lblTotalCreditAll').textContent = C.formatMoneyVND(totalCredit);

    ['active', 'history', 'credit'].forEach(t => {
      const btn = $('tabDebt_' + t);
      if (btn) btn.classList.toggle('active', t === currentDebtTab);
    });

    const tbody = $('debtTableBody');
    const thead = $('debtTableHead');
    if (!tbody || !thead) return;

    if (currentDebtTab === 'credit') {
      thead.innerHTML = '<tr><th>Khách hàng</th><th>SĐT</th><th class="num">Số dư ví</th><th>Thao tác</th></tr>';
      const rows = Object.entries(credits)
        .filter(([, bal]) => C.toNonNegativeNumber(bal) > 0)
        .map(([phone, bal]) => ({
          phone,
          name: (customers[phone] && customers[phone].name) || 'Khách hàng',
          bal: C.toNonNegativeNumber(bal)
        }))
        .filter(r => !q || r.phone.toLowerCase().includes(q) || r.name.toLowerCase().includes(q))
        .sort((a, b) => b.bal - a.bal);

      if (rows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Không có khách hàng nào đang dư tiền thừa</td></tr>';
        return;
      }

      tbody.innerHTML = rows.map(r => `
        <tr>
          <td><b>${esc(r.name)}</b></td>
          <td>${esc(r.phone)}</td>
          <td class="num text-green"><b>${C.formatMoneyVND(r.bal)}</b></td>
          <td class="actions-cell">
            <button class="btn-xs btn-info" onclick="viewCreditCustomer('${esc(r.phone)}')">👁 Xem</button>
            <button class="btn-xs btn-warn" onclick="refundCreditCustomer('${esc(r.phone)}')">💸 Hoàn lại khách</button>
            <button class="btn-xs btn-danger" onclick="deleteCreditCustomer('${esc(r.phone)}')">🗑 Xóa</button>
          </td>
        </tr>`).join('');
      return;
    }

    thead.innerHTML = '<tr><th>Ngày / Mã đơn</th><th>Khách hàng</th><th class="num">Gốc / Đã trả</th><th class="num">Còn nợ</th><th>Thao tác</th></tr>';
    const filtered = debts.filter(d => {
      const rem = C.toNonNegativeNumber(d.remainingAmount);
      if (currentDebtTab === 'active' && rem <= 0) return false;
      if (currentDebtTab === 'history' && rem > 0) return false;
      if (!q) return true;
      return String(d.phone || '').toLowerCase().includes(q) ||
        String(d.customerName || '').toLowerCase().includes(q) ||
        String(d.orderId || '').toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Không có dữ liệu công nợ phù hợp</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(d => {
      const rem = C.toNonNegativeNumber(d.remainingAmount);
      return `
        <tr>
          <td><b>${esc(d.orderId || d.id)}</b><div class="sub-txt">${esc(d.date)}</div></td>
          <td><b>${esc(d.customerName || 'Khách')}</b><div class="sub-txt">${esc(d.phone)}</div></td>
          <td class="num">${C.formatMoney(d.originalAmount)}<div class="sub-txt">Đã trả: ${C.formatMoney(d.paidAmount)}</div></td>
          <td class="num ${rem > 0 ? 'text-red' : 'text-green'}"><b>${C.formatMoneyVND(rem)}</b></td>
          <td class="actions-cell">
            <button class="btn-xs btn-info" onclick="viewDebtInvoice('${esc(d.id)}')">👁 Xem</button>
            ${rem > 0 ? `<button class="btn-xs btn-success" onclick="payDebt('${esc(d.id)}')">💰 Trả nợ</button>` : ''}
            <button class="btn-xs btn-danger" onclick="deleteDebt('${esc(d.id)}')">🗑 Xóa</button>
          </td>
        </tr>`;
    }).join('');
  }

  function viewDebtInvoice(debtId) {
    const debt = Store.getDebts().find(d => d.id === debtId);
    if (!debt) return;
    closeModal('debtModal');
    POS.enterDebtViewMode(debt);
  }

  function payDebt(debtId) {
    const debt = Store.getDebts().find(d => d.id === debtId);
    if (!debt) return;
    const rem = C.toNonNegativeNumber(debt.remainingAmount);
    const input = prompt(`Nhập số tiền khách trả cho đơn ${debt.orderId || debt.id} (Còn nợ: ${C.formatMoneyVND(rem)}):`, String(rem));
    if (input === null) return;
    const pay = C.toNonNegativeNumber(input);
    if (pay <= 0) {
      alert('Số tiền trả phải lớn hơn 0.');
      return;
    }

    const isTransfer = confirm('Khách trả bằng CHUYỂN KHOẢN?\n(Bấm OK = Chuyển khoản | Hủy = Tiền mặt)');
    const method = isTransfer ? 'TRANSFER' : 'CASH';
    let saveExcess = false;
    const excess = pay - rem;
    if (excess > 0) {
      saveExcess = confirm(`Khách trả dư ${C.formatMoneyVND(excess)}. Lưu phần dư vào Ví tiền thừa của khách ${debt.phone}?`);
    }

    Store.paySingleDebt(debtId, pay, method, 'Trả nợ tại Sổ nợ', saveExcess);
    renderDebtModal();
    POS.renderCustomerAlerts();
    POS.renderTodayStatsBar();
    POS.showToast(`Đã ghi nhận trả nợ ${C.formatMoneyVND(pay)}!`);
  }

  function deleteDebt(debtId) {
    if (!confirm('Xóa vĩnh viễn bản ghi công nợ này?')) return;
    Store.deleteDebtRecord(debtId);
    renderDebtModal();
    POS.renderCustomerAlerts();
    POS.renderTodayStatsBar();
  }

  function exportDebtToExcel() {
    const debts = Store.getDebts();
    const header = ['MaNo', 'MaDon', 'Ngay', 'SDT', 'KhachHang', 'NoGoc', 'DaTra', 'ConNo', 'TrangThai'];
    const lines = [header.join(',')];
    for (const d of debts) {
      const status = C.toNonNegativeNumber(d.remainingAmount) > 0 ? 'Đang nợ' : 'Đã trả';
      const row = [
        d.id, d.orderId || '', d.date || '', `="${d.phone || ''}"`,
        `"${String(d.customerName || '').replace(/"/g, '""')}"`,
        C.toNonNegativeNumber(d.originalAmount),
        C.toNonNegativeNumber(d.paidAmount),
        C.toNonNegativeNumber(d.remainingAmount),
        `"${status}"`
      ];
      lines.push(row.join(','));
    }
    // Mã hóa UTF-8 có BOM \uFEFF để mở bằng Excel không lỗi font tiếng Việt
    Media.downloadBlob('\uFEFF' + lines.join('\r\n'), `CongNo_${C.getTodayISO()}.csv`, 'text/csv;charset=utf-8');
  }

  function viewCreditCustomer(phone) {
    const p = C.sanitizePhone(phone);
    const bal = Store.getCustomerCredit(p);
    const cust = Store.getCustomers()[p] || { name: 'Khách hàng', phone: p };
    const logs = Store.getCreditLogs().filter(l => l.phone === p).slice(0, 5);
    const cfg = Store.getStoreConfig();

    viewingHistoryOrder = null;
    const area = $('historyInvoiceArea');
    if (!area) return;
    area.classList.toggle('paper-k57', cfg.paperSize === 'K57');

    const logsHtml = logs.length === 0
      ? '<tr><td colspan="3" class="empty-cell">Chưa có lịch sử biến động</td></tr>'
      : logs.map(l => `
          <tr>
            <td>${esc(l.date)} ${esc((l.time || '').slice(0, 5))}<div class="sub-txt">${esc(l.reason)}</div></td>
            <td class="num ${l.delta >= 0 ? 'text-green' : 'text-red'}">${l.delta >= 0 ? '+' : ''}${C.formatMoney(l.delta)}</td>
            <td class="num">${C.formatMoney(l.balanceAfter)}</td>
          </tr>`).join('');

    area.innerHTML = `
      <div class="inv-header">
        <div class="inv-header-left">
          <div class="inv-shop-name">${esc(cfg.shopName)}</div>
          <div class="inv-slogan">${esc(cfg.slogan)}</div>
          <div class="inv-title">PHIẾU TIỀN THỪA KHÁCH HÀNG</div>
        </div>
        <div id="hist_trackingQrCode" class="tracking-qr"></div>
      </div>
      <div class="inv-meta">
        <div>Khách hàng: <b>${esc(cust.name)}</b></div>
        <div>SĐT: <b>${esc(p)}</b></div>
        <div>Ngày in: ${C.getTodayISO()} ${C.getNowTimeStr().slice(0, 5)}</div>
      </div>
      <div class="credit-big-balance">SỐ DƯ HIỆN TẠI: <b>${C.formatMoneyVND(bal)}</b></div>
      <table class="inv-table">
        <thead><tr><th>Thời gian / Nội dung</th><th class="num">Biến động</th><th class="num">Số dư</th></tr></thead>
        <tbody>${logsHtml}</tbody>
      </table>
      <div class="inv-barcode-wrap"><svg id="histTrackingBarcode"></svg></div>
      ${cfg.footerNote ? `<div class="inv-footer-note">${esc(cfg.footerNote)}</div>` : ''}
    `;

    Media.renderTrackingCodes('#histTrackingBarcode', 'hist_trackingQrCode', p, cfg.trackingQrUrl);
    openModal('historyDetailModal');
  }

  function refundCreditCustomer(phone) {
    const p = C.sanitizePhone(phone);
    const cur = Store.getCustomerCredit(p);
    if (cur <= 0) return;
    const raw = prompt(`Nhập số tiền hoàn lại cho khách ${p} (Tối đa ${C.formatMoneyVND(cur)}):`, String(cur));
    if (raw === null) return;
    const amt = C.toNonNegativeNumber(raw);
    if (amt <= 0 || amt > cur) {
      alert(`Số tiền hoàn phải lớn hơn 0 và không vượt quá ${C.formatMoneyVND(cur)}.`);
      return;
    }
    Store.adjustCustomerCredit(p, -amt, 'Hoàn tiền thừa lại cho khách', '');
    renderDebtModal();
    POS.renderCustomerAlerts();
    POS.showToast(`Đã hoàn ${C.formatMoneyVND(amt)} cho khách ${p}.`);
  }

  function deleteCreditCustomer(phone) {
    const p = C.sanitizePhone(phone);
    const cur = Store.getCustomerCredit(p);
    if (!confirm(`Xóa sạch số dư ví (${C.formatMoneyVND(cur)}) của khách ${p}?`)) return;
    Store.setCustomerCredit(p, 0, 'Xóa số dư ví từ Sổ nợ', '');
    renderDebtModal();
    POS.renderCustomerAlerts();
  }

  // ==================== MODAL LỊCH SỬ ĐƠN HÀNG ====================
  function openHistoryModal() {
    loadHistory(false);
    openModal('historyModal');
  }

  function loadHistory(showAll) {
    const start = $('histFilterStart')?.value || '';
    const end = $('histFilterEnd')?.value || '';
    const q = ($('histSearchInput')?.value || '').trim().toLowerCase();

    const all = Store.getAllHistory().slice().sort((a, b) => {
      const ka = `${a.date || ''} ${a.time || ''}`;
      const kb = `${b.date || ''} ${b.time || ''}`;
      return kb.localeCompare(ka);
    });

    const filtered = all.filter(o => {
      if (start && o.date < start) return false;
      if (end && o.date > end) return false;
      if (!q) return true;
      return String(o.id || '').toLowerCase().includes(q) ||
        String(o.phone || '').toLowerCase().includes(q) ||
        String(o.customerName || '').toLowerCase().includes(q) ||
        String(o.note || '').toLowerCase().includes(q);
    });

    const list = showAll ? filtered : filtered.slice(0, 30);
    if ($('histCountBadge')) {
      $('histCountBadge').textContent = `Hiển thị ${list.length} / ${filtered.length} đơn (Tổng kho: ${all.length})`;
    }
    if ($('chkAllHist')) $('chkAllHist').checked = false;

    const tbody = $('historyTableBody');
    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Không tìm thấy đơn hàng nào</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(o => {
      const statusBadge = o.isPaid
        ? '<span class="badge-paid">Đã TT</span>'
        : '<span class="badge-unpaid">Chưa TT</span>';
      const methodLabel = o.paymentMethod === 'TRANSFER' ? 'CK' : (o.paymentMethod === 'DEBT' ? 'Nợ' : 'TM');
      return `
        <tr>
          <td><input type="checkbox" class="hist-chk" value="${esc(o.id)}"></td>
          <td><b>${esc(o.id)}</b><div class="sub-txt">${esc(o.date)} ${esc((o.time || '').slice(0, 5))}</div></td>
          <td><b>${esc(o.customerName || 'Khách lẻ')}</b><div class="sub-txt">${esc(o.phone)}</div></td>
          <td class="num"><b>${C.formatMoneyVND(o.revenue !== undefined ? o.revenue : o.total)}</b><div class="sub-txt">${methodLabel}${o.creditUsed > 0 ? ` • Ví: ${C.formatMoney(o.creditUsed)}` : ''}</div></td>
          <td>${statusBadge}</td>
          <td class="actions-cell">
            <button class="btn-xs btn-info" onclick="viewHistoryDetail('${esc(o.id)}')">👁 Xem</button>
            <button class="btn-xs btn-warn" onclick="restoreHistory('${esc(o.id)}')">✏️ Sửa</button>
            <button class="btn-xs btn-danger" onclick="deleteHistoryItem('${esc(o.id)}')">🗑 Xóa</button>
          </td>
        </tr>`;
    }).join('');
  }

  function toggleAllHist(cb) {
    document.querySelectorAll('.hist-chk').forEach(el => {
      el.checked = cb.checked;
    });
  }

  function deleteHistoryItem(orderId) {
    if (!confirm(`Xóa vĩnh viễn đơn hàng ${orderId}?`)) return;
    const returnStock = confirm('Hoàn trả các thẻ rút từ kho (fromStock) của đơn này về lại Kho thẻ?');
    Store.deleteOrderById(orderId, returnStock);
    loadHistory(false);
    POS.renderCustomerAlerts();
    POS.renderTodayStatsBar();
    POS.showToast(`Đã xóa đơn ${orderId}.`);
  }

  function deleteSelectedHistory() {
    const ids = Array.from(document.querySelectorAll('.hist-chk:checked')).map(el => el.value);
    if (ids.length === 0) {
      alert('Vui lòng tích chọn ít nhất 1 đơn hàng để xóa.');
      return;
    }
    if (!confirm(`Xóa hàng loạt ${ids.length} đơn hàng đã chọn (kèm xóa công nợ liên quan)?`)) return;
    const returnStock = confirm('Hoàn trả các thẻ rút từ kho (fromStock) về lại Kho thẻ?');
    for (const id of ids) {
      Store.deleteOrderById(id, returnStock);
    }
    loadHistory(false);
    POS.renderCustomerAlerts();
    POS.renderTodayStatsBar();
    POS.showToast(`Đã xóa ${ids.length} đơn hàng.`);
  }

  function restoreHistory(orderId) {
    const found = Store.findOrderById(orderId);
    if (!found) {
      alert('Không tìm thấy đơn hàng này.');
      return;
    }
    closeModal('historyModal');
    POS.loadOrderIntoEditMode(found.order);
  }

  function exportHistoryToExcel() {
    if (typeof global.XLSX === 'undefined') {
      alert('Thư viện SheetJS (XLSX) chưa được tải.');
      return;
    }
    const all = Store.getAllHistory();
    if (all.length === 0) {
      alert('Chưa có lịch sử đơn hàng nào để xuất.');
      return;
    }
    const rows = all.map(o => ({
      MaDon: o.id,
      Ngay: o.date,
      Gio: o.time || '',
      SDT: o.phone || '',
      KhachHang: o.customerName || '',
      DoanhThu: C.toNonNegativeNumber(o.revenue !== undefined ? o.revenue : o.total),
      PhuThu: C.toNonNegativeNumber(o.surcharge),
      GiamGia: C.toNonNegativeNumber(o.discount),
      DungVi: C.toNonNegativeNumber(o.creditUsed),
      ThucThuDon: C.toNonNegativeNumber(o.orderNetTotal !== undefined ? o.orderNetTotal : o.total),
      TraTruoc: C.toNonNegativeNumber(o.prepaid),
      PhuongThuc: o.paymentMethod || 'CASH',
      DaThanhToan: o.isPaid ? 'TRUE' : 'FALSE',
      LaiRong: Number(o.netProfit || 0),
      GhiChu: [o.publicNote ? `[Công khai] ${o.publicNote}` : '', o.note || ''].filter(Boolean).join(' | '),
      __CartData_JSON__: JSON.stringify(o.items || [])
    }));

    const ws = global.XLSX.utils.json_to_sheet(rows);
    const wb = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(wb, ws, 'HoaDon');
    global.XLSX.writeFile(wb, `Backup_HoaDon_Full_${C.getTodayISO()}.xlsx`);
  }

  // ==================== MODAL CHI TIẾT HÓA ĐƠN LỊCH SỬ ====================
  function viewHistoryDetail(orderId) {
    const found = Store.findOrderById(orderId);
    if (!found) {
      alert('Không tìm thấy đơn hàng ' + orderId);
      return;
    }
    const o = found.order;
    viewingHistoryOrder = o;
    const cfg = Store.getStoreConfig();
    const area = $('historyInvoiceArea');
    if (!area) return;
    area.classList.toggle('paper-k57', cfg.paperSize === 'K57');

    const itemsHtml = (o.items || []).map(it => {
      const faceLabel = C.toNonNegativeNumber(it.face) > 0 ? ` x${C.formatMoney(it.face)}` : '';
      const cardLines = (it.cards || [])
        .filter(c => c.code || c.seri)
        .map(c => {
          const codeHtml = c.code
            ? `<div class="inv-card-row"><span class="inv-card-lbl">MÃ:</span><span class="inv-card-val">${esc(C.formatReadableCode(c.code))}</span></div>`
            : '';
          const seriHtml = c.seri
            ? `<div class="inv-card-row${c.code ? ' has-divider' : ''}"><span class="inv-card-lbl seri">SERI:</span><span class="inv-card-seri">${esc(c.seri)}</span></div>`
            : '';
          return `<div class="inv-card-box card-secret-line">${codeHtml}${seriHtml}</div>`;
        })
        .join('');
      const itemNoteTxt = String(it.note || '').trim();
      const itemNoteHtml = itemNoteTxt ? `<div class="inv-item-note">📝 ${esc(itemNoteTxt)}</div>` : '';
      return `
        <tr>
          <td class="col-prod">
            <div class="inv-prod-name">${esc(it.productName)}${faceLabel}</div>
            ${itemNoteHtml}
            ${cardLines}
          </td>
          <td class="col-qty">${it.qty}</td>
          <td class="col-amt">${C.formatMoney(it.total)}</td>
        </tr>`;
    }).join('');

    const orderNet = C.toNonNegativeNumber(o.orderNetTotal !== undefined ? o.orderNetTotal : o.total);
    const remain = Math.max(0, orderNet - C.toNonNegativeNumber(o.prepaid));
    const showQr = !o.isPaid && remain > 0;
    const bank = (cfg.banks || [])[(o.selectedBank || 1) - 1] || cfg.banks[0];

    area.innerHTML = `
      <div class="inv-header">
        <div class="inv-header-left">
          <div class="inv-shop-name">${esc(cfg.shopName)}</div>
          <div class="inv-slogan">${esc(cfg.slogan)}</div>
          <div class="inv-title">HÓA ĐƠN BÁN HÀNG (LỊCH SỬ)</div>
        </div>
        <div id="hist_trackingQrCode" class="tracking-qr"></div>
      </div>
      <div class="inv-meta">
        <div>Mã đơn: <b>${esc(o.id)}</b></div>
        <div>Thời gian: ${esc(o.date)} ${esc((o.time || '').slice(0, 5))}</div>
        <div>Khách: <b>${esc(o.customerName)}</b> (${esc(o.phone)})</div>
        ${o.note ? `<div class="inv-note-box">Ghi chú nội bộ: ${esc(o.note)}</div>` : ''}
      </div>
      <table class="inv-table">
        <thead><tr><th class="col-prod">SẢN PHẨM</th><th class="col-qty">SL</th><th class="col-amt">THÀNH TIỀN</th></tr></thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      ${o.publicNote ? `<div class="inv-public-note-box"><b>Ghi chú:</b> ${esc(o.publicNote)}</div>` : ''}
      <div class="inv-totals">
        <div class="inv-row"><span>Tạm tính:</span><span>${C.formatMoneyVND(o.subTotal)}</span></div>
        ${o.surcharge > 0 ? `<div class="inv-row"><span>Phụ thu:</span><span>+${C.formatMoneyVND(o.surcharge)}</span></div>` : ''}
        ${o.discount > 0 ? `<div class="inv-row"><span>Giảm giá:</span><span>-${C.formatMoneyVND(o.discount)}</span></div>` : ''}
        ${o.creditUsed > 0 ? `<div class="inv-row"><span>Dùng ví tiền thừa:</span><span>-${C.formatMoneyVND(o.creditUsed)}</span></div>` : ''}
        ${o.prepaid > 0 ? `<div class="inv-row"><span>Đã trả:</span><span>-${C.formatMoneyVND(o.prepaid)}</span></div>` : ''}
        <div class="inv-row inv-final"><span>${o.isPaid ? 'TỔNG THANH TOÁN:' : 'CÒN THIẾU:'}</span><span>${C.formatMoneyVND(o.isPaid ? orderNet : remain)}</span></div>
      </div>
      <div class="inv-stamp ${o.isPaid ? 'paid' : 'unpaid'}">${o.isPaid ? 'ĐÃ THANH TOÁN' : 'CHƯA THANH TOÁN'}</div>
      ${showQr && bank && bank.accNum ? `
        <div class="inv-qr-box">
          <img id="histVietQrImg" class="vietqr-img" alt="VietQR">
          <div class="inv-bank-info"><b>${esc(bank.bankId)}</b> — ${esc(bank.accNum)}<br>${esc(bank.accName)}</div>
        </div>` : ''}
      <div class="inv-barcode-wrap"><svg id="histTrackingBarcode"></svg></div>
      ${cfg.footerNote ? `<div class="inv-footer-note">${esc(cfg.footerNote)}</div>` : ''}
    `;

    if (showQr && bank && bank.accNum) {
      Media.setVietQRImage($('histVietQrImg'), bank, remain, `TT ${o.id}`);
    }
    Media.renderTrackingCodes('#histTrackingBarcode', 'hist_trackingQrCode', o.id, cfg.trackingQrUrl);
    openModal('historyDetailModal');
  }

  function printHistoryDetail() {
    document.body.classList.add('printing-history');
    window.print();
    setTimeout(() => document.body.classList.remove('printing-history'), 300);
  }

  async function downloadHistoryDetail() {
    const name = viewingHistoryOrder ? `HD_${viewingHistoryOrder.id}.png` : 'HD_LichSu.png';
    try {
      await Media.downloadElementImage('historyInvoiceArea', name);
    } catch (e) {
      alert('Lỗi tải ảnh: ' + e.message);
    }
  }

  async function shareHistoryDetail() {
    const name = viewingHistoryOrder ? `HD_${viewingHistoryOrder.id}.png` : 'HD_LichSu.png';
    try {
      await Media.shareElementImage('historyInvoiceArea', name, 'Chi tiết hóa đơn');
    } catch (e) {
      alert('Lỗi chia sẻ: ' + e.message);
    }
  }

  function copyHistoryDetailCodes() {
    if (!viewingHistoryOrder) {
      alert('Không có mã thẻ để sao chép trong phiếu này.');
      return;
    }
    const text = POS.formatCartCodesText(viewingHistoryOrder.items || [], viewingHistoryOrder.id);
    Media.copyText(text).then(() => POS.showToast('Đã sao chép mã thẻ hóa đơn!'));
  }

  global.AppHistoryDebt = {
    openModal,
    closeModal,
    openDebtModal,
    switchDebtTab,
    renderDebtModal,
    viewDebtInvoice,
    payDebt,
    deleteDebt,
    exportDebtToExcel,
    viewCreditCustomer,
    refundCreditCustomer,
    deleteCreditCustomer,
    openHistoryModal,
    loadHistory,
    toggleAllHist,
    deleteHistoryItem,
    deleteSelectedHistory,
    restoreHistory,
    exportHistoryToExcel,
    viewHistoryDetail,
    printHistoryDetail,
    downloadHistoryDetail,
    shareHistoryDetail,
    copyHistoryDetailCodes
  };
})(typeof window !== 'undefined' ? window : globalThis);
