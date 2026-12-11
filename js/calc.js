/**
 * calc.js - Toàn bộ hàm tính toán thuần túy (Pure Functions).
 * Không chạm DOM, chạy được cả trên Trình duyệt lẫn Node.js để kiểm thử tự động.
 */
(function (global) {
  'use strict';

  /**
   * Chuẩn hóa số tiền / số nguyên không âm.
   */
  function toNonNegativeNumber(val) {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
    }
    const cleaned = String(val || '').replace(/[^\d.-]/g, '');
    const num = Number(cleaned);
    if (!Number.isFinite(num) || num < 0) return 0;
    return Math.round(num);
  }

  function formatMoney(val) {
    const n = Math.round(Number(val) || 0);
    return n.toLocaleString('vi-VN');
  }

  function formatReadableCode(code) {
    const cleaned = String(code || '').replace(/\s+/g, '');
    return cleaned ? cleaned.replace(/(.{4})/g, '$1 ').trim() : '';
  }

  function formatMoneyVND(val) {
    return formatMoney(val) + 'đ';
  }

  function sanitizePhone(phone) {
    const raw = String(phone || '').trim();
    if (!raw) return '';
    if (/^KH_/i.test(raw)) return raw.toUpperCase();
    return raw.replace(/\s+/g, '');
  }

  function isValidTenDigitPhone(phone) {
    return /^0\d{9}$/.test(sanitizePhone(phone));
  }

  function generateGuestPhone() {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return 'KH_' + rand;
  }

  function generateOrderId(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const yy = String(d.getFullYear()).slice(-2);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const rand = Math.floor(1000 + Math.random() * 9000);
    return `TB${yy}${mm}${dd}-${rand}`;
  }

  function getTodayISO(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function getNowTimeStr(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function makeInventoryKey(productName, faceValue) {
    const cleanName = String(productName || '').trim();
    const cleanFace = toNonNegativeNumber(faceValue);
    return `${cleanName}_${cleanFace}`;
  }

  /**
   * Tách dữ liệu dán nhiều mã thẻ (Excel/Text).
   * Tách dòng bằng \n; mỗi dòng tách theo Tab hoặc | (nếu không có thì \s+).
   * Phần tử 1 là Mã thẻ, phần tử 2 là Seri.
   */
  function parseBulkLines(rawText) {
    if (!rawText || !String(rawText).trim()) return [];
    const lines = String(rawText)
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);

    return lines.map(line => {
      let parts;
      if (line.includes('\t')) {
        parts = line.split('\t').map(s => s.trim());
      } else if (line.includes('|')) {
        parts = line.split('|').map(s => s.trim());
      } else {
        parts = line.split(/\s+/).map(s => s.trim());
      }
      return {
        code: parts[0] || '',
        seri: parts[1] || ''
      };
    }).filter(item => item.code || item.seri);
  }

  /**
   * Tính toán toàn bộ các con số cho hóa đơn hiện tại (đã vá mọi lỗi ở Phần 3):
   * - Không cho số âm ở phụ thu, giảm giá, trả trước, số lượng.
   * - Trần áp dụng Ví tiền thừa = Math.max(0, subTotal + surcharge - discount).
   * - Tách bạch Doanh thu thực (revenue) khỏi tiền ví đã dùng (effectiveCredit).
   * - Xử lý chuẩn xung đột Gộp nợ cũ + Khách trả trước (phân bổ FIFO cho nợ cũ trước khi tính tiền thừa).
   */
  function calcOrderSummary(cartItems, opts) {
    const options = opts || {};
    const items = Array.isArray(cartItems) ? cartItems : [];

    let subTotal = 0;
    let totalCost = 0;
    let totalQty = 0;

    for (const item of items) {
      const qty = Math.max(1, toNonNegativeNumber(item.qty || (item.cards ? item.cards.length : 1)));
      const sell = toNonNegativeNumber(item.sellingPrice !== undefined ? item.sellingPrice : (toNonNegativeNumber(item.sell) + toNonNegativeNumber(item.surcharge)));
      const cost = toNonNegativeNumber(item.costPrice !== undefined ? item.costPrice : (item.cost !== undefined ? item.cost : item.face));
      subTotal += sell * qty;
      totalCost += cost * qty;
      totalQty += qty;
    }

    const surcharge = toNonNegativeNumber(options.surcharge);
    const discount = toNonNegativeNumber(options.discount);
    const oldDebt = toNonNegativeNumber(options.oldDebt);
    const includeOldDebt = Boolean(options.includeOldDebt);
    const prepaid = toNonNegativeNumber(options.prepaid);

    // Doanh thu thực của đơn mới (chưa trừ ví)
    const billCurrent = Math.max(0, subTotal + surcharge - discount);

    // Áp dụng ví tiền thừa bị chặn trần bởi billCurrent (không bao giờ gây tổng âm)
    const requestedCredit = toNonNegativeNumber(options.appliedCredit);
    const effectiveCredit = Math.min(requestedCredit, billCurrent);

    // Tiền thực cần thu của riêng đơn mới (không gồm nợ cũ)
    const orderNetTotal = Math.max(0, billCurrent - effectiveCredit);

    // Tổng thanh toán hiển thị trên hóa đơn (chỉ cộng nợ cũ khi bật gộp hiển thị)
    const displayTotal = Math.max(0, orderNetTotal + (includeOldDebt ? oldDebt : 0));

    // Số còn lại hiển thị trên hóa đơn
    const displayRemain = displayTotal - prepaid;

    // Phân bổ tiền khách đưa (prepaid) thông minh, tránh hiểu nhầm tiền trả nợ cũ thành tiền thừa
    let paidForNewOrder = 0;
    let paidForOldDebt = 0;
    let newCreditExcess = 0;

    if (includeOldDebt && oldDebt > 0) {
      paidForNewOrder = Math.min(orderNetTotal, prepaid);
      const afterNewOrder = Math.max(0, prepaid - orderNetTotal);
      paidForOldDebt = Math.min(oldDebt, afterNewOrder);
      newCreditExcess = Math.max(0, afterNewOrder - oldDebt);
    } else {
      paidForNewOrder = Math.min(orderNetTotal, prepaid);
      paidForOldDebt = 0;
      newCreditExcess = Math.max(0, prepaid - orderNetTotal);
    }

    // Phần nợ mới phát sinh của riêng đơn hiện tại
    const newOrderRemain = Math.max(0, orderNetTotal - paidForNewOrder);

    // Lãi ròng = Tổng[(Giá bán - Giá vốn) * SL] + Phụ thu - Giảm giá
    const netProfit = (subTotal - totalCost) + surcharge - discount;

    return {
      totalQty,
      subTotal,
      totalCost,
      surcharge,
      discount,
      revenue: billCurrent,        // Doanh thu thực của đơn
      billCurrent,
      maxCreditAllowed: billCurrent,
      effectiveCredit,
      orderNetTotal,               // Giá trị ròng đơn mới cần thu
      oldDebt,
      includeOldDebt,
      displayTotal,                // Tổng hiển thị trên hóa đơn
      prepaid,
      displayRemain,               // >0: Còn nợ lại, <0: Tiền thừa khách
      paidForNewOrder,
      paidForOldDebt,              // Phần trả vượt đơn mới dùng để gạch nợ cũ FIFO
      newOrderRemain,              // Nợ mới phát sinh nếu chưa TT hết
      newCreditExcess,             // Tiền thừa thực sự (chỉ sau khi đã thanh toán đủ đơn mới + nợ cũ nếu gộp)
      netProfit
    };
  }

  /**
   * Tính Doanh thu, Dòng tiền & Lãi ròng trong 1 ngày cụ thể.
   * Tách bạch: Doanh thu thực, Tiền mặt, Chuyển khoản, Ví đã dùng, Ghi nợ mới, và Thu nợ cũ hôm nay.
   */
  function calculateDailyRevenue(invoices, debts, targetDate) {
    const list = Array.isArray(invoices) ? invoices : [];
    const debtList = Array.isArray(debts) ? debts : [];
    const day = targetDate || getTodayISO();

    const stats = {
      date: day,
      orderCount: 0,
      revenue: 0,           // Doanh thu bán hàng thực tế
      cash: 0,              // Tiền mặt từ đơn hôm nay
      transfer: 0,          // Chuyển khoản từ đơn hôm nay
      walletUsed: 0,        // Tiền từ ví khách dùng hôm nay
      newDebt: 0,           // Ghi nợ mới phát sinh hôm nay
      debtCollectedCash: 0, // Thu nợ cũ hôm nay bằng TM
      debtCollectedTransfer: 0, // Thu nợ cũ hôm nay bằng CK
      debtCollectedTotal: 0,
      totalCashIn: 0,       // Tổng tiền mặt thực thu trong két (bán hôm nay + thu nợ cũ)
      totalTransferIn: 0,   // Tổng chuyển khoản thực thu (bán hôm nay + thu nợ cũ)
      netProfit: 0          // Lãi ròng
    };

    for (const inv of list) {
      if (!inv || inv.date !== day) continue;
      stats.orderCount += 1;

      const revenue = inv.revenue !== undefined
        ? toNonNegativeNumber(inv.revenue)
        : toNonNegativeNumber(inv.subTotal) + toNonNegativeNumber(inv.surcharge) - toNonNegativeNumber(inv.discount);
      const creditUsed = toNonNegativeNumber(inv.creditUsed);
      const orderNetTotal = inv.orderNetTotal !== undefined
        ? toNonNegativeNumber(inv.orderNetTotal)
        : Math.max(0, revenue - creditUsed);
      const prepaid = toNonNegativeNumber(inv.prepaid);

      stats.revenue += Math.max(0, revenue);
      stats.walletUsed += creditUsed;

      // Tính lãi ròng của đơn
      let itemProfit = 0;
      if (Array.isArray(inv.items)) {
        for (const it of inv.items) {
          const qty = Math.max(1, toNonNegativeNumber(it.qty));
          const sell = toNonNegativeNumber(it.sellingPrice !== undefined ? it.sellingPrice : (toNonNegativeNumber(it.sell) + toNonNegativeNumber(it.surcharge)));
          const cost = toNonNegativeNumber(it.costPrice !== undefined ? it.costPrice : (it.cost !== undefined ? it.cost : it.face));
          itemProfit += (sell - cost) * qty;
        }
      }
      stats.netProfit += itemProfit + toNonNegativeNumber(inv.surcharge) - toNonNegativeNumber(inv.discount);

      if (inv.isPaid) {
        if (inv.paymentMethod === 'TRANSFER') {
          stats.transfer += orderNetTotal;
        } else {
          stats.cash += orderNetTotal;
        }
      } else {
        const collected = Math.min(orderNetTotal, prepaid);
        const unpaid = Math.max(0, orderNetTotal - collected);
        if (inv.paymentMethod === 'TRANSFER') {
          stats.transfer += collected;
        } else {
          stats.cash += collected;
        }
        stats.newDebt += unpaid;
      }
    }

    // Quét nhật ký trả nợ (payLogs) đúng ngày targetDate để tính "Thu nợ cũ hôm nay"
    for (const d of debtList) {
      if (!d || !Array.isArray(d.payLogs)) continue;
      for (const log of d.payLogs) {
        if (!log || log.date !== day) continue;
        const amt = toNonNegativeNumber(log.amount);
        if (amt <= 0) continue;
        stats.debtCollectedTotal += amt;
        if (log.method === 'TRANSFER') {
          stats.debtCollectedTransfer += amt;
        } else {
          stats.debtCollectedCash += amt;
        }
      }
    }

    stats.totalCashIn = stats.cash + stats.debtCollectedCash;
    stats.totalTransferIn = stats.transfer + stats.debtCollectedTransfer;
    return stats;
  }

  /**
   * Xóa dấu tiếng Việt & ký tự đặc biệt cho nội dung chuyển khoản VietQR.
   */
  function removeVietnameseTones(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .replace(/[^a-zA-Z0-9\s\-_.]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Đóng gói 1 trường TLV (Tag - Length 2 chữ số - Value) theo chuẩn EMVCo.
   */
  function tlv(tag, value) {
    const v = String(value || '');
    const len = String(v.length).padStart(2, '0');
    return `${tag}${len}${v}`;
  }

  /**
   * Thuật toán CRC-16/CCITT-FALSE (đa thức 0x1021, giá trị khởi tạo 0xFFFF).
   */
  function crc16CcittFalse(str) {
    let crc = 0xFFFF;
    for (let i = 0; i < str.length; i++) {
      crc ^= str.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        if (crc & 0x8000) {
          crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
        } else {
          crc = (crc << 1) & 0xFFFF;
        }
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  /**
   * Tạo chuỗi VietQR chuẩn EMVCo (Napas 24/7) chạy 100% offline.
   */
  function buildVietQRPayload({ bin, accountNumber, amount, description }) {
    const cleanBin = String(bin || '970422').replace(/\D/g, '');
    const cleanAcc = String(accountNumber || '').replace(/\s+/g, '');
    if (!cleanBin || !cleanAcc) return '';

    const numAmt = toNonNegativeNumber(amount);
    const cleanDesc = removeVietnameseTones(description || '').slice(0, 50);

    // Merchant Account Information (Tag 38) theo chuẩn VietQR Napas
    const beneficiary = tlv('00', cleanBin) + tlv('01', cleanAcc);
    const merchantInfo =
      tlv('00', 'A000000727') +
      tlv('01', beneficiary) +
      tlv('02', 'QRIBFTTA');

    let payload = '';
    payload += tlv('00', '01'); // Payload Format Indicator
    payload += tlv('01', numAmt > 0 ? '12' : '11'); // 12 = Dynamic QR (có số tiền), 11 = Static QR
    payload += tlv('38', merchantInfo);
    payload += tlv('53', '704'); // Currency: VND (704)
    if (numAmt > 0) {
      payload += tlv('54', String(numAmt));
    }
    payload += tlv('58', 'VN'); // Country Code
    if (cleanDesc) {
      payload += tlv('62', tlv('08', cleanDesc));
    }
    payload += '6304'; // Tag 63 + Length 04 cho CRC
    const crc = crc16CcittFalse(payload);
    return payload + crc;
  }

  /**
   * Mô phỏng phân bổ trả nợ FIFO trên danh sách khoản nợ của 1 khách hàng.
   * Trả về danh sách khoản nợ được gạch, tổng số tiền đã trừ vào nợ và phần dư (nếu có).
   */
  function planFIFODebtPayment(activeDebts, payAmount) {
    let remainingPay = toNonNegativeNumber(payAmount);
    const sorted = [...(activeDebts || [])]
      .filter(d => toNonNegativeNumber(d.remainingAmount) > 0)
      .sort((a, b) => {
        const timeA = String(a.createdAt || a.date || '');
        const timeB = String(b.createdAt || b.date || '');
        return timeA.localeCompare(timeB);
      });

    const plan = [];
    let totalAppliedToDebt = 0;

    for (const d of sorted) {
      if (remainingPay <= 0) break;
      const owed = toNonNegativeNumber(d.remainingAmount);
      const apply = Math.min(owed, remainingPay);
      plan.push({
        debtId: d.id,
        orderId: d.orderId,
        date: d.date,
        beforeRemain: owed,
        applied: apply,
        afterRemain: owed - apply,
        willBeFullyPaid: (owed - apply) === 0
      });
      totalAppliedToDebt += apply;
      remainingPay -= apply;
    }

    return {
      plan,
      totalAppliedToDebt,
      excessAmount: remainingPay
    };
  }

  const AppCalc = {
    toNonNegativeNumber,
    formatMoney,
    formatReadableCode,
    formatMoneyVND,
    sanitizePhone,
    isValidTenDigitPhone,
    generateGuestPhone,
    generateOrderId,
    getTodayISO,
    getNowTimeStr,
    makeInventoryKey,
    parseBulkLines,
    calcOrderSummary,
    calculateDailyRevenue,
    removeVietnameseTones,
    tlv,
    crc16CcittFalse,
    buildVietQRPayload,
    planFIFODebtPayment
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppCalc;
  } else {
    global.AppCalc = AppCalc;
  }
})(typeof window !== 'undefined' ? window : globalThis);
