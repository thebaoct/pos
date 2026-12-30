/**
 * chatbot.js - Trợ lý ảo "BÁO MINI"
 * 7 chip chọn nhanh, nhận diện Regex mã đơn TB..., SĐT 10 số, lệnh bán nhanh,
 * kiểm kho, tìm khách, copy tin nhắc nợ và QR thanh toán dùng chung setVietQRImage().
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const Store = global.AppStore;
  const Media = global.AppMedia;
  const POS = global.AppPOS;
  const HD = global.AppHistoryDebt;
  const CS = global.AppCRMSettings;

  let pendingAction = null; // 'order' | 'customer' | 'history' | 'customerDebt' | null

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toggleChatWindow() {
    const win = $('chatbotWindow');
    if (!win) return;
    const willOpen = !win.classList.contains('open');
    win.classList.toggle('open', willOpen);
    if (willOpen && $('chatMessages') && $('chatMessages').children.length === 0) {
      showMainMenu();
    }
    if (willOpen && $('chatInput')) {
      setTimeout(() => $('chatInput').focus(), 100);
    }
  }

  function appendMsg(html, sender) {
    const box = $('chatMessages');
    if (!box) return null;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + (sender === 'user' ? 'user' : 'bot');
    div.innerHTML = html;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
    return div;
  }

  function getMainMenuChipsHtml() {
    return `
      <div class="chat-chips">
        <button class="chat-chip" onclick="askOrder()">🔍 Tra đơn (gõ TB...)</button>
        <button class="chat-chip" onclick="askCustomer()">👤 Tìm Khách (gõ SĐT/Tên)</button>
        <button class="chat-chip" onclick="askHistory()">🕒 Lịch sử mua</button>
        <button class="chat-chip" onclick="askDebt()">📒 Tổng quan nợ</button>
        <button class="chat-chip" onclick="askCustomerDebt()">💸 Soi nợ khách</button>
        <button class="chat-chip" onclick="showDailyStats()">💰 Doanh thu nay</button>
        <button class="chat-chip" onclick="showProductList()">📦 Các loại thẻ</button>
        <button class="chat-chip" onclick="askSheetQuery()">📊 Tra Google Sheet</button>
      </div>`;
  }

  function getBackMenuBtnHtml() {
    return `<div class="chat-actions" style="margin-top:6px;"><button class="btn-xs btn-outline" onclick="showMainMenu()">🏠 Về Menu chính (gõ 0)</button></div>`;
  }

  function showNotFoundWithMenu(messageHtml) {
    pendingAction = null;
    appendMsg(`
      <div>${messageHtml}</div>
      <div style="margin-top:6px;font-size:12px;color:#475569;">Chọn lại thao tác bên dưới (hoặc gõ <code>0</code> / <code>menu</code> bất cứ lúc nào):</div>
      ${getMainMenuChipsHtml()}
    `, 'bot');
  }

  function showMainMenu() {
    pendingAction = null;
    appendMsg(`
      <div><b>😐 BÁO MINI sẵn sàng!</b> Chọn nhanh hoặc gõ lệnh (VD: <code>TB...</code>, SĐT 10 số, <code>bán garena 50000 sl 2</code>, <code>kho viettel</code>, gõ <code>0</code> để mở lại Menu):</div>
      ${getMainMenuChipsHtml()}`, 'bot');
  }

  function askOrder() {
    pendingAction = 'order';
    appendMsg(`Nhập mã đơn hàng cần tra (VD: <b>TB261210-1234</b>):${getBackMenuBtnHtml()}`, 'bot');
  }

  function askCustomer() {
    pendingAction = 'customer';
    appendMsg(`Nhập <b>SĐT</b> hoặc <b>Tên khách hàng</b> cần tìm:${getBackMenuBtnHtml()}`, 'bot');
  }

  function askHistory() {
    pendingAction = 'history';
    appendMsg(`Nhập <b>SĐT</b> hoặc <b>Tên khách</b> để xem 5 đơn gần nhất:${getBackMenuBtnHtml()}`, 'bot');
  }

  function askDebt() {
    pendingAction = null;
    const active = Store.getDebts().filter(d => C.toNonNegativeNumber(d.remainingAmount) > 0);
    const total = active.reduce((s, d) => s + C.toNonNegativeNumber(d.remainingAmount), 0);
    const totalCred = Object.values(Store.getCustomerCredits()).reduce((s, v) => s + C.toNonNegativeNumber(v), 0);
    appendMsg(`
      <div><b>📒 Tổng quan công nợ:</b></div>
      <div>• Số khoản đang nợ: <b>${active.length}</b></div>
      <div>• Tổng phải thu: <b class="text-red">${C.formatMoneyVND(total)}</b></div>
      <div>• Tổng tiền thừa ví khách: <b class="text-green">${C.formatMoneyVND(totalCred)}</b></div>
      <div class="chat-actions"><button class="btn-xs btn-primary" onclick="openDebtModal()">👉 Mở Sổ Nợ</button></div>
    `, 'bot');
  }

  function askCustomerDebt() {
    pendingAction = 'customerDebt';
    appendMsg(`Nhập <b>SĐT</b> hoặc <b>Tên khách</b> cần soi công nợ:${getBackMenuBtnHtml()}`, 'bot');
  }

  function askSheetQuery() {
    const GS = global.AppGSheet;
    if (!GS || !GS.canQuerySheet()) {
      appendMsg(`⚠️ Chưa cấu hình Google Sheet. Hãy vào <b>⚙️ Cài đặt → 💾 Dữ liệu → 📊 Cấu hình Google Sheet</b> nhập Web App URL &amp; Mã bí mật trước.${getBackMenuBtnHtml()}`, 'bot');
      return;
    }
    pendingAction = 'sheetQuery';
    appendMsg(`Nhập <b>Mã đơn</b>, <b>SĐT</b>, <b>Tên khách</b> hoặc <b>Ngày (YYYY-MM-DD)</b> để tra cứu (ưu tiên hiển thị nhanh dữ liệu nội bộ trước, sau đó bổ sung từ Google Sheet):${getBackMenuBtnHtml()}`, 'bot');
  }

  function renderSheetOrderRowHtml(r) {
    const paidHtml = r.DaThanhToan ? '<span class="text-green">Đã TT</span>' : '<span class="text-red">Chưa TT</span>';
    const sheetBadge = r._sheetName ? `<span class="sub-txt">[${esc(r._sheetName)}]</span> ` : '';
    const noteHtml = r.GhiChu ? `<div class="sub-txt">Ghi chú: ${esc(r.GhiChu)}</div>` : '';
    return `
      <div class="chat-card">
        <div>${sheetBadge}<b>${esc(r.MaDon)}</b> (${esc(r.Ngay)} ${esc((r.Gio || '').slice(0, 5))})</div>
        <div>• Khách: <b>${esc(r.KhachHang || 'Khách lẻ')}</b> (${esc(r.SDT)})</div>
        <div>• Doanh thu: <b>${C.formatMoneyVND(r.DoanhThu)}</b> | Thực thu: <b>${C.formatMoneyVND(r.ThucThuDon)}</b> — ${paidHtml}</div>
        ${noteHtml}
      </div>`;
  }

  async function querySheetFallbackAndRender(queryType, queryText, notFoundHtml) {
    const GS = global.AppGSheet;
    if (!GS || !GS.canQuerySheet()) {
      showNotFoundWithMenu(notFoundHtml);
      return;
    }
    const loadingEl = appendMsg(`⏳ Không thấy trên máy, đang tra cứu trực tiếp trên Google Sheet cho "<b>${esc(queryText)}</b>"...`, 'bot');
    try {
      const res = await GS.queryOrdersFromSheet(queryType, queryText, { limit: 8 });
      const rows = Array.isArray(res.results) ? res.results : [];
      if (rows.length === 0) {
        if (loadingEl) loadingEl.remove();
        showNotFoundWithMenu(`${notFoundHtml}<div class="sub-txt" style="margin-top:4px;">(Đã quét cả Google Sheet: ${esc((res.searchedSheets || []).join(', ') || 'trống')})</div>`);
        return;
      }
      const header = `<div><b>📊 Kết quả từ Google Sheet (${res.totalMatched} đơn • Doanh thu: ${C.formatMoneyVND(res.totalRevenue)}):</b></div>`;
      const body = rows.map(renderSheetOrderRowHtml).join('');
      if (loadingEl) {
        loadingEl.innerHTML = header + body + getBackMenuBtnHtml();
      } else {
        appendMsg(header + body + getBackMenuBtnHtml(), 'bot');
      }
    } catch (err) {
      if (loadingEl) loadingEl.remove();
      showNotFoundWithMenu(`${notFoundHtml}<div class="text-red" style="font-size:11.5px;margin-top:4px;">Lỗi tra Google Sheet: ${esc(err.message)}</div>`);
    }
  }

  function renderYearFilterChipsHtml(bySheet, queryText, activeYear) {
    if (!Array.isArray(bySheet) || bySheet.length === 0) return '';
    const chips = bySheet.map(item => {
      const y = item.year || item.sheetName;
      const isAct = activeYear && String(activeYear) === String(item.year);
      return `<button class="btn-xs ${isAct ? 'btn-primary' : 'btn-outline'}" onclick="querySheetByYear('${esc(queryText)}','${esc(item.year || '')}')">📅 ${esc(y)} (${item.count} đơn)</button>`;
    }).join('');
    return `<div class="chat-actions" style="margin:6px 0;flex-wrap:wrap;">${chips}</div>`;
  }

  async function lookupOnGoogleSheet(queryText, explicitYear) {
    const GS = global.AppGSheet;
    let q = String(queryText || '').trim();
    let filterYear = String(explicitYear || '').trim();
    if (!q && !filterYear) return;

    // Hỗ trợ gõ kèm năm ở cuối: VD "Anh Hiển 2025" hoặc "0983092453 2024"
    if (!filterYear) {
      const ym = q.match(/^(.+?)\s+(20\d{2})$/);
      if (ym) {
        q = ym[1].trim();
        filterYear = ym[2];
      }
    }

    const qUpper = q.toUpperCase();
    const qLower = q.toLowerCase();
    const isDateLike = /^\d{4}(-\d{2})?(-\d{2})?$/.test(q);
    if (isDateLike && !filterYear) {
      filterYear = q.slice(0, 4);
    }

    // 1. Ưu tiên kiểm tra & hiển thị NỘI BỘ trước cho thật nhanh!
    const localMatches = Store.getAllHistory().filter(o => {
      if (filterYear && !String(o.date || '').startsWith(filterYear)) return false;
      if (isDateLike) return String(o.date || '').startsWith(q);
      if (!q && filterYear) return true;
      return String(o.id || '').toUpperCase().includes(qUpper)
        || String(o.phone || '').toLowerCase().includes(qLower)
        || String(o.customerName || '').toLowerCase().includes(qLower);
    });

    if (localMatches.length > 0 && !explicitYear) {
      const localLines = localMatches.slice(0, 8).map(o => `
        <div>• <a href="#" onclick="viewHistoryDetail('${esc(o.id)}');return false;"><b>${esc(o.id)}</b></a> (${esc(o.date)}) — <b>${esc(o.customerName)}</b> — ${C.formatMoneyVND(o.revenue !== undefined ? o.revenue : o.total)} ${o.isPaid ? '<span class="text-green">Đã TT</span>' : '<span class="text-red">Chưa TT</span>'}</div>
      `).join('');
      const moreNote = localMatches.length > 8 ? `<div class="sub-txt">...và còn ${localMatches.length - 8} đơn nội bộ khác.</div>` : '';
      appendMsg(`<div><b>⚡ Kết quả nội bộ (${localMatches.length} đơn — ưu tiên hiển thị trước):</b></div>${localLines}${moreNote}`, 'bot');
    }

    if (!GS || !GS.canQuerySheet()) {
      if (localMatches.length === 0) {
        showNotFoundWithMenu(`❌ Không tìm thấy "<b>${esc(q)}</b>" trên máy (chưa cấu hình Google Sheet).`);
      }
      return;
    }

    // 2. Truy vấn bổ sung từ Google Sheet:
    // Gửi kèm excludeIds (các MaDon đã có ở nội bộ) để đơn năm 2026 không chiếm mất slot của đơn 2025/2024!
    const excludeIds = explicitYear ? [] : localMatches.map(o => o.id).filter(Boolean);
    const yearLabel = filterYear ? ` (năm ${filterYear})` : ' (tất cả các năm)';
    const loadingEl = appendMsg(`⏳ Đang quét Google Sheet${yearLabel} cho "<b>${esc(q || filterYear)}</b>"...`, 'bot');
    try {
      const queryType = isDateLike ? 'revenue' : (/^TB[\w-]+/i.test(q) ? 'order' : 'auto');
      const res = await GS.queryOrdersFromSheet(queryType, q, {
        limit: 25,
        date: isDateLike ? q : '',
        year: filterYear,
        excludeIds
      });
      const sheetRows = Array.isArray(res.results) ? res.results : [];
      const merged = explicitYear
        ? { localList: [], sheetOnly: sheetRows }
        : GS.mergeLocalAndSheetOrders(localMatches, sheetRows);

      const yearChipsHtml = renderYearFilterChipsHtml(res.bySheet, q, filterYear);

      if (merged.sheetOnly.length === 0) {
        if (localMatches.length > 0) {
          if (loadingEl) {
            loadingEl.innerHTML = `<div class="sub-txt">✅ Đã quét Google Sheet (${esc((res.searchedSheets || []).join(', ') || 'trống')} — tổng ${res.totalMatched || 0} đơn): toàn bộ đều đã nằm trong kết quả nội bộ phía trên.</div>${yearChipsHtml}${getBackMenuBtnHtml()}`;
          }
        } else {
          if (loadingEl) loadingEl.remove();
          showNotFoundWithMenu(`❌ Không tìm thấy dữ liệu khớp "<b>${esc(q || filterYear)}</b>" cả trên máy lẫn trên Google Sheet.`);
        }
        return;
      }

      const moreSheetTxt = (res.totalNewAfterExclude && res.totalNewAfterExclude > merged.sheetOnly.length)
        ? `<div class="sub-txt" style="margin-top:4px;">Hiển thị ${merged.sheetOnly.length}/${res.totalNewAfterExclude} đơn mới nhất ngoài nội bộ. Bấm chọn từng năm bên trên để xem chi tiết năm cũ!</div>`
        : '';

      const title = (!explicitYear && localMatches.length > 0)
        ? `<div><b>📊 Bổ sung thêm ${merged.sheetOnly.length} đơn từ Google Sheet (tổng toàn Sheet: ${res.totalMatched} đơn • ${C.formatMoneyVND(res.totalRevenue)}):</b></div>`
        : `<div><b>📊 Kết quả Google Sheet${yearLabel} (${res.totalMatched} đơn • Doanh thu: ${C.formatMoneyVND(res.totalRevenue)}):</b></div>`;

      const html = title + yearChipsHtml + merged.sheetOnly.map(renderSheetOrderRowHtml).join('') + moreSheetTxt + getBackMenuBtnHtml();
      if (loadingEl) loadingEl.innerHTML = html;
      else appendMsg(html, 'bot');
    } catch (err) {
      if (loadingEl) {
        loadingEl.innerHTML = `<div class="text-red">❌ Lỗi truy vấn Google Sheet: ${esc(err.message)}</div>${getBackMenuBtnHtml()}`;
      }
    }
  }

  function querySheetMoreHistory(queryText) {
    lookupOnGoogleSheet(queryText, '');
  }

  function querySheetByYear(queryText, year) {
    lookupOnGoogleSheet(queryText, year);
  }

  function showDailyStats() {
    pendingAction = null;
    const today = C.getTodayISO();
    const s = C.calculateDailyRevenue(Store.getAllHistory(), Store.getDebts(), today);
    appendMsg(`
      <div><b>💰 Thống kê ngày ${today} (${s.orderCount} đơn):</b></div>
      <div>• Doanh thu thực: <b>${C.formatMoneyVND(s.revenue)}</b></div>
      <div>• Tiền mặt: <b>${C.formatMoneyVND(s.cash)}</b> | CK: <b>${C.formatMoneyVND(s.transfer)}</b></div>
      <div>• Ví đã dùng: <b>${C.formatMoneyVND(s.walletUsed)}</b> | Ghi nợ mới: <b class="text-red">${C.formatMoneyVND(s.newDebt)}</b></div>
      <div>• Thu nợ cũ hôm nay: <b class="text-green">${C.formatMoneyVND(s.debtCollectedTotal)}</b></div>
      <div>• Lãi ròng ước tính: <b class="text-green">${C.formatMoneyVND(s.netProfit)}</b></div>
    `, 'bot');
  }

  function showProductList() {
    pendingAction = null;
    const catalog = Store.getCatalog();
    const inv = Store.getInventory();
    const lines = [];
    for (const cat of catalog) {
      lines.push(`<b>${esc(cat.name)}</b>:`);
      for (const p of cat.products) {
        const pricesStr = p.prices.map(pr => {
          const sku = C.makeInventoryKey(p.name, pr.face);
          const cnt = (inv[sku] || []).length;
          return `${C.formatMoney(pr.face)} (${cnt > 0 ? 'kho ' + cnt : 'hết'})`;
        }).join(', ');
        lines.push(`• ${esc(p.name)}: ${pricesStr}`);
      }
    }
    appendMsg(lines.join('<br>') || 'Chưa có sản phẩm nào.', 'bot');
  }

  function lookupOrder(orderId) {
    const q = orderId.trim().toUpperCase();
    const found = Store.getAllHistory().find(o => String(o.id || '').toUpperCase().includes(q));
    if (!found) {
      querySheetFallbackAndRender('order', orderId, `❌ Không tìm thấy đơn hàng nào khớp <b>${esc(orderId)}</b>.`);
      return;
    }
    appendMsg(`
      <div><b>🧾 Đơn ${esc(found.id)}</b> (${esc(found.date)})</div>
      <div>• Khách: <b>${esc(found.customerName)}</b> (${esc(found.phone)})</div>
      <div>• Tổng tiền: <b>${C.formatMoneyVND(found.revenue !== undefined ? found.revenue : found.total)}</b> — ${found.isPaid ? '<span class="text-green">Đã TT</span>' : '<span class="text-red">Chưa TT</span>'}</div>
      <div class="chat-actions">
        <button class="btn-xs btn-info" onclick="viewHistoryDetail('${esc(found.id)}')">👉 Xem bill</button>
        <button class="btn-xs btn-warn" onclick="openCRM('${esc(found.phone)}')">Mở CRM</button>
      </div>`, 'bot');
  }

  function findCustomersByText(query) {
    const q = query.trim().toLowerCase();
    return Object.values(Store.getCustomers()).filter(c =>
      String(c.phone || '').toLowerCase().includes(q) ||
      String(c.name || '').toLowerCase().includes(q)
    );
  }

  function lookupCustomer(query) {
    const matches = findCustomersByText(query);
    if (matches.length === 0) {
      querySheetFallbackAndRender('customer', query, `❌ Không tìm thấy khách hàng khớp "<b>${esc(query)}</b>".`);
      return;
    }
    const html = matches.slice(0, 5).map(c => {
      const debt = Store.getCustomerActiveDebtTotal(c.phone);
      const cred = Store.getCustomerCredit(c.phone);
      return `
        <div class="chat-card">
          <div><b>${esc(c.name)}</b> — ${esc(c.phone)}</div>
          <div class="sub-txt">Nợ: <b class="text-red">${C.formatMoneyVND(debt)}</b> | Ví: <b class="text-green">${C.formatMoneyVND(cred)}</b></div>
          <div class="chat-actions">
            <button class="btn-xs btn-primary" onclick="openCRM('${esc(c.phone)}')">Mở CRM</button>
            ${debt > 0 ? `<button class="btn-xs btn-warn" onclick="copyDebtReminder('${esc(c.phone)}')">📋 Copy tin nhắc nợ</button>` : ''}
          </div>
        </div>`;
    }).join('');
    appendMsg(html, 'bot');
  }

  function lookupCustomerHistory(query) {
    const matches = findCustomersByText(query);
    const phone = matches[0] ? matches[0].phone : C.sanitizePhone(query);
    const orders = Store.getAllHistory()
      .filter(o => o.phone === phone || String(o.customerName || '').toLowerCase().includes(query.toLowerCase()))
      .slice(0, 5);

    if (orders.length === 0) {
      querySheetFallbackAndRender('history', query, `❌ Không tìm thấy đơn hàng nào cho "<b>${esc(query)}</b>".`);
      return;
    }

    const lines = orders.map(o => `
      <div>• <a href="#" onclick="viewHistoryDetail('${esc(o.id)}');return false;"><b>${esc(o.id)}</b></a> (${esc(o.date)}) — ${C.formatMoneyVND(o.revenue !== undefined ? o.revenue : o.total)}</div>
    `).join('');
    const sheetBtn = (global.AppGSheet && global.AppGSheet.canQuerySheet())
      ? `<div class="chat-actions" style="margin-top:6px;"><button class="btn-xs btn-info" onclick="querySheetMoreHistory('${esc(phone || query)}')">📊 Tra thêm đơn cũ trên Sheet</button></div>`
      : '';
    appendMsg(`<div><b>🕒 5 đơn gần nhất (Nội bộ):</b></div>${lines}${sheetBtn}`, 'bot');
  }

  function lookupCustomerDebt(query) {
    const matches = findCustomersByText(query);
    const phone = matches[0] ? matches[0].phone : C.sanitizePhone(query);
    const custName = matches[0] ? matches[0].name : phone;
    const active = Store.getCustomerActiveDebts(phone);
    const total = active.reduce((s, d) => s + C.toNonNegativeNumber(d.remainingAmount), 0);

    if (total <= 0) {
      appendMsg(`Khách <b>${esc(custName)}</b> (${esc(phone)}) hiện không còn nợ.`, 'bot');
      return;
    }

    const qrImgId = 'botQr_' + Date.now();
    const cfg = Store.getStoreConfig();
    const bank1 = (cfg.banks || [])[0];

    appendMsg(`
      <div><b>💸 Công nợ khách ${esc(custName)} (${esc(phone)}):</b></div>
      <div>• Số đơn nợ: <b>${active.length}</b> — Tổng nợ: <b class="text-red">${C.formatMoneyVND(total)}</b></div>
      ${bank1 && bank1.accNum ? `<div class="bot-qr-wrap"><img id="${qrImgId}" class="bot-qr-img" alt="QR nhắc nợ"></div>` : ''}
      <div class="chat-actions">
        <button class="btn-xs btn-warn" onclick="copyDebtReminder('${esc(phone)}')">📋 Copy tin nhắc nợ</button>
        <button class="btn-xs btn-success" onclick="openDebtModal('${esc(phone)}','active')">Thanh toán</button>
        <button class="btn-xs btn-info" onclick="openCRM('${esc(phone)}')">CRM</button>
      </div>`, 'bot');

    // Dùng chung Media.setVietQRImage để có đủ dự phòng SePay + Offline EMVCo
    if (bank1 && bank1.accNum) {
      const imgEl = $(qrImgId);
      if (imgEl) Media.setVietQRImage(imgEl, bank1, total, `TRA NO ${phone}`);
    }
  }

  function copyDebtReminder(phone) {
    const p = C.sanitizePhone(phone);
    const cust = Store.getCustomers()[p] || { name: 'Anh/Chị', phone: p };
    const active = Store.getCustomerActiveDebts(p);
    const total = active.reduce((s, d) => s + C.toNonNegativeNumber(d.remainingAmount), 0);
    const cfg = Store.getStoreConfig();
    const b1 = (cfg.banks || [])[0];

    const bankTxt = (b1 && b1.accNum)
      ? `\nThông tin chuyển khoản:\n- Ngân hàng: ${b1.bankId}\n- STK: ${b1.accNum}\n- Chủ TK: ${b1.accName}\n- Nội dung: TRA NO ${p}`
      : '';

    const msg = `Chào ${cust.name}, ${cfg.shopName || 'cửa hàng'} xin gửi thông báo tổng công nợ hiện tại (${active.length} đơn) là: ${C.formatMoneyVND(total)}.${bankTxt}\nCảm ơn bạn đã ủng hộ!`;
    Media.copyText(msg).then(() => POS.showToast('Đã copy mẫu tin nhắc nợ vào Clipboard!'));
  }

  function handleQuickSellCommand(nameKey, priceVal, qtyVal) {
    const catalog = Store.getCatalog();
    const targetPrice = C.toNonNegativeNumber(priceVal);
    const qty = Math.max(1, C.toNonNegativeNumber(qtyVal || 1));
    const keyLower = nameKey.toLowerCase();

    let foundProd = null;
    let foundPrice = null;
    for (const cat of catalog) {
      for (const p of cat.products) {
        if (p.name.toLowerCase().includes(keyLower)) {
          foundProd = p;
          foundPrice = p.prices.find(pr => pr.face === targetPrice || pr.sell === targetPrice) || p.prices[0];
          break;
        }
      }
      if (foundProd) break;
    }

    const prodName = foundProd ? foundProd.name : nameKey;
    const face = foundPrice ? foundPrice.face : targetPrice;
    const sell = foundPrice ? (C.toNonNegativeNumber(foundPrice.sell) + C.toNonNegativeNumber(foundPrice.surcharge)) : targetPrice;
    const cost = foundPrice ? C.toNonNegativeNumber(foundPrice.cost) : face;

    if ($('inpManualName')) $('inpManualName').value = prodName;
    if ($('inpManualFace')) $('inpManualFace').value = face;
    if ($('inpManualSell')) $('inpManualSell').value = sell;
    if ($('inpManualCost')) $('inpManualCost').value = cost;
    if ($('inpQty')) $('inpQty').value = qty;
    POS.renderCardInputs();
    POS.addToCart();

    appendMsg(`✅ Đã thêm <b>${esc(prodName)}</b> (MG ${C.formatMoney(face)}) × <b>${qty}</b> vào giỏ hàng!`, 'bot');
  }

  function handleInventoryCheckCommand(keyword) {
    const q = keyword.trim().toLowerCase();
    const inv = Store.getInventory();
    const matches = Object.entries(inv).filter(([k, list]) =>
      k.toLowerCase().includes(q) && Array.isArray(list) && list.length > 0
    );
    if (matches.length === 0) {
      showNotFoundWithMenu(`❌ Kho không còn thẻ nào khớp "<b>${esc(keyword)}</b>".`);
      return;
    }
    const html = matches.map(([k, list]) => `• <b>${esc(k)}</b>: <b class="text-green">${list.length} thẻ</b>`).join('<br>');
    appendMsg(`<div><b>📦 Tồn kho "${esc(keyword)}":</b></div>${html}`, 'bot');
  }

  function processBotLogic(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;

    const lower = text.toLowerCase();
    if (['menu', 'home', '0', '?', '/', '/start', 'help', 'hủy', 'huy', 'quay lại', 'quay lai', 'trang chủ', 'trang chu'].includes(lower)) {
      showMainMenu();
      return;
    }

    // 1. Ưu tiên trạng thái đang chờ
    if (pendingAction) {
      const act = pendingAction;
      pendingAction = null;
      if (act === 'order') return lookupOrder(text);
      if (act === 'customer') return lookupCustomer(text);
      if (act === 'history') return lookupCustomerHistory(text);
      if (act === 'customerDebt') return lookupCustomerDebt(text);
      if (act === 'sheetQuery') return lookupOnGoogleSheet(text);
    }

    // 2. Nhận diện Regex mã đơn TB...
    if (/^TB[\w-]+/i.test(text)) {
      return lookupOrder(text);
    }

    // 3. Nhận diện SĐT 10 số
    if (/^0\d{9}$/.test(text.replace(/\s+/g, ''))) {
      return lookupCustomer(text.replace(/\s+/g, ''));
    }

    // 4. Lệnh bán nhanh: bán [tên] [giá] sl [số]
    const sellMatch = text.match(/^(?:bán|ban)\s+(.+?)\s+(\d+)(?:\s+sl\s*(\d+))?$/i);
    if (sellMatch) {
      return handleQuickSellCommand(sellMatch[1], sellMatch[2], sellMatch[3] || 1);
    }

    // 5. Lệnh kiểm kho: kho [tên]
    const stockMatch = text.match(/^kho\s+(.+)$/i);
    if (stockMatch) {
      return handleInventoryCheckCommand(stockMatch[1]);
    }

    // 5b. Lệnh tra trực tiếp Google Sheet: sheet [mã đơn / SĐT / tên / YYYY-MM-DD]
    const sheetMatch = text.match(/^(?:sheet|gsheet|trang\s*t[íi]nh)\s+(.+)$/i);
    if (sheetMatch) {
      return lookupOnGoogleSheet(sheetMatch[1]);
    }

    // 6. Mặc định tìm khách theo tên
    lookupCustomer(text);
  }

  function sendUserMessage() {
    const inp = $('chatInput');
    if (!inp) return;
    const text = inp.value.trim();
    if (!text) return;
    appendMsg(esc(text), 'user');
    inp.value = '';
    processBotLogic(text);
  }


  global.AppBot = {
    toggleChatWindow,
    showMainMenu,
    askOrder,
    askCustomer,
    askHistory,
    askDebt,
    askCustomerDebt,
    showDailyStats,
    showProductList,
    askSheetQuery,
    querySheetMoreHistory,
    querySheetByYear,
    copyDebtReminder,
    sendUserMessage,
    processBotLogic,
    downloadCloudHistoryJSONL: () => global.AppCloud && global.AppCloud.downloadCloudHistoryJSONL()
  };
})(typeof window !== 'undefined' ? window : globalThis);
