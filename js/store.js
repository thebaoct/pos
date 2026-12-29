/**
 * store.js - Lớp lưu trữ tập trung (IndexedDB qua localforage + RAM Cache + Event Bus).
 * KHÔNG monkey-patch Storage.prototype; mọi thao tác CRUD đều đi qua 1 cửa duy nhất
 * để tránh lệch dữ liệu giữa bộ nhớ máy, kho lưu trữ archive và Firebase Cloud.
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const CFG = global.AppConfig;
  const Schema = global.AppSchema;

  const STORAGE_KEYS = {
    storeConfig: 'thebao_store_config',
    productCatalog: 'thebao_product_catalog',
    inventory: 'thebao_inventory',
    customers: 'thebao_customers',
    invoiceHistory: 'thebao_invoice_history',
    invoiceHistory_archive: 'thebao_invoice_history_archive',
    debts: 'thebao_debts',
    customerCredits: 'thebao_customer_credit',
    creditLogs: 'thebao_credit_logs',
    firebaseConfig: 'thebao_firebase_config',
    googleSheetConfig: 'thebao_gsheet_config'
  };

  const state = {
    storeConfig: null,
    productCatalog: [],
    inventory: {},            // { "TenSP_MenhGia": [{ code, seri, addedAt }] }
    customers: {},            // { "0901234567": { phone, name, note, createdAt } }
    invoiceHistory: [],       // Tối đa 150 đơn gần nhất
    invoiceHistory_archive: [],
    debts: [],                // [{ id, orderId, phone, customerName, date, originalAmount, paidAmount, remainingAmount, payLogs: [], createdAt }]
    customerCredits: {},      // { "0901234567": 50000 }
    creditLogs: [],           // [{ id, phone, delta, balanceAfter, reason, orderId, date, time }]
    firebaseConfig: null,
    googleSheetConfig: null,
    ready: false
  };

  const listeners = {};

  function on(event, handler) {
    if (!listeners[event]) listeners[event] = [];
    listeners[event].push(handler);
  }

  function emit(event, payload) {
    const list = listeners[event] || [];
    for (const fn of list) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[Store Event Error] ${event}:`, err);
      }
    }
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  let lfInstance = null;

  async function init() {
    if (typeof global.localforage !== 'undefined') {
      lfInstance = global.localforage.createInstance({
        name: 'TheBaoTool_DB',
        storeName: 'app_data_store'
      });
    }

    const defaults = {
      storeConfig: deepClone(CFG.DEFAULT_STORE_CONFIG),
      productCatalog: deepClone(CFG.DEFAULT_PRODUCT_CATALOG),
      inventory: {},
      customers: {},
      invoiceHistory: [],
      invoiceHistory_archive: [],
      debts: [],
      customerCredits: {},
      creditLogs: [],
      firebaseConfig: deepClone(CFG.DEFAULT_FIREBASE_CONFIG),
      googleSheetConfig: deepClone(CFG.DEFAULT_GSHEET_CONFIG || { enabled: false, webAppUrl: "", secretToken: "", sheetName: "HoaDon" })
    };

    for (const [prop, storageKey] of Object.entries(STORAGE_KEYS)) {
      let val = null;
      try {
        if (lfInstance) {
          val = await lfInstance.getItem(storageKey);
        }
        if (val === null || val === undefined) {
          // Thử di chuyển từ localStorage cũ nếu có
          const rawLS = typeof global.localStorage !== 'undefined' ? global.localStorage.getItem(storageKey) : null;
          if (rawLS) {
            val = JSON.parse(rawLS);
            if (lfInstance) await lfInstance.setItem(storageKey, val);
          }
        }
      } catch (e) {
        console.warn(`Không đọc được key ${storageKey}:`, e);
      }
      state[prop] = (val !== null && val !== undefined) ? val : defaults[prop];
    }

    // Chuẩn hóa dữ liệu cũ đã lưu trong IndexedDB (tương thích tool cũ)
    if (Schema) {
      state.storeConfig = Schema.normalizeStoreConfig(state.storeConfig, CFG.DEFAULT_STORE_CONFIG);
      state.productCatalog = Schema.normalizeCatalog(state.productCatalog);
      state.inventory = Schema.normalizeInventoryObj(state.inventory);
      state.customerCredits = Schema.normalizeCreditsObj(state.customerCredits);
      state.debts = (Array.isArray(state.debts) ? state.debts : [])
        .map(d => Schema.normalizeDebt(d, state.customers)).filter(Boolean);
      state.invoiceHistory = (Array.isArray(state.invoiceHistory) ? state.invoiceHistory : [])
        .map(o => Schema.normalizeOrder(o, state.customers)).filter(Boolean);
      state.invoiceHistory_archive = (Array.isArray(state.invoiceHistory_archive) ? state.invoiceHistory_archive : [])
        .map(o => Schema.normalizeOrder(o, state.customers)).filter(Boolean);
      syncDebtStatusToHistory(true);
    }

    if (!state.storeConfig.banks || state.storeConfig.banks.length < 3) {
      state.storeConfig.banks = deepClone(CFG.DEFAULT_STORE_CONFIG.banks);
    }

    state.ready = true;
    emit('ready', state);
    return state;
  }

  function persistKey(prop) {
    const key = STORAGE_KEYS[prop];
    if (!key) return Promise.resolve();
    const data = state[prop];
    if (lfInstance) {
      return lfInstance.setItem(key, data).catch(err => {
        console.error(`Lỗi lưu IndexedDB (${key}):`, err);
      });
    }
    try {
      if (typeof global.localStorage !== 'undefined') {
        global.localStorage.setItem(key, JSON.stringify(data));
      }
    } catch (e) {
      console.warn('localStorage fallback full:', e);
    }
    return Promise.resolve();
  }

  // ==================== GETTERS ====================
  function getStoreConfig() { return state.storeConfig; }
  function getCatalog() { return state.productCatalog; }
  function getInventory() { return state.inventory; }
  function getCustomers() { return state.customers; }
  function getActiveHistory() { return state.invoiceHistory; }
  function getArchiveHistory() { return state.invoiceHistory_archive; }
  function getAllHistory() { return [...state.invoiceHistory, ...state.invoiceHistory_archive]; }
  function getDebts() { return state.debts; }
  function getCustomerCredits() { return state.customerCredits; }
  function getCreditLogs() { return state.creditLogs; }
  function getFirebaseConfig() { return state.firebaseConfig; }
  function getGoogleSheetConfig() { return state.googleSheetConfig || deepClone(CFG.DEFAULT_GSHEET_CONFIG); }

  function getCustomerCredit(phone) {
    const p = C.sanitizePhone(phone);
    return C.toNonNegativeNumber(state.customerCredits[p] || 0);
  }

  function getCustomerActiveDebtTotal(phone) {
    const p = C.sanitizePhone(phone);
    if (!p) return 0;
    return state.debts
      .filter(d => d.phone === p && C.toNonNegativeNumber(d.remainingAmount) > 0)
      .reduce((sum, d) => sum + C.toNonNegativeNumber(d.remainingAmount), 0);
  }

  function getCustomerActiveDebts(phone) {
    const p = C.sanitizePhone(phone);
    return state.debts.filter(d => d.phone === p && C.toNonNegativeNumber(d.remainingAmount) > 0);
  }

  function findOrderById(orderId) {
    let found = state.invoiceHistory.find(x => x.id === orderId);
    if (found) return { order: found, inArchive: false };
    found = state.invoiceHistory_archive.find(x => x.id === orderId);
    if (found) return { order: found, inArchive: true };
    return null;
  }

  /**
   * Đảm bảo mã đơn duy nhất ngay đầu confirmOrder() để tránh đứt liên kết giữa Lịch sử, Sổ nợ và Ví.
   */
  function ensureUniqueOrderId(baseId) {
    let id = String(baseId || '').trim() || C.generateOrderId();
    const exists = (checkId) =>
      state.invoiceHistory.some(x => x.id === checkId) ||
      state.invoiceHistory_archive.some(x => x.id === checkId);

    while (exists(id)) {
      const suffix = Math.floor(100 + Math.random() * 900);
      id = `${baseId}_${suffix}`;
    }
    return id;
  }

  // ==================== CONFIG & CATALOG ====================
  function saveStoreConfig(cfg) {
    state.storeConfig = Schema
      ? Schema.normalizeStoreConfig(cfg, state.storeConfig)
      : Object.assign({}, state.storeConfig, cfg);
    persistKey('storeConfig');
    emit('storeConfig:saved', state.storeConfig);
    return state.storeConfig;
  }

  function saveCatalog(catalog) {
    state.productCatalog = Schema ? Schema.normalizeCatalog(catalog) : catalog;
    persistKey('productCatalog');
    emit('catalog:saved', state.productCatalog);
    return state.productCatalog;
  }

  function saveFirebaseConfig(fbCfg) {
    state.firebaseConfig = Object.assign({}, CFG.DEFAULT_FIREBASE_CONFIG, fbCfg);
    persistKey('firebaseConfig');
    emit('firebaseConfig:saved', state.firebaseConfig);
    return state.firebaseConfig;
  }

  function saveGoogleSheetConfig(gsCfg) {
    state.googleSheetConfig = Object.assign({}, CFG.DEFAULT_GSHEET_CONFIG, gsCfg);
    persistKey('googleSheetConfig');
    emit('googleSheetConfig:saved', state.googleSheetConfig);
    return state.googleSheetConfig;
  }

  // ==================== INVENTORY (FIFO) ====================
  function importInventoryBulk(skuKey, entries) {
    if (!state.inventory[skuKey]) state.inventory[skuKey] = [];
    const existingCodes = new Set(state.inventory[skuKey].map(c => String(c.code || '').trim()));
    let added = 0;
    let skipped = 0;
    const now = new Date().toISOString();

    for (const item of entries) {
      const code = String(item.code || '').trim();
      const seri = String(item.seri || '').trim();
      if (!code) continue;
      if (existingCodes.has(code)) {
        skipped++;
        continue;
      }
      existingCodes.add(code);
      state.inventory[skuKey].push({ code, seri, addedAt: now });
      added++;
    }

    persistKey('inventory');
    emit('inventory:updated', { skuKey, list: state.inventory[skuKey] });
    return { added, skipped, total: state.inventory[skuKey].length };
  }

  /**
   * Xuất kho FIFO: rút các mã cũ nhất ở đầu mảng bằng shift().
   */
  function pullStockFIFO(skuKey, neededCount) {
    const list = state.inventory[skuKey];
    if (!Array.isArray(list) || list.length === 0 || neededCount <= 0) return [];
    const pulled = [];
    const take = Math.min(neededCount, list.length);
    for (let i = 0; i < take; i++) {
      const card = list.shift();
      pulled.push({
        code: card.code,
        seri: card.seri || '',
        fromStock: true,
        skuKey
      });
    }
    persistKey('inventory');
    emit('inventory:updated', { skuKey, list: state.inventory[skuKey] });
    return pulled;
  }

  /**
   * Hoàn trả thẻ về đầu kho bằng unshift() — CHỈ hoàn thẻ có cờ fromStock === true.
   */
  function returnStockCards(cards, defaultSkuKey) {
    if (!Array.isArray(cards) || cards.length === 0) return 0;
    const touchedKeys = new Set();
    let returnedCount = 0;

    // Đảo ngược để giữ nguyên thứ tự FIFO khi unshift về đầu
    for (let i = cards.length - 1; i >= 0; i--) {
      const card = cards[i];
      if (!card || !card.fromStock || !card.code) continue;
      const key = card.skuKey || defaultSkuKey;
      if (!key) continue;
      if (!state.inventory[key]) state.inventory[key] = [];
      const exists = state.inventory[key].some(x => x.code === card.code);
      if (!exists) {
        state.inventory[key].unshift({
          code: card.code,
          seri: card.seri || '',
          addedAt: new Date().toISOString()
        });
        touchedKeys.add(key);
        returnedCount++;
      }
    }

    if (returnedCount > 0) {
      persistKey('inventory');
      for (const k of touchedKeys) {
        emit('inventory:updated', { skuKey: k, list: state.inventory[k] });
      }
    }
    return returnedCount;
  }

  function clearInventoryKey(skuKey) {
    delete state.inventory[skuKey];
    persistKey('inventory');
    emit('inventory:updated', { skuKey, list: [] });
  }

  function renameProductInventoryKeys(oldProductName, newProductName) {
    const oldSlug = String(oldProductName || '').trim();
    const newSlug = String(newProductName || '').trim();
    if (!oldSlug || !newSlug || oldSlug === newSlug) return 0;

    const prefix = oldSlug + '_';
    const movedKeys = [];
    for (const key of Object.keys(state.inventory)) {
      if (key.startsWith(prefix)) {
        const suffix = key.slice(prefix.length);
        const newKey = `${newSlug}_${suffix}`;
        const oldCards = Array.isArray(state.inventory[key]) ? state.inventory[key] : [];
        const existingCards = Array.isArray(state.inventory[newKey]) ? state.inventory[newKey] : [];
        const seen = new Set(existingCards.map(c => c.code));
        const merged = [...existingCards];
        for (const c of oldCards) {
          if (c && c.code && !seen.has(c.code)) {
            seen.add(c.code);
            merged.push(c);
          }
        }
        state.inventory[newKey] = merged;
        delete state.inventory[key];
        movedKeys.push({ oldKey: key, newKey, list: merged });
      }
    }

    if (movedKeys.length > 0) {
      persistKey('inventory');
      for (const m of movedKeys) {
        emit('inventory:updated', { skuKey: m.oldKey, list: [] });
        emit('inventory:updated', { skuKey: m.newKey, list: m.list });
      }
    }
    return movedKeys.length;
  }

  async function resetLocalDataForAccountSwitch() {
    // Xóa toàn bộ dữ liệu cửa hàng cũ trên máy, GIỮ NGUYÊN firebaseConfig
    state.storeConfig = deepClone(CFG.DEFAULT_STORE_CONFIG);
    state.productCatalog = deepClone(CFG.DEFAULT_PRODUCT_CATALOG);
    state.inventory = {};
    state.customers = {};
    state.invoiceHistory = [];
    state.invoiceHistory_archive = [];
    state.debts = [];
    state.customerCredits = {};
    state.creditLogs = [];

    const keysToReset = [
      'storeConfig',
      'productCatalog',
      'inventory',
      'customers',
      'invoiceHistory',
      'invoiceHistory_archive',
      'debts',
      'customerCredits',
      'creditLogs'
    ];

    const tasks = [];
    for (const prop of keysToReset) {
      const storageKey = STORAGE_KEYS[prop];
      if (lfInstance) {
        tasks.push(lfInstance.removeItem(storageKey).catch(err => {
          console.warn(`Không xóa được IndexedDB key ${storageKey}:`, err);
        }));
      }
      try {
        if (typeof global.localStorage !== 'undefined') {
          global.localStorage.removeItem(storageKey);
        }
      } catch (e) {
        console.warn(`Không xóa được localStorage key ${storageKey}:`, e);
      }
    }
    await Promise.all(tasks);
    return state;
  }

  // ==================== CUSTOMERS ====================
  function upsertCustomer(phone, name, extra) {
    const p = C.sanitizePhone(phone) || C.generateGuestPhone();
    const existing = state.customers[p] || { phone: p, name: '', note: '', createdAt: new Date().toISOString() };
    const updated = Object.assign({}, existing, extra || {}, {
      phone: p,
      name: (name !== undefined && String(name).trim() !== '') ? String(name).trim() : (existing.name || 'Khách lẻ')
    });
    state.customers[p] = updated;
    persistKey('customers');
    emit('customer:saved', updated);
    return updated;
  }

  function syncCustomersFromAllHistory() {
    const all = getAllHistory();
    let added = 0;
    const newCustomers = [];
    for (const inv of all) {
      const p = C.sanitizePhone(inv.phone);
      if (C.isValidTenDigitPhone(p) && !state.customers[p]) {
        const c = {
          phone: p,
          name: inv.customerName || 'Khách hàng',
          note: '',
          createdAt: inv.createdAt || new Date().toISOString()
        };
        state.customers[p] = c;
        newCustomers.push(c);
        added++;
      }
    }
    if (added > 0) {
      persistKey('customers');
      emit('customers:bulkSaved', newCustomers);
    }
    return added;
  }

  /**
   * Đổi SĐT khách hàng trong CRM -> di chuyển toàn bộ lịch sử, archive, sổ nợ, ví và log ví.
   */
  function updateCustomerDetails(oldPhone, newPhoneRaw, newName, newNote) {
    const oldP = C.sanitizePhone(oldPhone);
    const newP = C.sanitizePhone(newPhoneRaw) || oldP;
    if (!oldP) throw new Error('Thiếu SĐT gốc');
    if (newP !== oldP && state.customers[newP]) {
      throw new Error(`Số điện thoại ${newP} đã tồn tại trong danh bạ.`);
    }

    const oldRec = state.customers[oldP] || { phone: oldP, createdAt: new Date().toISOString() };
    const updatedRec = {
      ...oldRec,
      phone: newP,
      name: String(newName || oldRec.name || 'Khách hàng').trim(),
      note: newNote !== undefined ? String(newNote) : (oldRec.note || '')
    };

    if (newP !== oldP) {
      delete state.customers[oldP];
      state.customers[newP] = updatedRec;

      // Di chuyển lịch sử (cả active và archive)
      for (const inv of state.invoiceHistory) {
        if (inv.phone === oldP) {
          inv.phone = newP;
          inv.customerName = updatedRec.name;
        }
      }
      for (const inv of state.invoiceHistory_archive) {
        if (inv.phone === oldP) {
          inv.phone = newP;
          inv.customerName = updatedRec.name;
        }
      }
      // Di chuyển sổ nợ
      for (const d of state.debts) {
        if (d.phone === oldP) {
          d.phone = newP;
          d.customerName = updatedRec.name;
        }
      }
      // Di chuyển ví tiền thừa
      const oldCredit = C.toNonNegativeNumber(state.customerCredits[oldP] || 0);
      if (oldCredit > 0) {
        state.customerCredits[newP] = C.toNonNegativeNumber(state.customerCredits[newP] || 0) + oldCredit;
        delete state.customerCredits[oldP];
      }
      for (const log of state.creditLogs) {
        if (log.phone === oldP) log.phone = newP;
      }

      persistKey('customers');
      persistKey('invoiceHistory');
      persistKey('invoiceHistory_archive');
      persistKey('debts');
      persistKey('customerCredits');
      persistKey('creditLogs');
      emit('customer:migrated', { oldPhone: oldP, newPhone: newP, customer: updatedRec });
    } else {
      state.customers[oldP] = updatedRec;
      persistKey('customers');
      emit('customer:saved', updatedRec);
    }

    return updatedRec;
  }

  function deleteCustomerCascade(phone) {
    const p = C.sanitizePhone(phone);
    if (!p) return null;
    const deletedOrderIds = [];
    const deletedOrderMeta = [];
    const deletedDebtIds = [];

    delete state.customers[p];
    delete state.customerCredits[p];

    state.invoiceHistory = state.invoiceHistory.filter(inv => {
      if (inv.phone === p) {
        deletedOrderIds.push(inv.id);
        deletedOrderMeta.push({ id: inv.id, date: inv.date });
        return false;
      }
      return true;
    });
    state.invoiceHistory_archive = state.invoiceHistory_archive.filter(inv => {
      if (inv.phone === p) {
        deletedOrderIds.push(inv.id);
        deletedOrderMeta.push({ id: inv.id, date: inv.date });
        return false;
      }
      return true;
    });
    state.debts = state.debts.filter(d => {
      if (d.phone === p) {
        deletedDebtIds.push(d.id);
        return false;
      }
      return true;
    });
    state.creditLogs = state.creditLogs.filter(l => l.phone !== p);

    persistKey('customers');
    persistKey('customerCredits');
    persistKey('invoiceHistory');
    persistKey('invoiceHistory_archive');
    persistKey('debts');
    persistKey('creditLogs');

    const summary = { phone: p, deletedOrderMeta, deletedDebtIds };
    emit('customer:deleted', summary);
    return summary;
  }

  // ==================== CREDIT / WALLET ====================
  function setCustomerCredit(phone, newAmount, reason, orderId) {
    const p = C.sanitizePhone(phone);
    if (!p) return 0;
    const before = C.toNonNegativeNumber(state.customerCredits[p] || 0);
    const after = C.toNonNegativeNumber(newAmount);
    const delta = after - before;

    if (after === 0) {
      delete state.customerCredits[p];
    } else {
      state.customerCredits[p] = after;
    }

    const log = {
      id: 'CL_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      phone: p,
      delta,
      balanceBefore: before,
      balanceAfter: after,
      reason: reason || 'Cập nhật ví',
      orderId: orderId || '',
      date: C.getTodayISO(),
      time: C.getNowTimeStr()
    };
    state.creditLogs.unshift(log);

    persistKey('customerCredits');
    persistKey('creditLogs');
    emit('credit:updated', { phone: p, balance: after, delta, log });
    return after;
  }

  function adjustCustomerCredit(phone, delta, reason, orderId) {
    const current = getCustomerCredit(phone);
    const next = Math.max(0, current + Math.round(Number(delta) || 0));
    return setCustomerCredit(phone, next, reason, orderId);
  }

  // ==================== ORDERS & DEBTS ====================
  function enforceArchiveLimit() {
    const limit = CFG.ACTIVE_HISTORY_LIMIT || 150;
    if (state.invoiceHistory.length > limit) {
      const overflow = state.invoiceHistory.splice(limit);
      state.invoiceHistory_archive = [...overflow, ...state.invoiceHistory_archive];
      persistKey('invoiceHistory_archive');
    }
  }

  function updateOrderPaidStatusEverywhere(orderId, isPaid) {
    let changedOrder = null;
    for (const inv of state.invoiceHistory) {
      if (inv.id === orderId) {
        inv.isPaid = isPaid;
        changedOrder = inv;
        break;
      }
    }
    if (!changedOrder) {
      for (const inv of state.invoiceHistory_archive) {
        if (inv.id === orderId) {
          inv.isPaid = isPaid;
          changedOrder = inv;
          persistKey('invoiceHistory_archive');
          break;
        }
      }
    } else {
      persistKey('invoiceHistory');
    }
    if (changedOrder) {
      emit('order:saved', changedOrder);
    }
    return changedOrder;
  }

  function saveNewOrder(order) {
    state.invoiceHistory.unshift(order);
    enforceArchiveLimit();
    persistKey('invoiceHistory');
    emit('order:saved', order);
    return order;
  }

  function addDebtRecord(debt) {
    state.debts.unshift(debt);
    persistKey('debts');
    emit('debt:saved', debt);
    return debt;
  }

  /**
   * Trả nợ 1 khoản nợ cụ thể. Trả về { debt, excess }.
   */
  function paySingleDebt(debtId, payAmount, method, note, saveExcessToWallet) {
    const debt = state.debts.find(d => d.id === debtId);
    if (!debt) return null;
    const pay = C.toNonNegativeNumber(payAmount);
    if (pay <= 0) return null;

    const owed = C.toNonNegativeNumber(debt.remainingAmount);
    const applied = Math.min(owed, pay);
    const excess = Math.max(0, pay - owed);

    debt.paidAmount = C.toNonNegativeNumber(debt.paidAmount) + applied;
    debt.remainingAmount = Math.max(0, owed - applied);
    if (!Array.isArray(debt.payLogs)) debt.payLogs = [];
    debt.payLogs.push({
      date: C.getTodayISO(),
      time: C.getNowTimeStr(),
      amount: applied,
      rawPaid: pay,
      method: method || 'CASH',
      note: note || 'Trả nợ'
    });

    persistKey('debts');
    emit('debt:saved', debt);

    if (debt.remainingAmount <= 0 && debt.orderId) {
      updateOrderPaidStatusEverywhere(debt.orderId, true);
    }

    if (excess > 0 && saveExcessToWallet && debt.phone) {
      adjustCustomerCredit(debt.phone, excess, `Tiền thừa trả nợ đơn ${debt.orderId || debt.id}`, debt.orderId);
    }

    return { debt, applied, excess };
  }

  /**
   * Gạch nợ hàng loạt theo thứ tự FIFO (đơn cũ trả trước) cho 1 khách hàng.
   */
  function payCustomerDebtsFIFO(phone, payAmount, method, note, saveExcessToWallet) {
    const p = C.sanitizePhone(phone);
    const active = getCustomerActiveDebts(p);
    const { plan, totalAppliedToDebt, excessAmount } = C.planFIFODebtPayment(active, payAmount);

    for (const step of plan) {
      paySingleDebt(step.debtId, step.applied, method, note || 'Thanh toán nợ FIFO', false);
    }

    if (excessAmount > 0 && saveExcessToWallet && p) {
      adjustCustomerCredit(p, excessAmount, note || 'Tiền thừa sau khi tất toán nợ FIFO', '');
    }

    return { plan, totalAppliedToDebt, excessAmount };
  }

  function deleteDebtRecord(debtId) {
    const idx = state.debts.findIndex(d => d.id === debtId);
    if (idx === -1) return false;
    const [removed] = state.debts.splice(idx, 1);
    persistKey('debts');
    emit('debt:deleted', removed);
    return true;
  }

  /**
   * Cập nhật đơn hàng khi Sửa đơn (đồng bộ cả active/archive và tạo/cập nhật bản ghi nợ tương ứng).
   */
  function saveEditedOrderRecord(updatedOrder) {
    let found = false;
    for (let i = 0; i < state.invoiceHistory.length; i++) {
      if (state.invoiceHistory[i].id === updatedOrder.id) {
        state.invoiceHistory[i] = updatedOrder;
        persistKey('invoiceHistory');
        found = true;
        break;
      }
    }
    if (!found) {
      for (let i = 0; i < state.invoiceHistory_archive.length; i++) {
        if (state.invoiceHistory_archive[i].id === updatedOrder.id) {
          state.invoiceHistory_archive[i] = updatedOrder;
          persistKey('invoiceHistory_archive');
          found = true;
          break;
        }
      }
    }
    if (!found) {
      state.invoiceHistory.unshift(updatedOrder);
      persistKey('invoiceHistory');
    }

    // Đồng bộ bản ghi công nợ tương ứng
    const orderNet = C.toNonNegativeNumber(updatedOrder.orderNetTotal);
    const prepaid = C.toNonNegativeNumber(updatedOrder.prepaid);
    const remain = Math.max(0, orderNet - prepaid);
    const existingDebt = state.debts.find(d => d.orderId === updatedOrder.id);

    if (!updatedOrder.isPaid && (updatedOrder.paymentMethod === 'DEBT' || remain > 0)) {
      if (existingDebt) {
        existingDebt.phone = updatedOrder.phone;
        existingDebt.customerName = updatedOrder.customerName;
        existingDebt.originalAmount = orderNet;
        existingDebt.paidAmount = Math.min(orderNet, prepaid);
        existingDebt.remainingAmount = Math.max(0, orderNet - existingDebt.paidAmount);
        persistKey('debts');
        emit('debt:saved', existingDebt);
      } else {
        addDebtRecord({
          id: 'DEBT_' + updatedOrder.id,
          orderId: updatedOrder.id,
          phone: updatedOrder.phone,
          customerName: updatedOrder.customerName,
          date: updatedOrder.date,
          createdAt: updatedOrder.createdAt || new Date().toISOString(),
          originalAmount: orderNet,
          paidAmount: Math.min(orderNet, prepaid),
          remainingAmount: remain,
          payLogs: []
        });
      }
    } else if (existingDebt && updatedOrder.isPaid) {
      existingDebt.paidAmount = existingDebt.originalAmount;
      existingDebt.remainingAmount = 0;
      persistKey('debts');
      emit('debt:saved', existingDebt);
    }

    emit('order:saved', updatedOrder);
    return updatedOrder;
  }

  /**
   * Xóa 1 đơn hàng (hỗ trợ cả active và archive):
   * - Hoàn kho CHỈ các thẻ có fromStock === true (nếu returnStockFlag === true)
   * - Hoàn lại tiền ví creditUsed cho khách
   * - Xóa công nợ liên quan
   */
  function deleteOrderById(orderId, returnStockFlag) {
    let removed = null;
    let fromArchive = false;

    const idx = state.invoiceHistory.findIndex(x => x.id === orderId);
    if (idx !== -1) {
      [removed] = state.invoiceHistory.splice(idx, 1);
      persistKey('invoiceHistory');
    } else {
      const aIdx = state.invoiceHistory_archive.findIndex(x => x.id === orderId);
      if (aIdx !== -1) {
        [removed] = state.invoiceHistory_archive.splice(aIdx, 1);
        fromArchive = true;
        persistKey('invoiceHistory_archive');
      }
    }

    if (!removed) return null;

    let stockReturned = 0;
    if (returnStockFlag && Array.isArray(removed.items)) {
      for (const item of removed.items) {
        const skuKey = item.skuKey || C.makeInventoryKey(item.productName, item.face);
        stockReturned += returnStockCards(item.cards || [], skuKey);
      }
    }

    // Hoàn lại tiền ví đã dùng nếu có
    const usedCredit = C.toNonNegativeNumber(removed.creditUsed);
    if (usedCredit > 0 && removed.phone) {
      adjustCustomerCredit(removed.phone, usedCredit, `Hoàn ví do xóa đơn ${removed.id}`, removed.id);
    }

    // Xóa công nợ liên quan
    const relatedDebts = state.debts.filter(d => d.orderId === removed.id);
    if (relatedDebts.length > 0) {
      state.debts = state.debts.filter(d => d.orderId !== removed.id);
      persistKey('debts');
      for (const rd of relatedDebts) {
        emit('debt:deleted', rd);
      }
    }

    emit('order:deleted', { id: removed.id, date: removed.date, fromArchive });
    return { removed, stockReturned, refundedCredit: usedCredit };
  }

  /**
   * Đồng bộ trạng thái Đã TT từ Sổ nợ sang Lịch sử (giống syncDebtStatusToHistory() của tool cũ).
   * Nếu đơn đang Chưa TT nhưng có bản ghi nợ tương ứng đã trả hết (remainingAmount <= 0), tự chuyển sang Đã TT.
   */
  function syncDebtStatusToHistory(silent) {
    const debtByOrderId = new Map();
    for (const d of state.debts) {
      if (d && d.orderId) debtByOrderId.set(d.orderId, d);
    }
    let changedActive = false;
    let changedArchive = false;

    for (const o of state.invoiceHistory) {
      if (o && !o.isPaid) {
        const d = debtByOrderId.get(o.id);
        if (d && C.toNonNegativeNumber(d.remainingAmount) <= 0) {
          o.isPaid = true;
          changedActive = true;
        }
      }
    }
    for (const o of state.invoiceHistory_archive) {
      if (o && !o.isPaid) {
        const d = debtByOrderId.get(o.id);
        if (d && C.toNonNegativeNumber(d.remainingAmount) <= 0) {
          o.isPaid = true;
          changedArchive = true;
        }
      }
    }
    if (changedActive && !silent) persistKey('invoiceHistory');
    if (changedArchive && !silent) persistKey('invoiceHistory_archive');
    return changedActive || changedArchive;
  }

  // ==================== BULK MERGE (CLOUD / RESTORE) ====================
  function mergeOrders(incomingOrders) {
    if (!Array.isArray(incomingOrders) || incomingOrders.length === 0) return 0;
    const map = new Map();
    for (const o of getAllHistory()) {
      if (o && o.id) map.set(o.id, o);
    }
    let addedOrUpdated = 0;
    for (const raw of incomingOrders) {
      const o = Schema ? Schema.normalizeOrder(raw, state.customers) : raw;
      if (o && o.id) {
        map.set(o.id, o);
        addedOrUpdated++;
      }
    }
    const merged = Array.from(map.values()).sort((a, b) => {
      const ka = `${a.date || ''} ${a.time || ''}`;
      const kb = `${b.date || ''} ${b.time || ''}`;
      return kb.localeCompare(ka);
    });
    const limit = CFG.ACTIVE_HISTORY_LIMIT || 150;
    state.invoiceHistory = merged.slice(0, limit);
    state.invoiceHistory_archive = merged.slice(limit);
    syncDebtStatusToHistory(true);
    persistKey('invoiceHistory');
    persistKey('invoiceHistory_archive');
    return addedOrUpdated;
  }

  function mergeDebts(incomingDebts) {
    if (!Array.isArray(incomingDebts) || incomingDebts.length === 0) return 0;
    const map = new Map();
    for (const d of state.debts) if (d && d.id) map.set(d.id, d);
    let count = 0;
    for (const raw of incomingDebts) {
      const d = Schema ? Schema.normalizeDebt(raw, state.customers) : raw;
      if (d && d.id) {
        map.set(d.id, d);
        count++;
      }
    }
    state.debts = Array.from(map.values()).sort((a, b) =>
      String(b.date || '').localeCompare(String(a.date || ''))
    );
    syncDebtStatusToHistory(false);
    persistKey('debts');
    return count;
  }

  function mergeCustomers(incomingCustomers) {
    if (!incomingCustomers) return 0;
    const list = Array.isArray(incomingCustomers) ? incomingCustomers : Object.values(incomingCustomers);
    let count = 0;
    for (const c of list) {
      const p = C.sanitizePhone(c && c.phone);
      if (!p) continue;
      state.customers[p] = Object.assign({}, state.customers[p] || {}, c, { phone: p });
      count++;
    }
    persistKey('customers');
    return count;
  }

  function replaceInventory(invObj) {
    state.inventory = Schema ? Schema.normalizeInventoryObj(invObj) : (invObj || {});
    persistKey('inventory');
  }

  function replaceCustomerCredits(creditsObj) {
    state.customerCredits = Schema ? Schema.normalizeCreditsObj(creditsObj) : (creditsObj || {});
    persistKey('customerCredits');
  }

  function replaceCreditLogs(logs) {
    state.creditLogs = Array.isArray(logs) ? logs : [];
    persistKey('creditLogs');
  }

  const AppStore = {
    STORAGE_KEYS,
    state,
    init,
    on,
    emit,
    getStoreConfig,
    getCatalog,
    getInventory,
    getCustomers,
    getActiveHistory,
    getArchiveHistory,
    getAllHistory,
    getDebts,
    getCustomerCredits,
    getCreditLogs,
    getFirebaseConfig,
    getGoogleSheetConfig,
    getCustomerCredit,
    getCustomerActiveDebtTotal,
    getCustomerActiveDebts,
    findOrderById,
    ensureUniqueOrderId,
    saveStoreConfig,
    saveCatalog,
    saveFirebaseConfig,
    saveGoogleSheetConfig,
    importInventoryBulk,
    pullStockFIFO,
    returnStockCards,
    clearInventoryKey,
    renameProductInventoryKeys,
    resetLocalDataForAccountSwitch,
    upsertCustomer,
    syncCustomersFromAllHistory,
    updateCustomerDetails,
    deleteCustomerCascade,
    setCustomerCredit,
    adjustCustomerCredit,
    saveNewOrder,
    addDebtRecord,
    paySingleDebt,
    payCustomerDebtsFIFO,
    deleteDebtRecord,
    saveEditedOrderRecord,
    deleteOrderById,
    syncDebtStatusToHistory,
    mergeOrders,
    mergeDebts,
    mergeCustomers,
    replaceInventory,
    replaceCustomerCredits,
    replaceCreditLogs
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppStore;
  } else {
    global.AppStore = AppStore;
  }
})(typeof window !== 'undefined' ? window : globalThis);
