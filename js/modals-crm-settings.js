/**
 * modals-crm-settings.js - Modal Hồ sơ khách hàng CRM (gạch nợ FIFO trực tiếp,
 * đổi SĐT tự động di chuyển dữ liệu, xóa khách hàng an toàn) & Modal Cài đặt 5 tab
 * (Cửa hàng, Sản phẩm 3 cột, Kho thẻ Auto, Khách hàng, Dữ liệu Backup/Restore JSONL Chunked 5MB & Excel).
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const CFG = global.AppConfig;
  const Store = global.AppStore;
  const Media = global.AppMedia;
  const POS = global.AppPOS;
  const HD = global.AppHistoryDebt;

  let currentCRMPhone = '';
  let selectedCatId = null;
  let selectedProdId = null;
  let draftCatalog = [];
  let pendingProductRenames = [];

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==================== MODAL TIẾN TRÌNH ====================
  function openProgress(msg, pct) {
    if ($('progressText')) $('progressText').textContent = msg || 'Đang xử lý...';
    if ($('progressBarFill')) $('progressBarFill').style.width = `${pct || 0}%`;
    if ($('progressPercent')) $('progressPercent').textContent = `${pct || 0}%`;
    HD.openModal('progressModal');
  }

  function updateProgress(pct, msg) {
    const p = Math.min(100, Math.max(0, Math.round(pct || 0)));
    if ($('progressBarFill')) $('progressBarFill').style.width = `${p}%`;
    if ($('progressPercent')) $('progressPercent').textContent = `${p}%`;
    if (msg && $('progressText')) $('progressText').textContent = msg;
  }

  // ==================== MODAL HỒ SƠ KHÁCH HÀNG CRM ====================
  function openCRM(phone) {
    const p = C.sanitizePhone(phone);
    if (!p) return;
    currentCRMPhone = p;
    const cust = Store.getCustomers()[p] || { phone: p, name: 'Khách hàng', note: '' };

    if ($('crmNameInput')) $('crmNameInput').value = cust.name || '';
    if ($('crmPhoneInput')) $('crmPhoneInput').value = cust.phone || p;
    if ($('crmNoteInput')) $('crmNoteInput').value = cust.note || '';
    if ($('crmPayDebtInput')) $('crmPayDebtInput').value = '';
    if ($('crmQrWrap')) $('crmQrWrap').style.display = 'none';

    renderCRMSummary();
    renderCRMHistory();
    HD.openModal('customerDetailModal');
  }

  function renderCRMSummary() {
    const debtTotal = Store.getCustomerActiveDebtTotal(currentCRMPhone);
    const walletBal = Store.getCustomerCredit(currentCRMPhone);
    const allOrders = Store.getAllHistory().filter(o => o.phone === currentCRMPhone);
    const totalSpent = allOrders.reduce((s, o) => s + C.toNonNegativeNumber(o.revenue !== undefined ? o.revenue : o.total), 0);

    if ($('crmDebtVal')) $('crmDebtVal').textContent = C.formatMoneyVND(debtTotal);
    if ($('crmWalletVal')) $('crmWalletVal').textContent = C.formatMoneyVND(walletBal);
    if ($('crmTotalSpent')) $('crmTotalSpent').textContent = C.formatMoneyVND(totalSpent);
    if ($('crmOrderCount')) $('crmOrderCount').textContent = `${allOrders.length} đơn`;
  }

  function openDebtFromCRM() {
    HD.closeModal('customerDetailModal');
    HD.openDebtModal(currentCRMPhone, 'active');
  }

  function generateCRMDebtQR() {
    const totalDebt = Store.getCustomerActiveDebtTotal(currentCRMPhone);
    if (totalDebt <= 0) {
      alert('Khách hàng này hiện không có khoản nợ nào.');
      return;
    }
    const cfg = Store.getStoreConfig();
    const bank1 = (cfg.banks || [])[0];
    if (!bank1 || !bank1.accNum) {
      alert('Vui lòng cấu hình Tài khoản Ngân hàng 1 trong Cài đặt → Cửa hàng trước.');
      return;
    }
    const wrap = $('crmQrWrap');
    if (wrap) wrap.style.display = 'block';
    if ($('crmQrCaption')) {
      $('crmQrCaption').innerHTML = `Tổng công nợ: <b class="text-red">${C.formatMoneyVND(totalDebt)}</b><br>${esc(bank1.bankId)} — ${esc(bank1.accNum)} (${esc(bank1.accName)})`;
    }
    Media.setVietQRImage($('crmVietQrImg'), bank1, totalDebt, `TRA TONG NO ${currentCRMPhone}`);
  }

  function topUpWalletCRM() {
    const raw = prompt(`Nhập số tiền nạp trước vào ví khách ${currentCRMPhone}:`, '');
    if (raw === null) return;
    const amt = C.toNonNegativeNumber(raw);
    if (amt <= 0) {
      alert('Số tiền nạp phải lớn hơn 0.');
      return;
    }
    Store.adjustCustomerCredit(currentCRMPhone, amt, 'Nạp tiền trước tại CRM', '');
    renderCRMSummary();
    POS.renderCustomerAlerts();
    POS.showToast(`Đã nạp ${C.formatMoneyVND(amt)} vào ví khách.`);
  }

  function clearWalletCRM() {
    const bal = Store.getCustomerCredit(currentCRMPhone);
    if (bal <= 0) return;
    if (!confirm(`Đặt số dư ví (${C.formatMoneyVND(bal)}) của khách ${currentCRMPhone} về 0?`)) return;
    Store.setCustomerCredit(currentCRMPhone, 0, 'Xóa ví tại CRM', '');
    renderCRMSummary();
    POS.renderCustomerAlerts();
  }

  /**
   * Nâng cấp payDebtFromCRM(): Trừ thẳng số tiền khách trả vào các khoản nợ cũ nhất (FIFO)
   * có xem trước chi tiết các đơn sẽ được gạch nợ trước khi xác nhận.
   */
  function payDebtFromCRM() {
    const amt = C.toNonNegativeNumber($('crmPayDebtInput')?.value);
    if (amt <= 0) {
      alert('Vui lòng nhập số tiền khách thanh toán (> 0).');
      return;
    }
    const activeDebts = Store.getCustomerActiveDebts(currentCRMPhone);
    if (activeDebts.length === 0) {
      alert('Khách hàng này không còn khoản nợ nào đang mở.');
      return;
    }

    const preview = C.planFIFODebtPayment(activeDebts, amt);
    const lines = preview.plan.map(s =>
      `• Đơn ${s.orderId} (${s.date}): Trừ ${C.formatMoneyVND(s.applied)} (Còn lại: ${C.formatMoneyVND(s.afterRemain)})`
    );
    if (preview.excessAmount > 0) {
      lines.push(`• Tiền thừa còn dư: ${C.formatMoneyVND(preview.excessAmount)}`);
    }

    if (!confirm(`Xác nhận gạch nợ FIFO số tiền ${C.formatMoneyVND(amt)}:\n\n${lines.join('\n')}`)) {
      return;
    }

    const isTransfer = confirm('Khách thanh toán bằng CHUYỂN KHOẢN?\n(OK = Chuyển khoản | Hủy = Tiền mặt)');
    let saveExcess = false;
    if (preview.excessAmount > 0) {
      saveExcess = confirm(`Còn dư ${C.formatMoneyVND(preview.excessAmount)}. Lưu vào Ví tiền thừa của khách?`);
    }

    Store.payCustomerDebtsFIFO(
      currentCRMPhone,
      amt,
      isTransfer ? 'TRANSFER' : 'CASH',
      'Thanh toán tổng công nợ FIFO tại CRM',
      saveExcess
    );

    if ($('crmPayDebtInput')) $('crmPayDebtInput').value = '';
    renderCRMSummary();
    renderCRMHistory();
    POS.renderCustomerAlerts();
    POS.renderTodayStatsBar();
    POS.showToast(`Đã gạch nợ FIFO ${C.formatMoneyVND(preview.totalAppliedToDebt)} thành công!`);
  }

  function saveCRMDetails() {
    const newName = ($('crmNameInput')?.value || '').trim();
    const newPhone = C.sanitizePhone($('crmPhoneInput')?.value || '');
    const newNote = ($('crmNoteInput')?.value || '').trim();
    if (!newName || !newPhone) {
      alert('Tên khách hàng và SĐT không được để trống.');
      return;
    }
    try {
      const updated = Store.updateCustomerDetails(currentCRMPhone, newPhone, newName, newNote);
      currentCRMPhone = updated.phone;
      renderCRMSummary();
      renderCRMHistory();
      renderCustomerSettingsTable();
      POS.renderCustomerAlerts();
      POS.showToast('💾 Đã lưu thông tin khách hàng!');
    } catch (err) {
      alert('Lỗi cập nhật: ' + err.message);
    }
  }

  function deleteCurrentCustomer() {
    const cust = Store.getCustomers()[currentCRMPhone];
    const expectedName = (cust && cust.name) || currentCRMPhone;
    const typed = prompt(`CẢNH BÁO: Xóa vĩnh viễn khách hàng, toàn bộ lịch sử mua, công nợ và ví tiền thừa!\nNhập chính xác tên "${expectedName}" để xác nhận:`);
    if (typed === null) return;
    if (typed.trim() !== expectedName.trim()) {
      alert('Tên xác nhận không khớp. Đã hủy thao tác xóa.');
      return;
    }
    Store.deleteCustomerCascade(currentCRMPhone);
    HD.closeModal('customerDetailModal');
    renderCustomerSettingsTable();
    POS.renderTodayStatsBar();
    POS.showToast(`Đã xóa khách hàng ${expectedName} và toàn bộ dữ liệu liên quan.`);
  }

  function renderCRMHistory() {
    const start = $('crmFilterStart')?.value || '';
    const end = $('crmFilterEnd')?.value || '';
    const q = ($('crmFilterQuery')?.value || '').trim().toLowerCase();

    const list = Store.getAllHistory()
      .filter(o => o.phone === currentCRMPhone)
      .filter(o => {
        if (start && o.date < start) return false;
        if (end && o.date > end) return false;
        if (q && !String(o.id || '').toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

    const tbody = $('crmHistoryTableBody');
    if (!tbody) return;
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Không có đơn hàng nào</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(o => `
      <tr>
        <td><a href="#" class="order-link" onclick="viewHistoryDetail('${esc(o.id)}');return false;">${esc(o.id)}</a></td>
        <td>${esc(o.date)}</td>
        <td class="num"><b>${C.formatMoneyVND(o.revenue !== undefined ? o.revenue : o.total)}</b></td>
        <td>${o.isPaid ? '<span class="badge-paid">Đã TT</span>' : '<span class="badge-unpaid">Chưa TT</span>'}</td>
      </tr>`).join('');
  }

  function exportCurrentCustomerHistory() {
    if (typeof global.XLSX === 'undefined') {
      alert('Thư viện SheetJS chưa được tải.');
      return;
    }
    const list = Store.getAllHistory().filter(o => o.phone === currentCRMPhone);
    if (list.length === 0) {
      alert('Khách hàng chưa có lịch sử mua hàng.');
      return;
    }
    const rows = list.map(o => ({
      MaDon: o.id,
      Ngay: o.date,
      Gio: o.time || '',
      TongTien: C.toNonNegativeNumber(o.revenue !== undefined ? o.revenue : o.total),
      TrangThai: o.isPaid ? 'Đã TT' : 'Chưa TT',
      GhiChu: o.note || ''
    }));
    const ws = global.XLSX.utils.json_to_sheet(rows);
    const wb = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(wb, ws, 'LichSuMua');
    global.XLSX.writeFile(wb, `LichSu_Khach_${currentCRMPhone}.xlsx`);
  }

  // ==================== MODAL CÀI ĐẶT (5 TAB) ====================
  function openSettings() {
    loadShopTabUI();
    draftCatalog = JSON.parse(JSON.stringify(Store.getCatalog()));
    pendingProductRenames = [];
    selectedCatId = draftCatalog[0]?.id || null;
    selectedProdId = draftCatalog[0]?.products?.[0]?.id || null;
    renderCatalogEditor();
    renderInventorySettingsTab();
    renderCustomerSettingsTable();
    loadFirebaseConfigTabUI();
    loadGoogleSheetConfigTabUI();
    switchSettingTab('shop');
    HD.openModal('settingsModal');
  }

  function switchSettingTab(tabName) {
    ['shop', 'product', 'inventory', 'customer', 'data'].forEach(t => {
      const btn = $('tabSetBtn_' + t);
      const pane = $('tabSetPane_' + t);
      if (btn) btn.classList.toggle('active', t === tabName);
      if (pane) pane.style.display = t === tabName ? 'block' : 'none';
    });
    if (tabName === 'inventory') renderInventorySettingsTab();
    if (tabName === 'customer') renderCustomerSettingsTable();
  }

  // --- Tab 1: Cửa hàng ---
  function loadShopTabUI() {
    const cfg = Store.getStoreConfig();
    if ($('cfgShopName')) $('cfgShopName').value = cfg.shopName || '';
    if ($('cfgSlogan')) $('cfgSlogan').value = cfg.slogan || '';
    if ($('cfgHotline')) $('cfgHotline').value = cfg.hotline || '';
    if ($('cfgPaperSize')) $('cfgPaperSize').value = cfg.paperSize || 'K80';
    if ($('cfgTrackingQrUrl')) $('cfgTrackingQrUrl').value = cfg.trackingQrUrl || CFG.TRACKING_GEM_URL;
    if ($('cfgFooterNote')) $('cfgFooterNote').value = cfg.footerNote || '';

    const bankOpts = CFG.VN_BANKS.map(b => `<option value="${b.code}">${b.code} — ${b.name}</option>`).join('');
    for (let i = 1; i <= 3; i++) {
      const b = (cfg.banks || [])[i - 1] || { bankId: 'MB', accNum: '', accName: '' };
      const sel = $(`cfgBank${i}_id`);
      if (sel) {
        sel.innerHTML = bankOpts;
        sel.value = b.bankId || 'MB';
      }
      if ($(`cfgBank${i}_num`)) $(`cfgBank${i}_num`).value = b.accNum || '';
      if ($(`cfgBank${i}_name`)) $(`cfgBank${i}_name`).value = b.accName || '';
    }
  }

  function saveGlobalSettings() {
    const banks = [1, 2, 3].map(i => {
      const code = $(`cfgBank${i}_id`)?.value || 'MB';
      const meta = CFG.getBankByCode(code);
      return {
        id: i,
        bankId: meta.code,
        bin: meta.bin,
        accNum: ($(`cfgBank${i}_num`)?.value || '').trim(),
        accName: ($(`cfgBank${i}_name`)?.value || '').trim().toUpperCase(),
        label: `NH ${i}`
      };
    });

    Store.saveStoreConfig({
      shopName: ($('cfgShopName')?.value || '').trim() || 'CỬA HÀNG',
      slogan: ($('cfgSlogan')?.value || '').trim(),
      hotline: ($('cfgHotline')?.value || '').trim(),
      paperSize: $('cfgPaperSize')?.value || 'K80',
      trackingQrUrl: ($('cfgTrackingQrUrl')?.value || '').trim() || CFG.TRACKING_GEM_URL,
      footerNote: ($('cfgFooterNote')?.value || '').trim(),
      banks
    });

    POS.renderAll();
    POS.showToast('✅ Đã lưu cấu hình cửa hàng & ngân hàng!');
  }

  // --- Tab 2: Sản phẩm (3 cột Danh mục / Sản phẩm / Mệnh giá) ---
  function renderCatalogEditor() {
    const catListEl = $('catListCol');
    const prodListEl = $('prodListCol');
    const priceListEl = $('priceListCol');
    if (!catListEl || !prodListEl || !priceListEl) return;

    catListEl.innerHTML = draftCatalog.map(c => `
      <div class="cat-item ${c.id === selectedCatId ? 'active' : ''}" onclick="selectCategory('${esc(c.id)}')">
        <span class="cat-item-name">${esc(c.name)}</span>
        <div class="cat-item-actions">
          <button class="btn-icon-edit" title="Đổi tên danh mục" onclick="event.stopPropagation();editCategoryName('${esc(c.id)}')">✏️</button>
          <button class="btn-icon-del" title="Xóa danh mục" onclick="event.stopPropagation();deleteCategory('${esc(c.id)}')">✖</button>
        </div>
      </div>`).join('') || '<div class="empty-cell">Chưa có danh mục</div>';

    const curCat = draftCatalog.find(c => c.id === selectedCatId);
    const prods = curCat ? curCat.products : [];
    prodListEl.innerHTML = prods.map(p => `
      <div class="cat-item ${p.id === selectedProdId ? 'active' : ''}" onclick="selectProduct('${esc(p.id)}')">
        <span class="cat-item-name">${esc(p.name)}</span>
        <div class="cat-item-actions">
          <button class="btn-icon-edit" title="Đổi tên sản phẩm" onclick="event.stopPropagation();editProductName('${esc(p.id)}')">✏️</button>
          <button class="btn-icon-del" title="Xóa sản phẩm" onclick="event.stopPropagation();deleteProduct('${esc(p.id)}')">✖</button>
        </div>
      </div>`).join('') || '<div class="empty-cell">Chọn danh mục</div>';

    const curProd = prods.find(p => p.id === selectedProdId);
    const prices = curProd ? curProd.prices : [];
    priceListEl.innerHTML = prices.map((pr, idx) => `
      <div class="price-edit-row">
        <input type="number" min="0" value="${pr.face}" onchange="updateDraftPrice(${idx},'face',this.value)" title="Mệnh giá">
        <input type="number" min="0" value="${pr.sell}" onchange="updateDraftPrice(${idx},'sell',this.value)" title="Giá bán">
        <input type="number" min="0" value="${pr.cost}" onchange="updateDraftPrice(${idx},'cost',this.value)" title="Giá vốn">
        <input type="number" min="0" value="${pr.surcharge || 0}" onchange="updateDraftPrice(${idx},'surcharge',this.value)" title="Phụ thu SP">
        <button class="btn-icon-del" onclick="deletePrice(${idx})">✖</button>
      </div>`).join('') || '<div class="empty-cell">Chọn sản phẩm</div>';
  }

  function selectCategory(catId) {
    selectedCatId = catId;
    const cat = draftCatalog.find(c => c.id === catId);
    selectedProdId = cat?.products?.[0]?.id || null;
    renderCatalogEditor();
  }

  function selectProduct(prodId) {
    selectedProdId = prodId;
    renderCatalogEditor();
  }

  function addCategory() {
    const name = prompt('Nhập tên danh mục mới:');
    if (!name || !name.trim()) return;
    const id = 'cat_' + Date.now();
    draftCatalog.push({ id, name: name.trim(), products: [] });
    selectedCatId = id;
    selectedProdId = null;
    renderCatalogEditor();
  }

  function editCategoryName(catId) {
    const cat = draftCatalog.find(c => c.id === catId);
    if (!cat) return;
    const nextName = prompt('Nhập tên mới cho danh mục:', cat.name);
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed) {
      alert('Tên danh mục không được để trống.');
      return;
    }
    if (trimmed === cat.name) return;
    cat.name = trimmed;
    renderCatalogEditor();
  }

  function deleteCategory(catId) {
    if (!confirm('Xóa danh mục này cùng toàn bộ sản phẩm bên trong?')) return;
    draftCatalog = draftCatalog.filter(c => c.id !== catId);
    selectedCatId = draftCatalog[0]?.id || null;
    selectedProdId = draftCatalog[0]?.products?.[0]?.id || null;
    renderCatalogEditor();
  }

  function addProduct() {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    if (!cat) {
      alert('Vui lòng chọn hoặc tạo danh mục trước.');
      return;
    }
    const name = prompt('Nhập tên sản phẩm mới:');
    if (!name || !name.trim()) return;
    const id = 'prod_' + Date.now();
    cat.products.push({ id, name: name.trim(), prices: [{ face: 10000, sell: 10000, cost: 9600, surcharge: 0 }] });
    selectedProdId = id;
    renderCatalogEditor();
  }

  function editProductName(prodId) {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    const prod = cat?.products.find(p => p.id === prodId);
    if (!prod) return;
    const nextName = prompt('Nhập tên mới cho sản phẩm:', prod.name);
    if (nextName === null) return;
    const trimmed = nextName.trim();
    if (!trimmed) {
      alert('Tên sản phẩm không được để trống.');
      return;
    }
    if (trimmed === prod.name) return;
    pendingProductRenames.push({ oldName: prod.name, newName: trimmed });
    prod.name = trimmed;
    renderCatalogEditor();
  }

  function deleteProduct(prodId) {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    if (!cat || !confirm('Xóa sản phẩm này?')) return;
    cat.products = cat.products.filter(p => p.id !== prodId);
    selectedProdId = cat.products[0]?.id || null;
    renderCatalogEditor();
  }

  function addPrice() {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    const prod = cat?.products.find(p => p.id === selectedProdId);
    if (!prod) {
      alert('Vui lòng chọn sản phẩm trước.');
      return;
    }
    prod.prices.push({ face: 10000, sell: 10000, cost: 10000, surcharge: 0 });
    renderCatalogEditor();
  }

  function updateDraftPrice(idx, field, val) {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    const prod = cat?.products.find(p => p.id === selectedProdId);
    if (!prod || !prod.prices[idx]) return;
    prod.prices[idx][field] = C.toNonNegativeNumber(val);
  }

  function deletePrice(idx) {
    const cat = draftCatalog.find(c => c.id === selectedCatId);
    const prod = cat?.products.find(p => p.id === selectedProdId);
    if (!prod) return;
    prod.prices.splice(idx, 1);
    renderCatalogEditor();
  }

  function saveCatalogSettings() {
    Store.saveCatalog(JSON.parse(JSON.stringify(draftCatalog)));
    if (pendingProductRenames.length > 0 && Store.renameProductInventoryKeys) {
      for (const r of pendingProductRenames) {
        Store.renameProductInventoryKeys(r.oldName, r.newName);
      }
      pendingProductRenames = [];
      renderInventorySettingsTab();
    }
    POS.populateCatalogDropdowns();
    POS.showToast('✅ Đã lưu danh sách sản phẩm & bảng giá!');
  }

  // --- Tab 3: Kho thẻ (Auto) ---
  function renderInventorySettingsTab() {
    const sel = $('invImportSkuSelect');
    if (sel) {
      const opts = [];
      for (const cat of Store.getCatalog()) {
        for (const prod of cat.products) {
          for (const pr of prod.prices) {
            const key = C.makeInventoryKey(prod.name, pr.face);
            opts.push(`<option value="${esc(key)}">${esc(prod.name)} — MG ${C.formatMoney(pr.face)} (${esc(key)})</option>`);
          }
        }
      }
      sel.innerHTML = opts.join('') || '<option value="TheLe_10000">Thẻ lẻ — 10.000</option>';
    }

    const inv = Store.getInventory();
    const tbody = $('inventoryTableBody');
    if (!tbody) return;
    const entries = Object.entries(inv).filter(([, list]) => Array.isArray(list) && list.length > 0);
    if (entries.length === 0) {
      tbody.innerHTML = '<tr><td colspan="3" class="empty-cell">Kho thẻ đang trống</td></tr>';
      return;
    }

    tbody.innerHTML = entries.map(([key, list]) => `
      <tr>
        <td><b>${esc(key)}</b></td>
        <td class="num"><span class="badge-paid">${list.length} thẻ</span></td>
        <td class="num"><button class="btn-xs btn-danger" onclick="clearStock('${esc(key)}')">Xóa</button></td>
      </tr>`).join('');
  }

  function importToInventory() {
    const customKey = ($('invCustomSkuInput')?.value || '').trim();
    const skuKey = customKey || $('invImportSkuSelect')?.value;
    const raw = $('txtInvBulk')?.value || '';
    if (!skuKey) {
      alert('Vui lòng chọn loại thẻ cần nạp kho.');
      return;
    }
    const entries = C.parseBulkLines(raw);
    if (entries.length === 0) {
      alert('Vui lòng dán danh sách mã thẻ (mỗi dòng 1 thẻ: Mã [Tab/|/Cách] Seri).');
      return;
    }
    const res = Store.importInventoryBulk(skuKey, entries);
    if ($('txtInvBulk')) $('txtInvBulk').value = '';
    renderInventorySettingsTab();
    POS.onProductChange();
    POS.showToast(`Đã nạp ${res.added} thẻ vào ${skuKey} (bỏ qua ${res.skipped} mã trùng). Tổng tồn: ${res.total}.`);
  }

  function clearStock(key) {
    if (!confirm(`Xóa sạch toàn bộ mã thẻ tồn kho của "${key}"?`)) return;
    Store.clearInventoryKey(key);
    renderInventorySettingsTab();
    POS.onProductChange();
  }

  // --- Tab 4: Khách hàng ---
  function renderCustomerSettingsTable() {
    const tbody = $('customersTableBody');
    if (!tbody) return;
    const q = ($('custSearchInput')?.value || '').trim().toLowerCase();
    const list = Object.values(Store.getCustomers())
      .filter(c => !q || String(c.phone).toLowerCase().includes(q) || String(c.name).toLowerCase().includes(q))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Chưa có khách hàng nào</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(c => {
      const debt = Store.getCustomerActiveDebtTotal(c.phone);
      const cred = Store.getCustomerCredit(c.phone);
      return `
        <tr class="clickable-row" onclick="openCRM('${esc(c.phone)}')">
          <td><b>${esc(c.name)}</b></td>
          <td>${esc(c.phone)}</td>
          <td class="num ${debt > 0 ? 'text-red' : ''}">${debt > 0 ? C.formatMoneyVND(debt) : '0đ'}</td>
          <td class="num ${cred > 0 ? 'text-green' : ''}">${cred > 0 ? C.formatMoneyVND(cred) : '0đ'}</td>
        </tr>`;
    }).join('');
  }

  function syncCustomersFromHistory() {
    const added = Store.syncCustomersFromAllHistory();
    renderCustomerSettingsTable();
    POS.showToast(`Đã trích xuất thêm ${added} khách hàng (SĐT 10 số) từ lịch sử!`);
  }

  function addNewCustomer() {
    const name = ($('newCustName')?.value || '').trim();
    let phone = C.sanitizePhone($('newCustPhone')?.value || '');
    if (!name) {
      alert('Vui lòng nhập tên khách hàng.');
      return;
    }
    if (!phone) phone = C.generateGuestPhone();
    if (Store.getCustomers()[phone]) {
      alert(`SĐT ${phone} đã tồn tại trong danh bạ.`);
      return;
    }
    Store.upsertCustomer(phone, name);
    if ($('newCustName')) $('newCustName').value = '';
    if ($('newCustPhone')) $('newCustPhone').value = '';
    renderCustomerSettingsTable();
    POS.showToast(`Đã thêm khách hàng ${name} (${phone}).`);
  }

  // --- Tab 5: Dữ liệu (Backup/Restore JSONL Chunked 5MB, Excel, JSON, Firebase Config) ---
  function loadFirebaseConfigTabUI() {
    const fb = Store.getFirebaseConfig() || {};
    if ($('fbApiKey')) $('fbApiKey').value = fb.apiKey || '';
    if ($('fbAuthDomain')) $('fbAuthDomain').value = fb.authDomain || '';
    if ($('fbProjectId')) $('fbProjectId').value = fb.projectId || '';
    if ($('fbStorageBucket')) $('fbStorageBucket').value = fb.storageBucket || '';
    if ($('fbMessagingSenderId')) $('fbMessagingSenderId').value = fb.messagingSenderId || '';
    if ($('fbAppId')) $('fbAppId').value = fb.appId || '';
  }

  function saveFirebaseConfigUI() {
    Store.saveFirebaseConfig({
      apiKey: ($('fbApiKey')?.value || '').trim(),
      authDomain: ($('fbAuthDomain')?.value || '').trim(),
      projectId: ($('fbProjectId')?.value || '').trim(),
      storageBucket: ($('fbStorageBucket')?.value || '').trim(),
      messagingSenderId: ($('fbMessagingSenderId')?.value || '').trim(),
      appId: ($('fbAppId')?.value || '').trim()
    });
    if (confirm('Đã lưu cấu hình Firebase! Tải lại trang ngay để kết nối Firebase Cloud?')) {
      localStorage.removeItem('thebao_prefer_offline');
      location.reload();
    }
  }

  function loadGoogleSheetConfigTabUI() {
    const gs = (global.AppGSheet && global.AppGSheet.getConfig)
      ? global.AppGSheet.getConfig()
      : (Store.getGoogleSheetConfig() || {});
    if ($('gsEnabled')) $('gsEnabled').checked = Boolean(gs.enabled);
    if ($('gsWebAppUrl')) $('gsWebAppUrl').value = gs.webAppUrl || '';
    if ($('gsSecretToken')) $('gsSecretToken').value = gs.secretToken || '';
    if ($('gsSheetName')) $('gsSheetName').value = gs.sheetName || 'HoaDon';
    const scopeEl = $('gsScopeInfo');
    if (scopeEl && global.AppGSheet && global.AppGSheet.getAccountScope) {
      const sc = global.AppGSheet.getAccountScope();
      const pending = global.AppGSheet.getPendingCount ? global.AppGSheet.getPendingCount() : 0;
      scopeEl.textContent = `🔒 Cấu hình gắn riêng cho phiên: ${sc === 'offline' ? 'Offline cục bộ' : 'UID ' + sc.slice(0, 10) + '...'}` +
        (pending > 0 ? ` — Đang chờ gửi bù: ${pending} mục` : '');
    }
  }

  function readGoogleSheetConfigFromInputs() {
    return {
      enabled: Boolean($('gsEnabled')?.checked),
      webAppUrl: ($('gsWebAppUrl')?.value || '').trim(),
      secretToken: ($('gsSecretToken')?.value || '').trim(),
      sheetName: ($('gsSheetName')?.value || '').trim() || 'HoaDon'
    };
  }

  function saveGoogleSheetConfigUI() {
    const cfg = readGoogleSheetConfigFromInputs();
    if (cfg.enabled && (!cfg.webAppUrl || !cfg.secretToken)) {
      alert('Khi bật đồng bộ Google Sheet, vui lòng nhập đủ Web App URL và Mã bí mật (Secret Token).');
      return;
    }
    if (global.AppGSheet && global.AppGSheet.saveScopedConfig) {
      global.AppGSheet.saveScopedConfig(cfg);
    } else {
      Store.saveGoogleSheetConfig(cfg);
    }
    loadGoogleSheetConfigTabUI();
    const st = $('gsStatusMsg');
    if (st) {
      st.className = 'text-green';
      st.textContent = cfg.enabled
        ? '✅ Đã lưu & BẬT đồng bộ song song (gắn riêng cho tài khoản hiện tại)!'
        : '✅ Đã lưu cấu hình Google Sheet (hiện đang tắt tự động đồng bộ).';
    }
    POS.showToast('💾 Đã lưu cấu hình Google Sheet!');
  }

  async function testGoogleSheetConnectionUI() {
    const st = $('gsStatusMsg');
    const cfg = readGoogleSheetConfigFromInputs();
    if (st) {
      st.className = '';
      st.textContent = '⏳ Đang kiểm tra kết nối Apps Script...';
    }
    try {
      const res = await global.AppGSheet.testGoogleSheetConnection(cfg);
      if (st) {
        st.className = 'text-green';
        const sheetsInfo = Array.isArray(res.yearSheets) && res.yearSheets.length ? res.yearSheets.join(', ') : (res.sheetName || cfg.sheetName);
        const sysInfo = Array.isArray(res.sysSheets) && res.sysSheets.length ? ` | Tab hệ thống: ${res.sysSheets.length}` : '';
        st.textContent = `✅ ${res.message || 'Kết nối thành công!'} (Hóa đơn: ${sheetsInfo} — ${res.totalRows || 0} đơn${sysInfo}).`;
      }
    } catch (err) {
      if (st) {
        st.className = 'text-red';
        st.textContent = `❌ Kết nối thất bại: ${err.message}`;
      }
    }
  }

  // ==================== XUẤT / NHẬP GÓI CẤU HÌNH MÃ HÓA (FB + SHEET) ====================
  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function deriveAesKeyFromPassword(password, saltBytes) {
    const enc = new TextEncoder();
    const baseKey = await global.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return global.crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function exportEncryptedConnectionBundle() {
    if (!global.crypto || !global.crypto.subtle) {
      alert('Trình duyệt hiện tại không hỗ trợ Web Crypto (hãy mở bằng HTTPS hoặc localhost/Chrome mới).');
      return;
    }
    const pass = prompt('Đặt MẬT KHẨU để khóa gói cấu hình kết nối (Firebase + Google Sheet) — tối thiểu 4 ký tự:');
    if (pass === null) return;
    if (pass.length < 4) {
      alert('Mật khẩu quá ngắn (tối thiểu 4 ký tự).');
      return;
    }
    try {
      const fbCfg = Store.getFirebaseConfig() || {};
      const gsCfg = (global.AppGSheet && global.AppGSheet.getConfig)
        ? global.AppGSheet.getConfig()
        : (Store.getGoogleSheetConfig() || {});
      const payload = JSON.stringify({
        v: 1,
        exportedAt: new Date().toISOString(),
        firebaseConfig: fbCfg,
        googleSheetConfig: gsCfg
      });

      const salt = global.crypto.getRandomValues(new Uint8Array(16));
      const iv = global.crypto.getRandomValues(new Uint8Array(12));
      const key = await deriveAesKeyFromPassword(pass, salt);
      const cipherBuf = await global.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(payload)
      );
      const cipherBytes = new Uint8Array(cipherBuf);
      const combined = new Uint8Array(salt.length + iv.length + cipherBytes.length);
      combined.set(salt, 0);
      combined.set(iv, salt.length);
      combined.set(cipherBytes, salt.length + iv.length);

      const tokenStr = 'TBCFG1:' + bytesToBase64(combined);
      try {
        await navigator.clipboard.writeText(tokenStr);
        POS.showToast('🔐 Đã copy chuỗi cấu hình mã hóa vào Clipboard!');
      } catch (e) {}
      prompt('Chuỗi cấu hình kết nối ĐÃ MÃ HÓA (copy để dán sang máy mới):', tokenStr);
    } catch (err) {
      alert('Lỗi mã hóa gói cấu hình: ' + err.message);
    }
  }

  async function importEncryptedConnectionBundle() {
    if (!global.crypto || !global.crypto.subtle) {
      alert('Trình duyệt hiện tại không hỗ trợ Web Crypto để giải mã.');
      return;
    }
    const raw = prompt('Dán chuỗi cấu hình đã mã hóa (bắt đầu bằng TBCFG1:...):');
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed.startsWith('TBCFG1:')) {
      alert('Chuỗi không đúng định dạng TBCFG1:...!');
      return;
    }
    const pass = prompt('Nhập MẬT KHẨU giải mã gói cấu hình:');
    if (!pass) return;

    try {
      const combined = base64ToBytes(trimmed.slice(7));
      if (combined.length < 32) throw new Error('Dữ liệu mã hóa không hợp lệ.');
      const salt = combined.slice(0, 16);
      const iv = combined.slice(16, 28);
      const cipherBytes = combined.slice(28);
      const key = await deriveAesKeyFromPassword(pass, salt);
      const plainBuf = await global.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        cipherBytes
      );
      const data = JSON.parse(new TextDecoder().decode(plainBuf));

      if (data.firebaseConfig && typeof data.firebaseConfig === 'object') {
        Store.saveFirebaseConfig(data.firebaseConfig);
      }
      if (data.googleSheetConfig && typeof data.googleSheetConfig === 'object') {
        if (global.AppGSheet && global.AppGSheet.saveScopedConfig) {
          global.AppGSheet.saveScopedConfig(data.googleSheetConfig);
        } else {
          Store.saveGoogleSheetConfig(data.googleSheetConfig);
        }
      }

      loadFirebaseConfigTabUI();
      loadGoogleSheetConfigTabUI();
      if (confirm('✅ Giải mã & nạp cấu hình (Firebase + Google Sheet) thành công!\nTải lại trang ngay để áp dụng kết nối?')) {
        localStorage.removeItem('thebao_prefer_offline');
        location.reload();
      }
    } catch (err) {
      alert('❌ Giải mã thất bại (sai mật khẩu hoặc chuỗi bị thiếu ký tự).');
    }
  }

  async function backupDataJSONL() {
    const start = $('backupStart')?.value || '';
    const end = $('backupEnd')?.value || '';
    const orders = Store.getAllHistory().filter(o => (!start || o.date >= start) && (!end || o.date <= end));
    const debts = Store.getDebts().filter(d => (!start || d.date >= start) && (!end || d.date <= end));

    const records = [
      { _type: 'storeConfig', data: Store.getStoreConfig() },
      { _type: 'productCatalog', data: Store.getCatalog() },
      ...Object.values(Store.getCustomers()).map(c => ({ _type: 'customer', data: c })),
      ...orders.map(o => ({ _type: 'invoice', data: o })),
      ...debts.map(d => ({ _type: 'debt', data: d }))
    ];

    openProgress(`Đang xuất ${records.length} bản ghi JSONL...`, 0);
    const lines = [];
    for (let i = 0; i < records.length; i += 100) {
      const slice = records.slice(i, i + 100);
      for (const r of slice) lines.push(JSON.stringify(r));
      const pct = Math.round(((i + slice.length) / Math.max(1, records.length)) * 100);
      updateProgress(pct, `Đã xử lý ${Math.min(i + slice.length, records.length)}/${records.length} bản ghi...`);
      await new Promise(r => setTimeout(r, 10));
    }

    Media.downloadBlob(lines.join('\n'), `Backup_Full_${C.getTodayISO()}.jsonl`, 'application/x-ndjson');
    updateProgress(100, `Hoàn tất xuất ${lines.length} dòng JSONL!`);
  }

  /**
   * Đọc file lớn theo thuật toán phân mảnh Chunked FileReader (5MB/lần),
   * ước tính thời gian còn lại theo tốc độ byte/giây, chống trùng bằng Set.
   */
  function restoreDataJSONL(file, pushToCloudAfter) {
    if (!file) return;
    const chunkSize = CFG.CHUNK_READ_BYTES || (5 * 1024 * 1024);
    const totalSize = file.size;
    let offset = 0;
    let leftover = '';
    const startTime = Date.now();

    const seenOrderIds = new Set();
    const seenDebtIds = new Set();
    const incomingOrders = [];
    const incomingDebts = [];
    const incomingCustomers = [];
    let restoredInv = null;
    let restoredCredits = null;

    openProgress(`Đang đọc file ${file.name} (${(totalSize / 1024 / 1024).toFixed(2)} MB)...`, 0);

    function processLine(line) {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        const recType = obj._type || obj.type;
        if (recType === 'meta') {
          try { if (obj.configs) Store.saveStoreConfig(typeof obj.configs === 'string' ? JSON.parse(obj.configs) : obj.configs); } catch (e) {}
          try { if (obj.catalog) Store.saveCatalog(typeof obj.catalog === 'string' ? JSON.parse(obj.catalog) : obj.catalog); } catch (e) {}
          try {
            if (obj.customers) {
              const cArr = typeof obj.customers === 'string' ? JSON.parse(obj.customers) : obj.customers;
              if (Array.isArray(cArr)) incomingCustomers.push(...cArr);
            }
          } catch (e) {}
          try { if (obj.inventory) restoredInv = typeof obj.inventory === 'string' ? JSON.parse(obj.inventory) : obj.inventory; } catch (e) {}
          try { if (obj.credits) restoredCredits = typeof obj.credits === 'string' ? JSON.parse(obj.credits) : obj.credits; } catch (e) {}
        } else if (recType === 'storeConfig' && obj.data) Store.saveStoreConfig(obj.data);
        else if (recType === 'productCatalog' && Array.isArray(obj.data)) Store.saveCatalog(obj.data);
        else if (recType === 'customer' && obj.data) incomingCustomers.push(obj.data);
        else if (recType === 'debt' && obj.data && obj.data.id && !seenDebtIds.has(obj.data.id)) {
          seenDebtIds.add(obj.data.id);
          incomingDebts.push(obj.data);
        } else if ((recType === 'invoice' || recType === 'history') && obj.data && obj.data.id && !seenOrderIds.has(obj.data.id)) {
          seenOrderIds.add(obj.data.id);
          incomingOrders.push(obj.data);
        } else if (obj._type === 'inventorySku' && obj.data && obj.data.skuKey) {
          if (!restoredInv) restoredInv = Object.assign({}, Store.getInventory());
          restoredInv[obj.data.skuKey] = obj.data.cards || [];
        } else if (obj._type === 'credit' && obj.data && obj.data.phone) {
          if (!restoredCredits) restoredCredits = Object.assign({}, Store.getCustomerCredits());
          restoredCredits[obj.data.phone] = obj.data.balance || 0;
        } else if (obj.id && obj.date && !seenOrderIds.has(obj.id)) {
          // Hỗ trợ file JSONL chỉ chứa hóa đơn thuần
          seenOrderIds.add(obj.id);
          incomingOrders.push(obj);
        }
      } catch (e) {
        // Bỏ qua dòng JSON lỗi
      }
    }

    function readNextChunk() {
      const reader = new FileReader();
      const slice = file.slice(offset, offset + chunkSize);
      reader.onload = async (e) => {
        const text = leftover + (e.target.result || '');
        const lines = text.split(/\r?\n/);
        leftover = lines.pop() || '';
        for (const l of lines) processLine(l);

        offset += slice.size;
        const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
        const speed = offset / elapsedSec;
        const etaSec = Math.max(0, Math.round((totalSize - offset) / Math.max(1, speed)));
        const pct = Math.min(99, Math.round((offset / Math.max(1, totalSize)) * 100));
        updateProgress(pct, `Đã đọc ${pct}% — Ước tính còn ~${etaSec}s...`);

        if (offset < totalSize) {
          setTimeout(readNextChunk, 0);
        } else {
          if (leftover) processLine(leftover);
          Store.mergeCustomers(incomingCustomers);
          Store.mergeDebts(incomingDebts);
          Store.mergeOrders(incomingOrders);
          if (restoredInv) Store.replaceInventory(restoredInv);
          if (restoredCredits) Store.replaceCustomerCredits(restoredCredits);

          POS.populateCatalogDropdowns();
          POS.renderAll();
          updateProgress(100, `Khôi phục xong: ${incomingOrders.length} đơn, ${incomingDebts.length} nợ, ${incomingCustomers.length} khách.`);

          if (pushToCloudAfter && global.AppCloud && global.AppCloud.isCloudReady()) {
            await global.AppCloud.migrateOldDataToCloud();
          }
        }
      };
      reader.readAsText(slice, 'UTF-8');
    }

    readNextChunk();
  }

  function triggerRestoreJSONL(mode) {
    const inp = $('fileRestoreJSONL');
    if (!inp) return;
    inp.dataset.pushCloud = mode === 'cloud' ? '1' : '0';
    inp.value = '';
    inp.click();
  }

  function restoreBackupToCloud(inputEl) {
    const file = inputEl?.files?.[0];
    if (file) restoreDataJSONL(file, true);
  }

  function exportShopConfig() {
    Media.downloadBlob(JSON.stringify(Store.getStoreConfig(), null, 2), 'Config_Shop.json', 'application/json');
  }

  function importShopConfig(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = (e) => {
      try {
        const cfg = JSON.parse(e.target.result);
        Store.saveStoreConfig(cfg);
        loadShopTabUI();
        POS.renderAll();
        POS.showToast('Đã nạp Config_Shop.json!');
      } catch (err) {
        alert('File Config_Shop.json không hợp lệ.');
      }
    };
    r.readAsText(file);
  }

  function exportCatalog() {
    Media.downloadBlob(JSON.stringify(Store.getCatalog(), null, 2), 'Products_Catalog.json', 'application/json');
  }

  function importCatalog(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = (e) => {
      try {
        const cat = JSON.parse(e.target.result);
        if (!Array.isArray(cat)) throw new Error('Sai định dạng mảng');
        Store.saveCatalog(cat);
        draftCatalog = JSON.parse(JSON.stringify(cat));
        renderCatalogEditor();
        POS.populateCatalogDropdowns();
        POS.showToast('Đã nạp Products_Catalog.json!');
      } catch (err) {
        alert('File Products_Catalog.json không hợp lệ.');
      }
    };
    r.readAsText(file);
  }

  function exportCustomersExcel() {
    if (typeof global.XLSX === 'undefined') return alert('Thiếu thư viện SheetJS.');
    const rows = Object.values(Store.getCustomers()).map(c => ({
      SDT: c.phone,
      TenKhach: c.name,
      GhiChu: c.note || ''
    }));
    const ws = global.XLSX.utils.json_to_sheet(rows);
    const wb = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(wb, ws, 'KhachHang');
    global.XLSX.writeFile(wb, `DanhBa_KhachHang_${C.getTodayISO()}.xlsx`);
  }

  function importCustomersExcel(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file || typeof global.XLSX === 'undefined') return;
    const r = new FileReader();
    r.onload = (e) => {
      try {
        const wb = global.XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = global.XLSX.utils.sheet_to_json(ws);
        const list = rows.map(row => ({
          phone: C.sanitizePhone(row.SDT || row.Phone || row.phone || ''),
          name: String(row.TenKhach || row.Name || row.name || 'Khách hàng').trim(),
          note: String(row.GhiChu || row.Note || '').trim()
        })).filter(c => c.phone);
        const added = Store.mergeCustomers(list);
        renderCustomerSettingsTable();
        POS.showToast(`Đã nhập ${added} khách hàng từ Excel! Tự đẩy Cloud sau 3 giây...`);
        setTimeout(() => {
          if (global.AppCloud && global.AppCloud.isCloudReady()) {
            global.AppCloud.syncAllCustomersToCloud();
          }
        }, 3000);
      } catch (err) {
        alert('Lỗi đọc file Excel khách hàng: ' + err.message);
      }
    };
    r.readAsArrayBuffer(file);
  }

  function triggerImportExcel() {
    const inp = $('fileImportHistoryExcel');
    if (inp) { inp.value = ''; inp.click(); }
  }

  function importFromExcel(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file || typeof global.XLSX === 'undefined') return;
    const r = new FileReader();
    r.onload = (e) => {
      try {
        const wb = global.XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = global.XLSX.utils.sheet_to_json(ws);
        const orders = rows.map(row => {
          let items = [];
          try {
            if (row.__CartData_JSON__) items = JSON.parse(row.__CartData_JSON__);
          } catch (ex) {}
          const rev = C.toNonNegativeNumber(row.DoanhThu || row.ThucThuDon || 0);
          const cred = C.toNonNegativeNumber(row.DungVi || 0);
          return {
            id: String(row.MaDon || C.generateOrderId()),
            date: String(row.Ngay || C.getTodayISO()),
            time: String(row.Gio || '00:00:00'),
            phone: C.sanitizePhone(row.SDT || ''),
            customerName: String(row.KhachHang || 'Khách lẻ'),
            subTotal: rev,
            surcharge: C.toNonNegativeNumber(row.PhuThu || 0),
            discount: C.toNonNegativeNumber(row.GiamGia || 0),
            revenue: rev,
            creditUsed: cred,
            orderNetTotal: C.toNonNegativeNumber(row.ThucThuDon !== undefined ? row.ThucThuDon : Math.max(0, rev - cred)),
            total: C.toNonNegativeNumber(row.ThucThuDon !== undefined ? row.ThucThuDon : Math.max(0, rev - cred)),
            prepaid: C.toNonNegativeNumber(row.TraTruoc || 0),
            paymentMethod: String(row.PhuongThuc || 'CASH'),
            isPaid: String(row.DaThanhToan).toUpperCase() === 'TRUE',
            netProfit: Number(row.LaiRong || 0),
            note: String(row.GhiChu || ''),
            items
          };
        });
        const count = Store.mergeOrders(orders);
        POS.renderTodayStatsBar();
        POS.showToast(`Đã khôi phục ${count} đơn hàng từ Excel!`);
      } catch (err) {
        alert('Lỗi khôi phục Excel: ' + err.message);
      }
    };
    r.readAsArrayBuffer(file);
  }

  function exportHistoryJSONL() {
    const all = Store.getAllHistory();
    const lines = all.map(o => JSON.stringify({ _type: 'invoice', data: o }));
    Media.downloadBlob(lines.join('\n'), `LichSu_DonHang_${C.getTodayISO()}.jsonl`, 'application/x-ndjson');
  }

  function triggerImportHistoryJSONL() {
    triggerRestoreJSONL('merge');
  }

  global.AppCRMSettings = {
    openProgress,
    updateProgress,
    openCRM,
    openDebtFromCRM,
    generateCRMDebtQR,
    topUpWalletCRM,
    clearWalletCRM,
    payDebtFromCRM,
    saveCRMDetails,
    deleteCurrentCustomer,
    renderCRMHistory,
    exportCurrentCustomerHistory,
    openSettings,
    switchSettingTab,
    saveGlobalSettings,
    selectCategory,
    selectProduct,
    addCategory,
    editCategoryName,
    deleteCategory,
    addProduct,
    editProductName,
    deleteProduct,
    addPrice,
    updateDraftPrice,
    deletePrice,
    saveCatalogSettings,
    renderInventorySettingsTab,
    importToInventory,
    clearStock,
    renderCustomerSettingsTable,
    syncCustomersFromHistory,
    addNewCustomer,
    saveFirebaseConfigUI,
    saveGoogleSheetConfigUI,
    testGoogleSheetConnectionUI,
    exportEncryptedConnectionBundle,
    importEncryptedConnectionBundle,
    backupDataJSONL,
    restoreDataJSONL,
    triggerRestoreJSONL,
    restoreBackupToCloud,
    exportShopConfig,
    importShopConfig,
    exportCatalog,
    importCatalog,
    exportCustomersExcel,
    importCustomersExcel,
    triggerImportExcel,
    importFromExcel,
    exportHistoryJSONL,
    triggerImportHistoryJSONL
  };
})(typeof window !== 'undefined' ? window : globalThis);
