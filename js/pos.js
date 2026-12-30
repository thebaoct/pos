/**
 * pos.js - Điều khiển màn hình bán hàng chính (Thông tin đơn, Chọn sản phẩm,
 * Dán nhiều mã, Xuất/Hoàn kho FIFO, Giỏ hàng, Thanh toán, Chế độ Sửa đơn & Xem nợ,
 * In/Tải/Chia sẻ hóa đơn chính thức & tạm tính).
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const CFG = global.AppConfig;
  const Store = global.AppStore;
  const Media = global.AppMedia;

  const posState = {
    orderId: C.generateOrderId(),
    date: C.getTodayISO(),
    cartItems: [],
    paymentMethod: 'CASH',     // 'CASH' | 'TRANSFER' | 'DEBT'
    selectedBank: 1,           // 1 | 2 | 3
    isPaid: false,
    isManualPaidStatus: false, // Chống lỗi tự bật Đã TT không tự nhả
    appliedCredit: 0,
    isOrderSaved: false,
    isEditMode: false,
    editingOrderId: null,
    isDebtViewMode: false,
    viewingDebtRecord: null
  };

  function $(id) { return document.getElementById(id); }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizeTimeForInput(rawTime) {
    const t = String(rawTime || '').trim();
    if (/^\d{2}:\d{2}:\d{2}$/.test(t)) return t;
    if (/^\d{2}:\d{2}$/.test(t)) return t + ':00';
    return C.getNowTimeStr();
  }

  function getOrderTimeInput() {
    const raw = ($('inpTime')?.value || '').trim();
    if (!raw) return C.getNowTimeStr();
    return normalizeTimeForInput(raw);
  }

  const PAPER_PLUS_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>';

  function toggleNewItemNoteBox() {
    const box = $('newItemNoteBox');
    if (!box) return;
    const isOpen = box.classList.toggle('open');
    if (isOpen && $('inpItemNote')) $('inpItemNote').focus();
  }

  function toggleCartItemNote(index) {
    const it = posState.cartItems[index];
    if (!it) return;
    it._noteOpen = !it._noteOpen;
    renderCartList();
    if (it._noteOpen) {
      const inp = $('cartItemNote_' + index);
      if (inp) inp.focus();
    }
  }

  function updateCartItemNote(index, value) {
    const it = posState.cartItems[index];
    if (!it) return;
    it.note = String(value || '');
    const summary = getCurrentSummary();
    renderInvoicePreview(summary);
  }

  // ==================== KHỞI TẠO & DROPDOWN SẢN PHẨM ====================
  function populateCatalogDropdowns() {
    const catalog = Store.getCatalog();
    const catSel = $('selCategory');
    if (!catSel) return;
    const prevCat = catSel.value;

    catSel.innerHTML = '<option value="">-- Nhập tay / Chọn danh mục --</option>' +
      catalog.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');

    if (prevCat && catalog.some(c => c.id === prevCat)) {
      catSel.value = prevCat;
    } else if (catalog.length > 0) {
      catSel.value = catalog[0].id;
    }
    onCategoryChange();
  }

  function onCategoryChange() {
    const catalog = Store.getCatalog();
    const catId = $('selCategory')?.value;
    const prodSel = $('selProduct');
    if (!prodSel) return;

    const cat = catalog.find(c => c.id === catId);
    if (!cat) {
      prodSel.innerHTML = '<option value="">-- Nhập tên SP thủ công --</option>';
      onProductChange();
      return;
    }
    prodSel.innerHTML = cat.products.map(p =>
      `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`
    ).join('');
    onProductChange();
  }

  function onProductChange() {
    const catalog = Store.getCatalog();
    const cat = catalog.find(c => c.id === $('selCategory')?.value);
    const prod = cat ? cat.products.find(p => p.id === $('selProduct')?.value) : null;
    const priceSel = $('selPrice');
    if (!priceSel) return;

    if (!prod || !prod.prices || prod.prices.length === 0) {
      priceSel.innerHTML = '<option value="">-- Tự nhập giá --</option>';
      updateStockHint();
      return;
    }

    const inv = Store.getInventory();
    priceSel.innerHTML = prod.prices.map((pr, idx) => {
      const sku = C.makeInventoryKey(prod.name, pr.face);
      const stockCnt = (inv[sku] || []).length;
      const sellTotal = C.toNonNegativeNumber(pr.sell) + C.toNonNegativeNumber(pr.surcharge);
      return `<option value="${idx}">Mệnh giá ${C.formatMoney(pr.face)} — Bán ${C.formatMoney(sellTotal)}đ (Kho: ${stockCnt})</option>`;
    }).join('');
    onPriceChange();
  }

  function onPriceChange() {
    const selected = getSelectedCatalogPrice();
    if (selected) {
      if ($('inpManualName')) $('inpManualName').value = selected.productName;
      if ($('inpManualFace')) $('inpManualFace').value = selected.face;
      if ($('inpManualSell')) $('inpManualSell').value = selected.sellingPrice;
      if ($('inpManualCost')) $('inpManualCost').value = selected.costPrice;
    }
    updateStockHint();
  }

  function getSelectedCatalogPrice() {
    const catalog = Store.getCatalog();
    const cat = catalog.find(c => c.id === $('selCategory')?.value);
    const prod = cat ? cat.products.find(p => p.id === $('selProduct')?.value) : null;
    const idx = Number($('selPrice')?.value);
    if (!prod || !prod.prices || Number.isNaN(idx) || !prod.prices[idx]) return null;
    const p = prod.prices[idx];
    const sellingPrice = C.toNonNegativeNumber(p.sell) + C.toNonNegativeNumber(p.surcharge);
    const costPrice = p.cost !== undefined ? C.toNonNegativeNumber(p.cost) : C.toNonNegativeNumber(p.face);
    return {
      categoryName: cat.name,
      productName: prod.name,
      face: C.toNonNegativeNumber(p.face),
      sell: C.toNonNegativeNumber(p.sell),
      surcharge: C.toNonNegativeNumber(p.surcharge),
      sellingPrice,
      costPrice,
      skuKey: C.makeInventoryKey(prod.name, p.face)
    };
  }

  function updateStockHint() {
    const el = $('stockHintBadge');
    if (!el) return;
    const name = ($('inpManualName')?.value || '').trim();
    const face = C.toNonNegativeNumber($('inpManualFace')?.value);
    const skuKey = C.makeInventoryKey(name, face);
    const list = Store.getInventory()[skuKey] || [];
    el.textContent = `Tồn kho tự động (${skuKey}): ${list.length} thẻ`;
    el.className = 'stock-hint ' + (list.length > 0 ? 'has-stock' : 'empty-stock');
  }

  // ==================== Ô NHẬP MÃ THẺ & DÁN NHIỀU MÃ ====================
  function renderCardInputs() {
    const qtyInput = $('inpQty');
    const qty = Math.max(1, C.toNonNegativeNumber(qtyInput?.value || 1));
    if (qtyInput && Number(qtyInput.value) < 1) qtyInput.value = 1;

    const container = $('cardInputsList');
    if (!container) return;

    // Giữ lại giá trị đang gõ dở
    const existing = [];
    container.querySelectorAll('.card-input-row').forEach(row => {
      existing.push({
        code: row.querySelector('.inp-card-code')?.value || '',
        seri: row.querySelector('.inp-card-seri')?.value || ''
      });
    });

    let html = '';
    for (let i = 0; i < qty; i++) {
      const ex = existing[i] || { code: '', seri: '' };
      html += `
        <div class="card-input-row">
          <span class="card-idx">#${i + 1}</span>
          <input type="text" class="inp-card-code" placeholder="Mã thẻ (để trống = tự rút kho FIFO)" value="${escapeHtml(ex.code)}">
          <input type="text" class="inp-card-seri" placeholder="Số Seri (tùy chọn)" value="${escapeHtml(ex.seri)}">
        </div>`;
    }
    container.innerHTML = html;
  }

  function toggleBulk() {
    const box = $('bulkBox');
    if (!box) return;
    box.style.display = box.style.display === 'none' || !box.style.display ? 'block' : 'none';
  }

  function processBulkData() {
    const raw = $('txtBulkInput')?.value || '';
    const parsed = C.parseBulkLines(raw);
    if (parsed.length === 0) {
      alert('Không tìm thấy dòng mã thẻ hợp lệ nào.');
      return;
    }
    if ($('inpQty')) $('inpQty').value = parsed.length;
    renderCardInputs();
    const rows = document.querySelectorAll('#cardInputsList .card-input-row');
    parsed.forEach((item, i) => {
      if (rows[i]) {
        rows[i].querySelector('.inp-card-code').value = item.code;
        rows[i].querySelector('.inp-card-seri').value = item.seri;
      }
    });
    if ($('txtBulkInput')) $('txtBulkInput').value = '';
    toggleBulk();
  }

  // ==================== THÊM / XÓA GIỎ HÀNG & HOÀN KHO ====================
  function addToCart() {
    if (posState.isDebtViewMode) {
      alert('Đang ở chế độ Xem nợ. Hãy bấm "Thoát xem" trước khi tạo đơn.');
      return;
    }
    if (posState.isOrderSaved && !posState.isEditMode) {
      startNewOrderClean(true);
    }

    const name = ($('inpManualName')?.value || '').trim();
    const face = C.toNonNegativeNumber($('inpManualFace')?.value);
    const sellingPrice = C.toNonNegativeNumber($('inpManualSell')?.value);
    const costPrice = C.toNonNegativeNumber($('inpManualCost')?.value);
    const qty = Math.max(1, C.toNonNegativeNumber($('inpQty')?.value || 1));

    if (!name) {
      alert('Vui lòng chọn sản phẩm hoặc nhập tên sản phẩm.');
      return;
    }
    if (sellingPrice <= 0) {
      alert('Vui lòng nhập giá bán hợp lệ (> 0).');
      return;
    }

    const skuKey = C.makeInventoryKey(name, face);
    const rows = document.querySelectorAll('#cardInputsList .card-input-row');
    const cards = [];
    let needFromStock = 0;

    for (let i = 0; i < qty; i++) {
      const code = (rows[i]?.querySelector('.inp-card-code')?.value || '').trim();
      const seri = (rows[i]?.querySelector('.inp-card-seri')?.value || '').trim();
      if (!code) {
        needFromStock++;
        cards.push({ code: '', seri, fromStock: false, skuKey, _needPull: true });
      } else {
        cards.push({ code, seri, fromStock: false, skuKey });
      }
    }

    // Thuật toán xuất kho FIFO cho các ô để trống mã
    if (needFromStock > 0) {
      const pulled = Store.pullStockFIFO(skuKey, needFromStock);
      let pIdx = 0;
      for (const c of cards) {
        if (c._needPull) {
          delete c._needPull;
          if (pulled[pIdx]) {
            c.code = pulled[pIdx].code;
            c.seri = pulled[pIdx].seri || c.seri;
            c.fromStock = true;
            pIdx++;
          }
        }
      }
      if (pulled.length < needFromStock && pulled.length > 0) {
        console.info(`Kho ${skuKey} chỉ đủ rút ${pulled.length}/${needFromStock} thẻ.`);
      }
    }

    const itemNote = ($('inpItemNote')?.value || '').trim();
    posState.cartItems.push({
      productName: name,
      face,
      sellingPrice,
      costPrice,
      qty,
      total: sellingPrice * qty,
      skuKey,
      note: itemNote,
      cards
    });

    // Reset ô nhập mã thẻ & ghi chú SP về trống
    if ($('inpQty')) $('inpQty').value = 1;
    if ($('inpItemNote')) $('inpItemNote').value = '';
    if ($('newItemNoteBox')) $('newItemNoteBox').classList.remove('open');
    renderCardInputs();
    onProductChange(); // Cập nhật lại số tồn kho trên dropdown
    renderAll();
  }

  function returnUncommittedCartStock() {
    if (posState.isOrderSaved || posState.isEditMode) return 0;
    let totalReturned = 0;
    for (const item of posState.cartItems) {
      totalReturned += Store.returnStockCards(item.cards || [], item.skuKey);
    }
    return totalReturned;
  }

  function removeItem(index) {
    const item = posState.cartItems[index];
    if (!item) return;
    if (!posState.isOrderSaved && !posState.isEditMode) {
      Store.returnStockCards(item.cards || [], item.skuKey);
    }
    posState.cartItems.splice(index, 1);
    onProductChange();
    renderAll();
  }

  function resetCart() {
    if (posState.cartItems.length === 0) return;
    if (!confirm('Xóa toàn bộ giỏ hàng hiện tại? Các thẻ đã rút tự động từ kho sẽ được hoàn về kho.')) return;
    returnUncommittedCartStock();
    startNewOrderClean(true);
  }

  function formatCartCodesText(items, orderId) {
    if (!items || items.length === 0) return '';
    const lines = [`=== MÃ THẺ ĐƠN ${orderId || ''} ===`];
    items.forEach((it, idx) => {
      lines.push(`${idx + 1}. ${it.productName} (MG ${C.formatMoney(it.face)}) x${it.qty}:`);
      (it.cards || []).forEach((c, ci) => {
        if (c.code || c.seri) {
          lines.push(`   - Thẻ ${ci + 1}: Mã: ${c.code || '(trống)'}${c.seri ? ' | Seri: ' + c.seri : ''}`);
        }
      });
    });
    return lines.join('\n');
  }

  function copyCartCodes() {
    if (posState.cartItems.length === 0) {
      alert('Giỏ hàng đang trống.');
      return;
    }
    const text = formatCartCodesText(posState.cartItems, posState.orderId);
    Media.copyText(text).then(() => showToast('Đã sao chép toàn bộ mã thẻ vào Clipboard!'));
  }

  // ==================== KHÁCH HÀNG, TIỀN THỪA & NỢ CŨ ====================
  function normalizeVN(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .trim();
  }

  function hideCustomerSuggestions() {
    const pList = $('phoneSuggestList');
    const nList = $('nameSuggestList');
    if (pList) pList.classList.remove('open');
    if (nList) nList.classList.remove('open');
  }

  function renderCustomerSuggestions(mode, rawQuery) {
    const targetEl = mode === 'phone' ? $('phoneSuggestList') : $('nameSuggestList');
    const otherEl = mode === 'phone' ? $('nameSuggestList') : $('phoneSuggestList');
    if (otherEl) otherEl.classList.remove('open');
    if (!targetEl) return;

    const qRaw = String(rawQuery || '').trim();
    if (!qRaw) {
      targetEl.classList.remove('open');
      targetEl.innerHTML = '';
      return;
    }

    const qNorm = normalizeVN(qRaw);
    const qDigits = C.sanitizePhone(qRaw);
    const allCusts = Object.values(Store.getCustomers() || {});

    const scored = [];
    for (const c of allCusts) {
      const cPhone = String(c.phone || '');
      const cName = String(c.name || '');
      const cNameNorm = normalizeVN(cName);
      const cPhoneLower = cPhone.toLowerCase();

      let score = 0;
      if (mode === 'phone') {
        if (qDigits && cPhone.startsWith(qDigits)) score = 3;
        else if (qDigits && cPhone.includes(qDigits)) score = 2;
        else if (cPhoneLower.includes(qNorm) || (qNorm && cNameNorm.includes(qNorm))) score = 1;
      } else {
        if (cNameNorm.startsWith(qNorm)) score = 3;
        else if (cNameNorm.includes(qNorm)) score = 2;
        else if (qDigits && cPhone.includes(qDigits)) score = 1;
      }

      if (score > 0) scored.push({ c, score });
    }

    scored.sort((a, b) => b.score - a.score || String(a.c.name || '').localeCompare(String(b.c.name || '')));
    const top = scored.slice(0, 8);

    if (top.length === 0) {
      targetEl.classList.remove('open');
      targetEl.innerHTML = '';
      return;
    }

    targetEl.innerHTML = top.map(({ c }) => {
      const debt = Store.getCustomerActiveDebtTotal(c.phone);
      const cred = Store.getCustomerCredit(c.phone);
      const badges = [
        debt > 0 ? `<span class="sug-badge debt">Nợ ${C.formatMoney(debt)}</span>` : '',
        cred > 0 ? `<span class="sug-badge cred">Ví ${C.formatMoney(cred)}</span>` : ''
      ].filter(Boolean).join('');

      const primaryTxt = mode === 'phone'
        ? `<b>${escapeHtml(c.name || 'Khách hàng')}</b> <span class="sug-sub">${escapeHtml(c.phone)}</span>`
        : `<b>${escapeHtml(c.name || 'Khách hàng')}</b> <span class="sug-sub">${escapeHtml(c.phone)}</span>`;

      return `
        <div class="cust-suggest-item" onmousedown="event.preventDefault();selectCustomerSuggestion('${escapeHtml(c.phone)}')">
          <div class="sug-main">${primaryTxt}</div>
          ${badges ? `<div class="sug-badges">${badges}</div>` : ''}
        </div>`;
    }).join('');
    targetEl.classList.add('open');
  }

  function selectCustomerSuggestion(phone) {
    const p = C.sanitizePhone(phone);
    const cust = Store.getCustomers()[p];
    if ($('inpPhone')) $('inpPhone').value = cust ? cust.phone : p;
    if ($('inpCustomerName') && cust) $('inpCustomerName').value = cust.name || '';
    hideCustomerSuggestions();

    const creditBal = Store.getCustomerCredit(p);
    if (posState.appliedCredit > creditBal) {
      posState.appliedCredit = 0;
    }
    renderCustomerAlerts();
    renderAll();
  }

  function onCustomerPhoneInput() {
    const rawVal = $('inpPhone')?.value || '';
    const phone = C.sanitizePhone(rawVal);
    const cust = Store.getCustomers()[phone];
    if (cust && $('inpCustomerName') && !posState.isEditMode) {
      $('inpCustomerName').value = cust.name || '';
    }
    // Reset ví đang áp nếu đổi khách khác
    const creditBal = Store.getCustomerCredit(phone);
    if (posState.appliedCredit > creditBal) {
      posState.appliedCredit = 0;
    }
    renderCustomerSuggestions('phone', rawVal);
    renderCustomerAlerts();
    renderAll();
  }

  function onCustomerNameInput() {
    const rawVal = $('inpCustomerName')?.value || '';
    renderCustomerSuggestions('name', rawVal);
    renderAll();
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      if (!e.target || !e.target.closest || !e.target.closest('.autocomplete-field')) {
        hideCustomerSuggestions();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideCustomerSuggestions();
    });
  }

  function renderCustomerAlerts() {
    const phone = C.sanitizePhone($('inpPhone')?.value || '');
    const creditBal = Store.getCustomerCredit(phone);
    const oldDebt = Store.getCustomerActiveDebtTotal(phone);

    const creditBox = $('creditAlertBox');
    if (creditBox) {
      if (creditBal > 0 && !posState.isDebtViewMode) {
        creditBox.style.display = 'flex';
        $('lblCustomerCredit').textContent = C.formatMoneyVND(creditBal);
      } else {
        creditBox.style.display = 'none';
      }
    }

    const debtBox = $('oldDebtAlertBox');
    if (debtBox) {
      if (oldDebt > 0 && !posState.isDebtViewMode) {
        debtBox.style.display = 'flex';
        $('lblCustomerOldDebt').textContent = C.formatMoneyVND(oldDebt);
      } else {
        debtBox.style.display = 'none';
        if ($('toggleOldDebt')) $('toggleOldDebt').checked = false;
      }
    }
  }

  function applyCreditToOrder() {
    const phone = C.sanitizePhone($('inpPhone')?.value || '');
    const creditBal = Store.getCustomerCredit(phone);
    if (creditBal <= 0) return;

    const summary = getCurrentSummary();
    // Dùng trần maxCreditAllowed = Math.max(0, subTotal + surcharge - discount) để không bao giờ âm tiền
    posState.appliedCredit = Math.min(creditBal, summary.maxCreditAllowed);
    renderAll();
    showToast(`Đã áp dụng ${C.formatMoneyVND(posState.appliedCredit)} từ ví tiền thừa.`);
  }

  function clearCreditManual() {
    const phone = C.sanitizePhone($('inpPhone')?.value || '');
    if (!phone) return;
    const bal = Store.getCustomerCredit(phone);
    if (bal <= 0) return;
    if (!confirm(`Đặt số dư ví tiền thừa (${C.formatMoneyVND(bal)}) của khách ${phone} về 0?`)) return;
    Store.setCustomerCredit(phone, 0, 'Xóa thủ công tại màn hình bán hàng', posState.orderId);
    posState.appliedCredit = 0;
    renderCustomerAlerts();
    renderAll();
  }

  // ==================== PHƯƠNG THỨC THANH TOÁN & NGÂN HÀNG ====================
  function setPayment(method) {
    posState.paymentMethod = method;
    ['CASH', 'TRANSFER', 'DEBT'].forEach(m => {
      const btn = $('btnPay_' + m);
      if (btn) btn.classList.toggle('active', m === method);
    });

    const subBank = $('subBankOptions');
    if (subBank) subBank.style.display = (method === 'TRANSFER' || method === 'DEBT') ? 'flex' : 'none';

    if (method === 'DEBT') {
      posState.isManualPaidStatus = true;
      setPaymentStatus(false, true);
    } else {
      renderAll();
    }
  }

  function selectBank(bankIdx) {
    posState.selectedBank = bankIdx;
    [1, 2, 3].forEach(i => {
      const btn = $('btnBank_' + i);
      if (btn) btn.classList.toggle('active', i === bankIdx);
    });
    renderAll();
  }

  function setPaymentStatus(paid, fromSystem) {
    posState.isPaid = Boolean(paid);
    if (!fromSystem) {
      posState.isManualPaidStatus = true;
    }
    if ($('btnStatusUnpaid')) $('btnStatusUnpaid').classList.toggle('active', !posState.isPaid);
    if ($('btnStatusPaid')) $('btnStatusPaid').classList.toggle('active', posState.isPaid);
    renderAll();
  }

  // ==================== TÍNH TOÁN & RENDER HÓA ĐƠN ====================
  function getCurrentSummary() {
    const phone = C.sanitizePhone($('inpPhone')?.value || '');
    const oldDebt = posState.isEditMode ? 0 : Store.getCustomerActiveDebtTotal(phone);
    const includeOldDebt = Boolean($('toggleOldDebt')?.checked) && oldDebt > 0;

    return C.calcOrderSummary(posState.cartItems, {
      surcharge: $('inpSurcharge')?.value || 0,
      discount: $('inpDiscount')?.value || 0,
      oldDebt,
      includeOldDebt,
      appliedCredit: posState.appliedCredit,
      prepaid: $('inpPrepaid')?.value || 0
    });
  }

  function renderCartList() {
    const tbody = $('cartTableBody');
    if (!tbody) return;
    if (posState.cartItems.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Chưa có sản phẩm trong giỏ</td></tr>';
      return;
    }

    tbody.innerHTML = posState.cartItems.map((it, i) => {
      const stockCnt = (it.cards || []).filter(c => c.fromStock).length;
      const stockTag = stockCnt > 0 ? `<span class="mini-badge">Kho: ${stockCnt}</span>` : '';
      const hasNote = Boolean((it.note || '').trim());
      const noteEditorHtml = it._noteOpen
        ? `<div class="cart-item-note-wrap"><input type="text" id="cartItemNote_${i}" class="cart-item-note-input" value="${escapeHtml(it.note || '')}" placeholder="Nhập ghi chú công khai cho SP này..." oninput="updateCartItemNote(${i}, this.value)"></div>`
        : (hasNote ? `<div class="cart-item-note-preview">📝 ${escapeHtml(it.note)}</div>` : '');
      return `
        <tr>
          <td>
            <div class="cart-item-name">${escapeHtml(it.productName)} ${stockTag}</div>
            <div class="cart-item-sub">MG ${C.formatMoney(it.face)} × ${C.formatMoney(it.sellingPrice)}đ</div>
            ${noteEditorHtml}
          </td>
          <td class="num">${it.qty}</td>
          <td class="num">${C.formatMoney(it.total)}</td>
          <td class="num">
            <div class="cart-row-actions">
              <button type="button" class="btn-note-paper btn-note-paper-sm${hasNote ? ' has-note' : ''}" onclick="toggleCartItemNote(${i})" title="${hasNote ? 'Sửa ghi chú sản phẩm' : 'Thêm ghi chú sản phẩm'}">${PAPER_PLUS_ICON_SVG}</button>
              <button type="button" class="btn-icon-del" onclick="removeItem(${i})" title="Xóa dòng">✖</button>
            </div>
          </td>
        </tr>`;
    }).join('');
  }

  function renderInvoicePreview(summary) {
    const cfg = Store.getStoreConfig();
    const area = $('invoiceArea');
    if (!area) return;

    // Áp khổ giấy K80 / K57
    area.classList.toggle('paper-k57', cfg.paperSize === 'K57');
    area.classList.toggle('debt-notice-mode', posState.isDebtViewMode);

    if ($('invShopName')) $('invShopName').textContent = cfg.shopName || 'CỬA HÀNG';
    if ($('invShopSlogan')) $('invShopSlogan').textContent = cfg.slogan || '';
    if ($('invShopHotline')) $('invShopHotline').textContent = cfg.hotline ? `Hotline: ${cfg.hotline}` : '';

    if (posState.isDebtViewMode && posState.viewingDebtRecord) {
      renderDebtNoticePreview(posState.viewingDebtRecord, cfg);
      return;
    }

    if ($('invTitle')) $('invTitle').textContent = 'HÓA ĐƠN BÁN HÀNG';
    if ($('invOrderId')) $('invOrderId').textContent = posState.orderId;
    if ($('invDate')) $('invDate').textContent = `${$('inpDate')?.value || C.getTodayISO()} ${getOrderTimeInput().slice(0, 5)}`;
    if ($('invCustName')) $('invCustName').textContent = ($('inpCustomerName')?.value || 'Khách lẻ').trim();
    if ($('invCustPhone')) $('invCustPhone').textContent = ($('inpPhone')?.value || '---').trim();

    // Bảng sản phẩm trên hóa đơn
    const invBody = $('invItemsBody');
    if (invBody) {
      if (posState.cartItems.length === 0) {
        invBody.innerHTML = '<tr><td colspan="3" class="empty-cell">Trống</td></tr>';
      } else {
        invBody.innerHTML = posState.cartItems.map(it => {
          const faceLabel = C.toNonNegativeNumber(it.face) > 0 ? ` x${C.formatMoney(it.face)}` : '';
          const cardLines = (it.cards || [])
            .filter(c => c.code || c.seri)
            .map(c => {
              const codeHtml = c.code
                ? `<div class="inv-card-row"><span class="inv-card-lbl">MÃ:</span><span class="inv-card-val">${escapeHtml(C.formatReadableCode(c.code))}</span></div>`
                : '';
              const seriHtml = c.seri
                ? `<div class="inv-card-row${c.code ? ' has-divider' : ''}"><span class="inv-card-lbl seri">SERI:</span><span class="inv-card-seri">${escapeHtml(c.seri)}</span></div>`
                : '';
              return `<div class="inv-card-box card-secret-line">${codeHtml}${seriHtml}</div>`;
            })
            .join('');
          const itemNoteTxt = String(it.note || '').trim();
          const itemNoteHtml = itemNoteTxt ? `<div class="inv-item-note">📝 ${escapeHtml(itemNoteTxt)}</div>` : '';
          return `
            <tr>
              <td class="col-prod">
                <div class="inv-prod-name">${escapeHtml(it.productName)}${faceLabel}</div>
                ${itemNoteHtml}
                ${cardLines}
              </td>
              <td class="col-qty">${it.qty}</td>
              <td class="col-amt">${C.formatMoney(it.total)}</td>
            </tr>`;
        }).join('');
      }
    }

    // Ghi chú công khai hiển thị trên hóa đơn
    const pubNoteVal = ($('inpPublicNote')?.value || '').trim();
    const pubNoteBox = $('invPublicNoteBox');
    if (pubNoteBox) {
      if (pubNoteVal) {
        pubNoteBox.style.display = 'block';
        pubNoteBox.innerHTML = `<b>Ghi chú:</b> ${escapeHtml(pubNoteVal)}`;
      } else {
        pubNoteBox.style.display = 'none';
        pubNoteBox.innerHTML = '';
      }
    }

    // Tổng tiền
    if ($('outSubTotal')) $('outSubTotal').textContent = C.formatMoneyVND(summary.subTotal);
    toggleRow('rowSurcharge', summary.surcharge > 0, 'outSurcharge', '+' + C.formatMoneyVND(summary.surcharge));
    toggleRow('rowDiscount', summary.discount > 0, 'outDiscount', '-' + C.formatMoneyVND(summary.discount));
    toggleRow('rowCreditUsed', summary.effectiveCredit > 0, 'outCreditUsed', '-' + C.formatMoneyVND(summary.effectiveCredit));
    toggleRow('rowOldDebt', summary.includeOldDebt && summary.oldDebt > 0, 'outOldDebt', '+' + C.formatMoneyVND(summary.oldDebt));
    toggleRow('rowPrepaid', summary.prepaid > 0, 'outPrepaid', '-' + C.formatMoneyVND(summary.prepaid));

    // Dòng chốt cuối cùng
    const lblFinal = $('lblFinalTitle');
    const outFinal = $('outFinalTotal');
    if (summary.displayRemain < 0) {
      if (lblFinal) lblFinal.textContent = 'TIỀN THỪA KHÁCH:';
      if (outFinal) outFinal.textContent = C.formatMoneyVND(Math.abs(summary.displayRemain));
    } else if (summary.prepaid > 0) {
      if (lblFinal) lblFinal.textContent = 'CÒN NỢ LẠI:';
      if (outFinal) outFinal.textContent = C.formatMoneyVND(summary.displayRemain);
    } else {
      if (lblFinal) lblFinal.textContent = 'TỔNG CỘNG:';
      if (outFinal) outFinal.textContent = C.formatMoneyVND(summary.displayTotal);
    }

    // Con dấu trạng thái
    const stamp = $('invStamp');
    if (stamp) {
      if (posState.isPaid) {
        stamp.textContent = 'ĐÃ THANH TOÁN';
        stamp.className = 'inv-stamp paid';
      } else if (posState.paymentMethod === 'DEBT') {
        stamp.textContent = 'GHI NỢ';
        stamp.className = 'inv-stamp debt';
      } else {
        stamp.textContent = 'CHƯA THANH TOÁN';
        stamp.className = 'inv-stamp unpaid';
      }
    }

    // Cảnh báo thông minh nếu bật Gộp nợ cũ + trả vượt đơn mới
    const allocHint = $('allocationHint');
    if (allocHint) {
      if (summary.includeOldDebt && summary.paidForOldDebt > 0) {
        allocHint.style.display = 'block';
        allocHint.innerHTML = `💡 Phân bổ tự động: Trả đủ đơn mới <b>${C.formatMoneyVND(summary.paidForNewOrder)}</b> + Gạch nợ cũ (FIFO) <b>${C.formatMoneyVND(summary.paidForOldDebt)}</b>${summary.newCreditExcess > 0 ? ` + Dư ví <b>${C.formatMoneyVND(summary.newCreditExcess)}</b>` : ''}.`;
      } else if (posState.isPaid && summary.displayRemain > 0 && summary.prepaid > 0) {
        allocHint.style.display = 'block';
        allocHint.innerHTML = `⚠️ Chú ý: Đang chọn <b>Đã TT</b> nhưng tiền khách trả (${C.formatMoneyVND(summary.prepaid)}) nhỏ hơn tổng cần thu (${C.formatMoneyVND(summary.displayTotal)}).`;
      } else {
        allocHint.style.display = 'none';
      }
    }

    // Mã QR thanh toán
    const qrBox = $('invPaymentQrBox');
    const qrImg = $('invVietQrImg');
    const qrAmt = Math.max(0, summary.displayRemain);
    const showQr = !posState.isPaid && qrAmt > 0 && (posState.paymentMethod === 'TRANSFER' || posState.paymentMethod === 'DEBT');
    if (qrBox) {
      if (showQr) {
        const bank = (cfg.banks || [])[posState.selectedBank - 1] || cfg.banks[0];
        if (bank && bank.accNum) {
          qrBox.style.display = 'block';
          if ($('invBankInfo')) {
            $('invBankInfo').innerHTML = `<b>${escapeHtml(bank.bankId)}</b> — ${escapeHtml(bank.accNum)}<br>${escapeHtml(bank.accName)}`;
          }
          Media.setVietQRImage(qrImg, bank, qrAmt, `TT ${posState.orderId}`);
        } else {
          qrBox.style.display = 'none';
        }
      } else {
        qrBox.style.display = 'none';
      }
    }

    // Ghi chú nhỏ chân trang hóa đơn
    const footerEl = $('invFooterNote');
    if (footerEl) {
      const fNote = String(cfg.footerNote || '').trim();
      if (fNote) {
        footerEl.style.display = 'block';
        footerEl.textContent = fNote;
      } else {
        footerEl.style.display = 'none';
        footerEl.textContent = '';
      }
    }

    // Mã vạch CODE128 & QR nhỏ góc phải
    Media.renderTrackingCodes('#trackingBarcode', 'trackingQrCode', posState.orderId, cfg.trackingQrUrl);
  }

  function renderDebtNoticePreview(debt, cfg) {
    if ($('invTitle')) $('invTitle').textContent = 'THÔNG BÁO CÔNG NỢ';
    if ($('invOrderId')) $('invOrderId').textContent = debt.orderId || debt.id;
    if ($('invDate')) $('invDate').textContent = debt.date || C.getTodayISO();
    if ($('invCustName')) $('invCustName').textContent = debt.customerName || 'Khách hàng';
    if ($('invCustPhone')) $('invCustPhone').textContent = debt.phone || '---';

    const invBody = $('invItemsBody');
    if (invBody) {
      invBody.innerHTML = `
        <tr>
          <td>Công nợ hóa đơn <b>${escapeHtml(debt.orderId || debt.id)}</b><br>Tổng gốc: ${C.formatMoneyVND(debt.originalAmount)}<br>Đã trả: ${C.formatMoneyVND(debt.paidAmount)}</td>
          <td class="num">1</td>
          <td class="num">${C.formatMoney(debt.remainingAmount)}</td>
        </tr>`;
    }

    if ($('outSubTotal')) $('outSubTotal').textContent = C.formatMoneyVND(debt.originalAmount);
    toggleRow('rowSurcharge', false);
    toggleRow('rowDiscount', false);
    toggleRow('rowCreditUsed', false);
    toggleRow('rowOldDebt', false);
    toggleRow('rowPrepaid', debt.paidAmount > 0, 'outPrepaid', '-' + C.formatMoneyVND(debt.paidAmount));
    if ($('lblFinalTitle')) $('lblFinalTitle').textContent = 'SỐ TIỀN CÒN NỢ:';
    if ($('outFinalTotal')) $('outFinalTotal').textContent = C.formatMoneyVND(debt.remainingAmount);

    const stamp = $('invStamp');
    if (stamp) {
      stamp.textContent = debt.remainingAmount > 0 ? 'CÒN CÔNG NỢ' : 'ĐÃ TẤT TOÁN';
      stamp.className = 'inv-stamp ' + (debt.remainingAmount > 0 ? 'debt' : 'paid');
    }

    const qrBox = $('invPaymentQrBox');
    const qrImg = $('invVietQrImg');
    if (qrBox && debt.remainingAmount > 0) {
      const bank = (cfg.banks || [])[posState.selectedBank - 1] || cfg.banks[0];
      if (bank && bank.accNum) {
        qrBox.style.display = 'block';
        if ($('invBankInfo')) {
          $('invBankInfo').innerHTML = `<b>${escapeHtml(bank.bankId)}</b> — ${escapeHtml(bank.accNum)}<br>${escapeHtml(bank.accName)}`;
        }
        Media.setVietQRImage(qrImg, bank, debt.remainingAmount, `TRA NO ${debt.orderId || debt.phone}`);
      } else {
        qrBox.style.display = 'none';
      }
    } else if (qrBox) {
      qrBox.style.display = 'none';
    }

    Media.renderTrackingCodes('#trackingBarcode', 'trackingQrCode', debt.orderId || debt.id, cfg.trackingQrUrl);
  }

  function toggleRow(rowId, show, valId, text) {
    const row = $(rowId);
    if (!row) return;
    row.style.display = show ? 'flex' : 'none';
    if (show && valId && $(valId)) $(valId).textContent = text;
  }

  function renderAll() {
    // Đảm bảo không có số âm trong các ô nhập tiền
    ['inpSurcharge', 'inpDiscount', 'inpPrepaid'].forEach(id => {
      const el = $(id);
      if (el && Number(el.value) < 0) el.value = 0;
    });

    const summary = getCurrentSummary();

    // Sửa lỗi tự động bật Đã TT không tự nhả lại
    if (!posState.isDebtViewMode && !posState.isManualPaidStatus && posState.paymentMethod !== 'DEBT') {
      const shouldBePaid = summary.displayTotal > 0 && summary.prepaid >= summary.displayTotal;
      if (posState.isPaid !== shouldBePaid) {
        posState.isPaid = shouldBePaid;
        if ($('btnStatusUnpaid')) $('btnStatusUnpaid').classList.toggle('active', !posState.isPaid);
        if ($('btnStatusPaid')) $('btnStatusPaid').classList.toggle('active', posState.isPaid);
      }
    }

    renderCartList();
    renderInvoicePreview(summary);
    updateActionGroupsUI();
    renderTodayStatsBar();
  }

  function updateActionGroupsUI() {
    if ($('groupNormalBtns')) $('groupNormalBtns').style.display = (!posState.isEditMode && !posState.isDebtViewMode) ? 'grid' : 'none';
    if ($('groupEditBtns')) $('groupEditBtns').style.display = posState.isEditMode ? 'grid' : 'none';
    if ($('groupDebtBtns')) $('groupDebtBtns').style.display = posState.isDebtViewMode ? 'grid' : 'none';

    const editBanner = $('editModeBanner');
    if (editBanner) {
      if (posState.isEditMode) {
        editBanner.style.display = 'flex';
        $('editBannerText').textContent = `✏️ Đang sửa đơn hàng: ${posState.orderId}`;
      } else if (posState.isDebtViewMode) {
        editBanner.style.display = 'flex';
        $('editBannerText').textContent = `🔴 Đang xem Thông báo công nợ: ${posState.viewingDebtRecord?.orderId || ''}`;
      } else {
        editBanner.style.display = 'none';
      }
    }
    if ($('inpOrderId')) $('inpOrderId').readOnly = posState.isEditMode || posState.isDebtViewMode;
  }

  function renderTodayStatsBar() {
    const targetDate = $('inpDate')?.value || C.getTodayISO();
    const s = C.calculateDailyRevenue(Store.getAllHistory(), Store.getDebts(), targetDate);
    if ($('statRevenue')) $('statRevenue').textContent = C.formatMoneyVND(s.revenue);
    if ($('statCash')) $('statCash').textContent = C.formatMoneyVND(s.cash);
    if ($('statTransfer')) $('statTransfer').textContent = C.formatMoneyVND(s.transfer);
    if ($('statWallet')) $('statWallet').textContent = C.formatMoneyVND(s.walletUsed);
    if ($('statDebt')) $('statDebt').textContent = C.formatMoneyVND(s.newDebt);
    if ($('statDebtCollected')) $('statDebtCollected').textContent = C.formatMoneyVND(s.debtCollectedTotal);
    if ($('statProfit')) $('statProfit').textContent = C.formatMoneyVND(s.netProfit);
  }

  // ==================== CHỐT ĐƠN / SỬA ĐƠN / ĐƠN MỚI ====================
  function confirmOrder() {
    if (posState.cartItems.length === 0) {
      alert('Giỏ hàng đang trống. Vui lòng thêm ít nhất 1 sản phẩm.');
      return;
    }

    const summary = getCurrentSummary();
    if (posState.isPaid && summary.prepaid > 0 && summary.prepaid < summary.displayTotal) {
      if (!confirm(`Bạn đang chọn ĐÃ THANH TOÁN nhưng khách mới trả ${C.formatMoneyVND(summary.prepaid)} / ${C.formatMoneyVND(summary.displayTotal)}. Tiếp tục lưu là Đã TT?`)) {
        return;
      }
    }

    // Chốt SĐT khách
    let phone = C.sanitizePhone($('inpPhone')?.value || '');
    if (!phone) {
      phone = C.generateGuestPhone();
      if ($('inpPhone')) $('inpPhone').value = phone;
    }
    const custName = ($('inpCustomerName')?.value || '').trim() || 'Khách lẻ';
    Store.upsertCustomer(phone, custName);

    // Chốt finalOrderId duy nhất ngay từ đầu (chống đứt gãy liên kết Lịch sử - Sổ nợ - Ví)
    const rawId = ($('inpOrderId')?.value || '').trim() || posState.orderId;
    const finalOrderId = Store.ensureUniqueOrderId(rawId);
    posState.orderId = finalOrderId;
    if ($('inpOrderId')) $('inpOrderId').value = finalOrderId;

    const orderDate = $('inpDate')?.value || C.getTodayISO();
    const orderNote = ($('inpNote')?.value || '').trim();
    const orderPublicNote = ($('inpPublicNote')?.value || '').trim();

    // 1. Trừ ví tiền thừa nếu có dùng
    if (summary.effectiveCredit > 0) {
      Store.adjustCustomerCredit(phone, -summary.effectiveCredit, `Dùng ví cho đơn ${finalOrderId}`, finalOrderId);
    }

    // 2. Nếu bật gộp nợ cũ và khách trả vượt đơn mới -> tự động gạch nợ cũ FIFO
    if (summary.includeOldDebt && summary.paidForOldDebt > 0) {
      Store.payCustomerDebtsFIFO(
        phone,
        summary.paidForOldDebt,
        posState.paymentMethod === 'TRANSFER' ? 'TRANSFER' : 'CASH',
        `Gạch nợ gộp cùng đơn ${finalOrderId}`,
        false
      );
    }

    // 3. Nếu vẫn còn tiền thừa thực sự (newCreditExcess > 0) -> hỏi lưu vào ví tiền thừa
    if (summary.newCreditExcess > 0) {
      if (confirm(`Khách trả dư ${C.formatMoneyVND(summary.newCreditExcess)}. Lưu số tiền thừa này vào Ví khách hàng?`)) {
        Store.adjustCustomerCredit(phone, summary.newCreditExcess, `Tiền thừa từ đơn ${finalOrderId}`, finalOrderId);
      }
    }

    // 4. Lưu hóa đơn (KHÔNG lưu nợ cũ vào doanh thu đơn mới)
    const isActuallyPaid = posState.isPaid || (summary.newOrderRemain === 0 && posState.paymentMethod !== 'DEBT');
    const orderRecord = {
      id: finalOrderId,
      date: orderDate,
      time: getOrderTimeInput(),
      createdAt: new Date().toISOString(),
      phone,
      customerName: custName,
      note: orderNote,
      publicNote: orderPublicNote,
      items: posState.cartItems.map(({ _noteOpen, ...rest }) => JSON.parse(JSON.stringify({ ...rest, note: String(rest.note || '').trim() }))),
      subTotal: summary.subTotal,
      surcharge: summary.surcharge,
      discount: summary.discount,
      revenue: summary.revenue,             // Doanh thu thực không trừ ví
      creditUsed: summary.effectiveCredit,
      orderNetTotal: summary.orderNetTotal, // Số thực cần thu của đơn mới
      total: summary.orderNetTotal,
      prepaid: summary.paidForNewOrder,
      paymentMethod: posState.paymentMethod,
      selectedBank: posState.selectedBank,
      isPaid: isActuallyPaid,
      netProfit: summary.netProfit
    };

    Store.saveNewOrder(orderRecord);

    // 5. Ghi sổ nợ nếu chưa thanh toán đủ đơn mới
    if (!isActuallyPaid && (posState.paymentMethod === 'DEBT' || summary.newOrderRemain > 0)) {
      Store.addDebtRecord({
        id: 'DEBT_' + finalOrderId,
        orderId: finalOrderId,
        phone,
        customerName: custName,
        date: orderDate,
        createdAt: orderRecord.createdAt,
        originalAmount: summary.orderNetTotal,
        paidAmount: summary.paidForNewOrder,
        remainingAmount: summary.newOrderRemain,
        payLogs: []
      });
    }

    posState.isOrderSaved = true;
    renderCustomerAlerts();
    renderAll();
    showToast(`✅ Đã lưu đơn ${finalOrderId} thành công!`);
  }

  function saveEditedOrder() {
    if (!posState.isEditMode || !posState.editingOrderId) return;
    if (posState.cartItems.length === 0) {
      alert('Giỏ hàng không được trống khi lưu cập nhật.');
      return;
    }

    const found = Store.findOrderById(posState.editingOrderId);
    const oldOrder = found ? found.order : {};
    const summary = getCurrentSummary();
    const phone = C.sanitizePhone($('inpPhone')?.value || '') || oldOrder.phone || C.generateGuestPhone();
    const custName = ($('inpCustomerName')?.value || '').trim() || 'Khách lẻ';
    Store.upsertCustomer(phone, custName);

    const updated = {
      ...oldOrder,
      id: posState.editingOrderId,
      date: $('inpDate')?.value || oldOrder.date || C.getTodayISO(),
      time: getOrderTimeInput(),
      phone,
      customerName: custName,
      note: ($('inpNote')?.value || '').trim(),
      publicNote: ($('inpPublicNote')?.value || '').trim(),
      items: posState.cartItems.map(({ _noteOpen, ...rest }) => JSON.parse(JSON.stringify({ ...rest, note: String(rest.note || '').trim() }))),
      subTotal: summary.subTotal,
      surcharge: summary.surcharge,
      discount: summary.discount,
      revenue: summary.revenue,
      creditUsed: summary.effectiveCredit,
      orderNetTotal: summary.orderNetTotal,
      total: summary.orderNetTotal,
      prepaid: Math.min(summary.orderNetTotal, summary.prepaid),
      paymentMethod: posState.paymentMethod,
      selectedBank: posState.selectedBank,
      isPaid: posState.isPaid,
      netProfit: summary.netProfit,
      updatedAt: new Date().toISOString()
    };

    Store.saveEditedOrderRecord(updated);
    showToast(`💾 Đã cập nhật đơn ${updated.id}!`);
    cancelEditMode();
  }

  function loadOrderIntoEditMode(order) {
    if (!order) return;
    returnUncommittedCartStock();

    posState.isEditMode = true;
    posState.isDebtViewMode = false;
    posState.viewingDebtRecord = null;
    posState.editingOrderId = order.id;
    posState.orderId = order.id;
    posState.isOrderSaved = true;
    posState.cartItems = JSON.parse(JSON.stringify(order.items || []));
    posState.appliedCredit = C.toNonNegativeNumber(order.creditUsed);
    posState.paymentMethod = order.paymentMethod || 'CASH';
    posState.selectedBank = order.selectedBank || 1;
    posState.isPaid = Boolean(order.isPaid);
    posState.isManualPaidStatus = true;

    if ($('inpOrderId')) $('inpOrderId').value = order.id;
    if ($('inpDate')) $('inpDate').value = order.date || C.getTodayISO();
    if ($('inpTime')) $('inpTime').value = normalizeTimeForInput(order.time);
    if ($('inpPhone')) $('inpPhone').value = order.phone || '';
    if ($('inpCustomerName')) $('inpCustomerName').value = order.customerName || '';
    if ($('inpNote')) $('inpNote').value = order.note || '';
    if ($('inpPublicNote')) $('inpPublicNote').value = order.publicNote || '';
    if ($('inpSurcharge')) $('inpSurcharge').value = order.surcharge || 0;
    if ($('inpDiscount')) $('inpDiscount').value = order.discount || 0;
    if ($('inpPrepaid')) $('inpPrepaid').value = order.prepaid || 0;
    if ($('toggleOldDebt')) $('toggleOldDebt').checked = false;

    setPayment(posState.paymentMethod);
    selectBank(posState.selectedBank);
    setPaymentStatus(posState.isPaid, true);
    renderCustomerAlerts();
    renderAll();
  }

  function enterDebtViewMode(debt) {
    if (!debt) return;
    posState.isDebtViewMode = true;
    posState.isEditMode = false;
    posState.viewingDebtRecord = debt;
    renderAll();
  }

  function cancelEditMode() {
    posState.isEditMode = false;
    posState.editingOrderId = null;
    posState.isDebtViewMode = false;
    posState.viewingDebtRecord = null;
    startNewOrderClean(true);
  }

  function startNewOrderClean(skipConfirm) {
    if (!skipConfirm && !posState.isOrderSaved && posState.cartItems.length > 0) {
      if (!confirm('Đơn hiện tại chưa được lưu. Tạo đơn mới sẽ hoàn lại các thẻ đã rút từ kho?')) return;
      returnUncommittedCartStock();
    }

    posState.orderId = C.generateOrderId();
    posState.date = C.getTodayISO();
    posState.cartItems = [];
    posState.appliedCredit = 0;
    posState.isOrderSaved = false;
    posState.isEditMode = false;
    posState.editingOrderId = null;
    posState.isDebtViewMode = false;
    posState.viewingDebtRecord = null;
    posState.isManualPaidStatus = false;
    posState.isPaid = false;

    if ($('inpOrderId')) $('inpOrderId').value = posState.orderId;
    if ($('inpDate')) $('inpDate').value = posState.date;
    if ($('inpTime')) $('inpTime').value = C.getNowTimeStr();
    if ($('inpItemNote')) $('inpItemNote').value = '';
    if ($('newItemNoteBox')) $('newItemNoteBox').classList.remove('open');
    if ($('inpPhone')) $('inpPhone').value = '';
    if ($('inpCustomerName')) $('inpCustomerName').value = '';
    if ($('inpNote')) $('inpNote').value = '';
    if ($('inpPublicNote')) $('inpPublicNote').value = '';
    if ($('inpSurcharge')) $('inpSurcharge').value = 0;
    if ($('inpDiscount')) $('inpDiscount').value = 0;
    if ($('inpPrepaid')) $('inpPrepaid').value = 0;
    if ($('toggleOldDebt')) $('toggleOldDebt').checked = false;
    if ($('inpQty')) $('inpQty').value = 1;

    renderCardInputs();
    setPayment('CASH');
    setPaymentStatus(false, true);
    renderCustomerAlerts();
    onProductChange();
    renderAll();
  }

  // ==================== IN, TẢI ẢNH, CHIA SẺ & HÓA ĐƠN TẠM TÍNH ====================
  function printOfficial() {
    if (posState.isDebtViewMode) {
      alert('Đang ở chế độ Xem báo nợ. Hãy dùng nút "Gửi ảnh báo nợ" thay vì in hóa đơn.');
      return;
    }
    document.body.classList.remove('printing-history', 'provisional-mode');
    window.print();
  }

  function printProvisional() {
    if (posState.isDebtViewMode) return;
    const titleEl = $('invTitle');
    const prevTitle = titleEl ? titleEl.textContent : '';
    if (titleEl) titleEl.textContent = 'HÓA ĐƠN TẠM TÍNH (ẨN MÃ)';
    document.body.classList.remove('printing-history');
    document.body.classList.add('provisional-mode');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('provisional-mode');
      if (titleEl) titleEl.textContent = prevTitle;
    }, 300);
  }

  async function downloadInvoiceImage() {
    try {
      const prefix = posState.isDebtViewMode ? 'BaoNo_' : 'HD_';
      await Media.downloadElementImage('invoiceArea', `${prefix}${posState.orderId}.png`);
    } catch (e) {
      alert('Lỗi tải ảnh: ' + e.message);
    }
  }

  async function shareInvoiceImage() {
    try {
      const prefix = posState.isDebtViewMode ? 'BaoNo_' : 'HD_';
      await Media.shareElementImage('invoiceArea', `${prefix}${posState.orderId}.png`, `Hóa đơn ${posState.orderId}`);
    } catch (e) {
      alert('Lỗi chia sẻ ảnh: ' + e.message);
    }
  }

  async function shareProvisionalImage() {
    const titleEl = $('invTitle');
    const prevTitle = titleEl ? titleEl.textContent : '';
    if (titleEl) titleEl.textContent = 'HÓA ĐƠN TẠM TÍNH';
    document.body.classList.add('provisional-mode');
    try {
      await Media.shareElementImage('invoiceArea', `TamTinh_${posState.orderId}.png`, `Tạm tính ${posState.orderId}`);
    } catch (e) {
      alert('Lỗi chia sẻ ảnh tạm tính: ' + e.message);
    } finally {
      document.body.classList.remove('provisional-mode');
      if (titleEl) titleEl.textContent = prevTitle;
    }
  }

  function showToast(msg) {
    let t = $('appToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'appToast';
      t.className = 'app-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  global.AppPOS = {
    posState,
    populateCatalogDropdowns,
    onCategoryChange,
    onProductChange,
    onPriceChange,
    updateStockHint,
    renderCardInputs,
    toggleBulk,
    processBulkData,
    toggleNewItemNoteBox,
    toggleCartItemNote,
    updateCartItemNote,
    addToCart,
    removeItem,
    resetCart,
    copyCartCodes,
    formatCartCodesText,
    onCustomerPhoneInput,
    onCustomerNameInput,
    selectCustomerSuggestion,
    hideCustomerSuggestions,
    renderCustomerAlerts,
    applyCreditToOrder,
    clearCreditManual,
    setPayment,
    selectBank,
    setPaymentStatus,
    renderAll,
    renderTodayStatsBar,
    confirmOrder,
    saveEditedOrder,
    loadOrderIntoEditMode,
    enterDebtViewMode,
    cancelEditMode,
    startNewOrderClean,
    printOfficial,
    printProvisional,
    downloadInvoiceImage,
    shareInvoiceImage,
    shareProvisionalImage,
    showToast
  };
})(typeof window !== 'undefined' ? window : globalThis);
