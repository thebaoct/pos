/**
 * schema-adapter.js - Lớp chuẩn hóa dữ liệu 2 chiều (Backward-Compatible Adapter)
 * giúp tool mới đọc 100% dữ liệu từ Firestore / JSONL của tool cũ (THEBÁO TOOL)
 * mà không bị mất tên khách, phương thức thanh toán, trạng thái Đã TT, giỏ hàng,
 * cấu hình shop, danh mục sản phẩm, kho thẻ hay ví tiền thừa.
 */
(function (global) {
  'use strict';

  const C = global.AppCalc;
  const CFG = global.AppConfig;

  function toNum(v, fallback = 0) {
    if (v === null || v === undefined || v === '') return fallback;
    if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
    const cleaned = String(v).replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  }

  function toBool(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') return v.trim().toLowerCase() === 'true' || v.trim() === '1';
    return Boolean(v);
  }

  /**
   * Chuẩn hóa 1 item sản phẩm trong giỏ hàng (hỗ trợ cả schema cũ `cart` và mới `items`).
   */
  function normalizeCartItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const productName = String(raw.productName || raw.cardType || 'Sản phẩm').trim();
    const face = C.toNonNegativeNumber(raw.face !== undefined ? raw.face : raw.faceValue);
    const qty = Math.max(1, C.toNonNegativeNumber(raw.qty || 1));
    const sellingPrice = C.toNonNegativeNumber(
      raw.sellingPrice !== undefined ? raw.sellingPrice : (raw.price !== undefined ? raw.price : face)
    );
    const costPrice = C.toNonNegativeNumber(
      raw.costPrice !== undefined ? raw.costPrice : (raw.cost !== undefined ? raw.cost : face)
    );
    const total = C.toNonNegativeNumber(raw.total !== undefined ? raw.total : sellingPrice * qty);
    const skuKey = raw.skuKey || C.makeInventoryKey(productName, face);

    const rawCards = Array.isArray(raw.cards) ? raw.cards : (Array.isArray(raw.cardList) ? raw.cardList : []);
    const cards = rawCards.map(c => ({
      code: String(c?.code || '').trim(),
      seri: String(c?.seri !== undefined ? c.seri : (c?.serial || '')).trim(),
      fromStock: Boolean(c?.fromStock),
      skuKey: c?.skuKey || skuKey
    }));

    return {
      productName,
      face,
      sellingPrice,
      costPrice,
      qty,
      total,
      skuKey,
      note: String(raw.note || '').trim(),
      cards
    };
  }

  /**
   * Chuẩn hóa 1 hóa đơn từ Firestore cũ / JSONL cũ sang schema chuẩn của tool mới.
   * Ánh xạ:
   * - name -> customerName
   * - payment -> paymentMethod
   * - cart -> items (cardType/faceValue/price/cardList/serial -> productName/face/sellingPrice/cards/seri)
   * - publicNote / internalNote -> note
   */
  function normalizeOrder(raw, customersMap) {
    if (!raw || typeof raw !== 'object' || !raw.id) return null;

    const phone = C.sanitizePhone(raw.phone || '');
    const lookupCus = customersMap && phone ? customersMap[phone] : null;
    const rawName = String(raw.customerName || raw.name || (lookupCus && lookupCus.name) || '').trim();
    const customerName = rawName || 'Khách lẻ';

    const rawItems = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.cart) ? raw.cart : []);
    const items = rawItems.map(normalizeCartItem).filter(Boolean);

    const subTotal = raw.subTotal !== undefined
      ? C.toNonNegativeNumber(raw.subTotal)
      : items.reduce((s, it) => s + C.toNonNegativeNumber(it.total), 0);
    const surcharge = C.toNonNegativeNumber(raw.surcharge);
    const discount = C.toNonNegativeNumber(raw.discount);
    const creditUsed = C.toNonNegativeNumber(raw.creditUsed);

    // Doanh thu thực trước khi trừ ví
    const revenue = raw.revenue !== undefined
      ? C.toNonNegativeNumber(raw.revenue)
      : (subTotal > 0 ? Math.max(0, subTotal + surcharge - discount) : Math.max(0, C.toNonNegativeNumber(raw.total) + creditUsed));

    const orderNetTotal = raw.orderNetTotal !== undefined
      ? C.toNonNegativeNumber(raw.orderNetTotal)
      : (raw.total !== undefined ? C.toNonNegativeNumber(raw.total) : Math.max(0, revenue - creditUsed));

    const prepaid = C.toNonNegativeNumber(raw.prepaid);
    const paymentMethod = String(raw.paymentMethod || raw.payment || 'CASH').trim().toUpperCase();
    const validPayment = ['CASH', 'TRANSFER', 'DEBT'].includes(paymentMethod) ? paymentMethod : 'CASH';

    const publicNote = String(raw.publicNote || '').trim();
    const internalNote = String(raw.note !== undefined ? raw.note : (raw.internalNote || '')).trim();

    let netProfit = raw.netProfit;
    if (netProfit === undefined) {
      const itemProfit = items.reduce((s, it) => s + (it.sellingPrice - it.costPrice) * it.qty, 0);
      netProfit = itemProfit + surcharge - discount;
    }

    return {
      id: String(raw.id).trim(),
      date: String(raw.date || C.getTodayISO()).trim(),
      time: String(raw.time || '00:00:00').trim(),
      createdAt: raw.createdAt || raw.last_updated || new Date().toISOString(),
      phone,
      customerName,
      note: internalNote,
      publicNote,
      internalNote,
      items,
      subTotal: subTotal || revenue,
      surcharge,
      discount,
      revenue,
      creditUsed,
      orderNetTotal,
      total: orderNetTotal,
      prepaid,
      paymentMethod: validPayment,
      selectedBank: Number(raw.selectedBank) || 1,
      isPaid: toBool(raw.isPaid),
      netProfit: Number(netProfit) || 0
    };
  }

  /**
   * Chuẩn hóa 1 bản ghi công nợ (hỗ trợ d.name -> d.customerName).
   */
  function normalizeDebt(raw, customersMap) {
    if (!raw || typeof raw !== 'object' || !raw.id) return null;
    const phone = C.sanitizePhone(raw.phone || '');
    const lookupCus = customersMap && phone ? customersMap[phone] : null;
    const customerName = String(raw.customerName || raw.name || (lookupCus && lookupCus.name) || 'Khách hàng').trim();
    const originalAmount = C.toNonNegativeNumber(raw.originalAmount);
    const paidAmount = C.toNonNegativeNumber(raw.paidAmount);
    const remainingAmount = raw.remainingAmount !== undefined
      ? C.toNonNegativeNumber(raw.remainingAmount)
      : Math.max(0, originalAmount - paidAmount);

    const payLogs = Array.isArray(raw.payLogs) ? raw.payLogs.map(l => ({
      date: l.date || C.getTodayISO(),
      time: l.time || '',
      amount: C.toNonNegativeNumber(l.amount),
      rawPaid: C.toNonNegativeNumber(l.rawPaid || l.amount),
      method: l.method || 'CASH',
      note: l.note || 'Trả nợ'
    })) : [];

    return {
      id: String(raw.id),
      orderId: String(raw.orderId || ''),
      phone,
      customerName,
      date: String(raw.date || C.getTodayISO()),
      createdAt: raw.createdAt || raw.last_updated || new Date().toISOString(),
      originalAmount,
      paidAmount,
      remainingAmount,
      payLogs
    };
  }

  /**
   * Chuẩn hóa cấu hình cửa hàng (hỗ trợ cả dạng cũ brandName/bankId/bankId2/bankId3 lẫn dạng mới banks[]).
   */
  function normalizeStoreConfig(raw, currentCfg) {
    const base = Object.assign({}, CFG.DEFAULT_STORE_CONFIG, currentCfg || {});
    if (!raw || typeof raw !== 'object') return base;

    let banks = Array.isArray(raw.banks) && raw.banks.length >= 3
      ? raw.banks.map((b, i) => {
          const meta = CFG.getBankByCode(b.bankId || 'MB');
          return {
            id: i + 1,
            bankId: meta.code,
            bin: b.bin || meta.bin,
            accNum: String(b.accNum || '').trim(),
            accName: String(b.accName || '').trim(),
            label: b.label || `NH ${i + 1}`
          };
        })
      : [
          {
            id: 1,
            bankId: CFG.getBankByCode(raw.bankId || base.banks[0].bankId).code,
            bin: CFG.getBankByCode(raw.bankId || base.banks[0].bankId).bin,
            accNum: String(raw.accNum !== undefined ? raw.accNum : base.banks[0].accNum).trim(),
            accName: String(raw.accName !== undefined ? raw.accName : base.banks[0].accName).trim(),
            label: 'NH 1'
          },
          {
            id: 2,
            bankId: CFG.getBankByCode(raw.bankId2 || base.banks[1].bankId).code,
            bin: CFG.getBankByCode(raw.bankId2 || base.banks[1].bankId).bin,
            accNum: String(raw.accNum2 !== undefined ? raw.accNum2 : base.banks[1].accNum).trim(),
            accName: String(raw.accName2 !== undefined ? raw.accName2 : base.banks[1].accName).trim(),
            label: 'NH 2'
          },
          {
            id: 3,
            bankId: CFG.getBankByCode(raw.bankId3 || base.banks[2].bankId).code,
            bin: CFG.getBankByCode(raw.bankId3 || base.banks[2].bankId).bin,
            accNum: String(raw.accNum3 !== undefined ? raw.accNum3 : base.banks[2].accNum).trim(),
            accName: String(raw.accName3 !== undefined ? raw.accName3 : base.banks[2].accName).trim(),
            label: 'NH 3'
          }
        ];

    return {
      shopName: String(raw.shopName || raw.brandName || base.shopName).trim(),
      slogan: String(raw.slogan !== undefined ? raw.slogan : base.slogan).trim(),
      hotline: String(raw.hotline !== undefined ? raw.hotline : base.hotline).trim(),
      address: String(raw.address !== undefined ? raw.address : (base.address || '')).trim(),
      paperSize: raw.paperSize || base.paperSize || 'K80',
      trackingQrUrl: raw.trackingQrUrl || base.trackingQrUrl || CFG.TRACKING_GEM_URL,
      footerNote: String(raw.footerNote !== undefined ? raw.footerNote : (base.footerNote || '')).trim(),
      banks
    };
  }

  /**
   * Chuẩn hóa danh mục sản phẩm (hỗ trợ cả `{ list: [...] }` của Cloud cũ lẫn `{ items: [...] }` của bản mới).
   */
  function normalizeCatalog(raw) {
    let arr = raw;
    if (raw && !Array.isArray(raw)) {
      arr = raw.items || raw.list || [];
    }
    if (!Array.isArray(arr)) return [];

    return arr.map((cat, ci) => ({
      id: String(cat.id || `cat_${ci}_${Date.now()}`),
      name: String(cat.name || 'Danh mục').trim(),
      products: (Array.isArray(cat.products) ? cat.products : []).map((p, pi) => ({
        id: String(p.id || `prod_${ci}_${pi}`),
        name: String(p.name || 'Sản phẩm').trim(),
        prices: (Array.isArray(p.prices) ? p.prices : []).map(pr => ({
          face: toNum(pr.face, 0),
          sell: toNum(pr.sell, 0),
          cost: pr.cost !== undefined ? toNum(pr.cost, 0) : toNum(pr.face, 0),
          surcharge: toNum(pr.surcharge, 0)
        }))
      }))
    }));
  }

  /**
   * Chuẩn hóa kho thẻ (hỗ trợ cả `serial` của tool cũ và `seri` của tool mới, bỏ qua field `last_updated`).
   */
  function normalizeInventoryObj(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [key, list] of Object.entries(raw)) {
      if (key === 'last_updated' || !Array.isArray(list)) continue;
      out[key] = list.map(c => ({
        code: String(c?.code || '').trim(),
        seri: String(c?.seri !== undefined ? c.seri : (c?.serial || '')).trim(),
        addedAt: c?.addedAt || new Date().toISOString()
      })).filter(c => c.code || c.seri);
    }
    return out;
  }

  /**
   * Chuẩn hóa ví tiền thừa (bỏ qua field `last_updated`).
   */
  function normalizeCreditsObj(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [phone, val] of Object.entries(raw)) {
      if (phone === 'last_updated') continue;
      const p = C.sanitizePhone(phone);
      const amt = C.toNonNegativeNumber(val);
      if (p && amt > 0) out[p] = amt;
    }
    return out;
  }

  /**
   * Khi lưu đơn lên Cloud, đính kèm các trường tương thích ngược (name, payment, cart)
   * để nếu người dùng mở song song tool cũ cũng đọc được đầy đủ không lỗi!
   */
  function serializeOrderForCloud(order) {
    if (!order) return order;
    return {
      ...order,
      publicNote: String(order.publicNote || '').trim(),
      internalNote: String(order.note || order.internalNote || '').trim(),
      name: order.customerName,
      payment: order.paymentMethod,
      cart: (order.items || []).map(it => ({
        cardType: it.productName,
        faceValue: it.face,
        price: it.sellingPrice,
        costPrice: it.costPrice,
        qty: it.qty,
        total: it.total,
        note: String(it.note || '').trim(),
        cardList: (it.cards || []).map(c => ({
          code: c.code,
          serial: c.seri,
          fromStock: Boolean(c.fromStock)
        }))
      }))
    };
  }

  function serializeDebtForCloud(debt) {
    if (!debt) return debt;
    return {
      ...debt,
      name: debt.customerName
    };
  }

  const AppSchema = {
    normalizeCartItem,
    normalizeOrder,
    normalizeDebt,
    normalizeStoreConfig,
    normalizeCatalog,
    normalizeInventoryObj,
    normalizeCreditsObj,
    serializeOrderForCloud,
    serializeDebtForCloud
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppSchema;
  } else {
    global.AppSchema = AppSchema;
  }
})(typeof window !== 'undefined' ? window : globalThis);
