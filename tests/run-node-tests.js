/**
 * run-node-tests.js - Bộ kiểm thử tự động chạy bằng Node.js kiểm tra:
 * 1. Toàn bộ công thức calc.js (tiền, gộp nợ + trả trước, ví + giảm giá, doanh thu, thu nợ cũ, EMVCo CRC-16)
 * 2. Toàn bộ nghiệp vụ store.js (FIFO xuất/hoàn kho, lọc trùng Set, archive > 150, xóa đơn hoàn ví, đổi SĐT CRM)
 * 3. Kiểm tra đối chiếu mọi hàm onclick/onchange trong index.html đều được export trong main.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const rootDir = path.resolve(__dirname, '..');
const AppConfig = require(path.join(rootDir, 'js/config.js'));
const AppCalc = require(path.join(rootDir, 'js/calc.js'));

global.AppConfig = AppConfig;
global.AppCalc = AppCalc;
const AppSchema = require(path.join(rootDir, 'js/schema-adapter.js'));
global.AppSchema = AppSchema;
const AppStore = require(path.join(rootDir, 'js/store.js'));
global.AppStore = AppStore;
const AppGSheet = require(path.join(rootDir, 'js/gsheet-sync.js'));

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err.message}`);
  }
}

(async () => {
  console.log('=== 1. KIỂM THỬ LOGIC TÍNH TOÁN (calc.js) ===');

  runTest('Gộp nợ cũ 100k + đơn mới 50k + khách đưa 120k => trừ 50k đơn mới, 70k nợ cũ, 0 tiền thừa', () => {
    const r = AppCalc.calcOrderSummary([{ qty: 1, sellingPrice: 50000, costPrice: 48000 }], {
      oldDebt: 100000, includeOldDebt: true, prepaid: 120000
    });
    assert.strictEqual(r.orderNetTotal, 50000);
    assert.strictEqual(r.displayTotal, 150000);
    assert.strictEqual(r.paidForNewOrder, 50000);
    assert.strictEqual(r.paidForOldDebt, 70000);
    assert.strictEqual(r.newCreditExcess, 0);
    assert.strictEqual(r.displayRemain, 30000);
  });

  runTest('Gộp nợ cũ 100k + đơn mới 50k + khách đưa 180k => sạch nợ và dư đúng 30k tiền thừa', () => {
    const r = AppCalc.calcOrderSummary([{ qty: 1, sellingPrice: 50000, costPrice: 48000 }], {
      oldDebt: 100000, includeOldDebt: true, prepaid: 180000
    });
    assert.strictEqual(r.paidForNewOrder, 50000);
    assert.strictEqual(r.paidForOldDebt, 100000);
    assert.strictEqual(r.newCreditExcess, 30000);
    assert.strictEqual(r.displayRemain, -30000);
  });

  runTest('Ví tiền thừa bị chặn trần bởi billCurrent (có giảm giá) không gây âm', () => {
    const r = AppCalc.calcOrderSummary([{ qty: 1, sellingPrice: 100000, costPrice: 90000 }], {
      surcharge: 0, discount: 40000, appliedCredit: 80000
    });
    assert.strictEqual(r.revenue, 60000);
    assert.strictEqual(r.effectiveCredit, 60000);
    assert.strictEqual(r.orderNetTotal, 0);
  });

  runTest('Chặn số âm ở phụ thu, giảm giá, trả trước', () => {
    const r = AppCalc.calcOrderSummary([{ qty: 2, sellingPrice: 20000, costPrice: 19000 }], {
      surcharge: -5000, discount: -2000, prepaid: -10000
    });
    assert.strictEqual(r.surcharge, 0);
    assert.strictEqual(r.discount, 0);
    assert.strictEqual(r.prepaid, 0);
    assert.strictEqual(r.revenue, 40000);
    assert.strictEqual(r.netProfit, 2000);
  });

  runTest('Doanh thu ngày tách bạch Ví đã dùng và Thu nợ cũ hôm nay', () => {
    const invs = [
      {
        id: 'TB1', date: '2026-12-10', subTotal: 100000, surcharge: 0, discount: 0,
        revenue: 100000, creditUsed: 30000, orderNetTotal: 70000, prepaid: 70000,
        paymentMethod: 'CASH', isPaid: true,
        items: [{ qty: 1, sellingPrice: 100000, costPrice: 95000 }]
      },
      {
        id: 'TB2', date: '2026-12-09', subTotal: 200000, surcharge: 0, discount: 0,
        revenue: 200000, creditUsed: 0, orderNetTotal: 200000, prepaid: 0,
        paymentMethod: 'DEBT', isPaid: false,
        items: [{ qty: 1, sellingPrice: 200000, costPrice: 190000 }]
      }
    ];
    const debts = [
      {
        id: 'DEBT_TB2', orderId: 'TB2', date: '2026-12-09',
        originalAmount: 200000, paidAmount: 50000, remainingAmount: 150000,
        payLogs: [{ date: '2026-12-10', amount: 50000, method: 'TRANSFER' }]
      }
    ];
    const s = AppCalc.calculateDailyRevenue(invs, debts, '2026-12-10');
    assert.strictEqual(s.revenue, 100000);
    assert.strictEqual(s.walletUsed, 30000);
    assert.strictEqual(s.cash, 70000);
    assert.strictEqual(s.debtCollectedTransfer, 50000);
    assert.strictEqual(s.totalTransferIn, 50000);
    assert.strictEqual(s.netProfit, 5000);
  });

  runTest('Tách chuỗi dán nhiều mã (Tab, |, khoảng trắng)', () => {
    const res = AppCalc.parseBulkLines("AAA\t111\nBBB | 222\nCCC   333\nDDD");
    assert.strictEqual(res.length, 4);
    assert.deepStrictEqual(res[0], { code: 'AAA', seri: '111' });
    assert.deepStrictEqual(res[1], { code: 'BBB', seri: '222' });
    assert.deepStrictEqual(res[2], { code: 'CCC', seri: '333' });
    assert.deepStrictEqual(res[3], { code: 'DDD', seri: '' });
  });

  runTest('Tạo chuỗi VietQR EMVCo chuẩn Napas 24/7 + CRC-16/CCITT-FALSE', () => {
    const payload = AppCalc.buildVietQRPayload({
      bin: '970422', accountNumber: '0987654321', amount: 150000, description: 'TT DON TB123'
    });
    assert.ok(payload.startsWith('000201010212'));
    assert.ok(payload.includes('5303704'));
    assert.ok(payload.includes('5406150000'));
    assert.strictEqual(AppCalc.crc16CcittFalse(payload.slice(0, -4)), payload.slice(-4));
  });

  console.log('\n=== 2. KIỂM THỬ LƯU TRỮ & NGHIỆP VỤ (store.js) ===');
  await AppStore.init();

  runTest('Kho thẻ: lọc trùng Set, xuất FIFO (shift) và chỉ hoàn thẻ fromStock (unshift)', () => {
    const sku = 'Thẻ Garena_50000';
    const imp = AppStore.importInventoryBulk(sku, [
      { code: 'C1', seri: 'S1' },
      { code: 'C2', seri: 'S2' },
      { code: 'C1', seri: 'S1' } // trùng
    ]);
    assert.strictEqual(imp.added, 2);
    assert.strictEqual(imp.skipped, 1);

    const pulled = AppStore.pullStockFIFO(sku, 1);
    assert.strictEqual(pulled.length, 1);
    assert.strictEqual(pulled[0].code, 'C1');
    assert.strictEqual(pulled[0].fromStock, true);
    assert.strictEqual(AppStore.getInventory()[sku].length, 1);

    // Thử hoàn 1 thẻ kho + 1 thẻ nhập tay -> chỉ thẻ kho được hoàn về đầu mảng
    const retCount = AppStore.returnStockCards([
      pulled[0],
      { code: 'MANUAL_999', seri: 'M9', fromStock: false, skuKey: sku }
    ], sku);
    assert.strictEqual(retCount, 1);
    assert.strictEqual(AppStore.getInventory()[sku][0].code, 'C1');
    assert.strictEqual(AppStore.getInventory()[sku].length, 2);
  });

  runTest('Gạch nợ FIFO từ đơn cũ nhất đến mới nhất và tự cập nhật isPaid đơn gốc', () => {
    AppStore.saveNewOrder({ id: 'TB_OLD', date: '2026-12-01', phone: '0909000111', customerName: 'An', isPaid: false, total: 50000 });
    AppStore.saveNewOrder({ id: 'TB_NEW', date: '2026-12-05', phone: '0909000111', customerName: 'An', isPaid: false, total: 80000 });
    AppStore.addDebtRecord({ id: 'D1', orderId: 'TB_OLD', phone: '0909000111', date: '2026-12-01', createdAt: '2026-12-01T08:00:00Z', originalAmount: 50000, paidAmount: 0, remainingAmount: 50000, payLogs: [] });
    AppStore.addDebtRecord({ id: 'D2', orderId: 'TB_NEW', phone: '0909000111', date: '2026-12-05', createdAt: '2026-12-05T08:00:00Z', originalAmount: 80000, paidAmount: 0, remainingAmount: 80000, payLogs: [] });

    const res = AppStore.payCustomerDebtsFIFO('0909000111', 70000, 'CASH', 'Trả FIFO', false);
    assert.strictEqual(res.totalAppliedToDebt, 70000);
    assert.strictEqual(AppStore.findOrderById('TB_OLD').order.isPaid, true);
    assert.strictEqual(AppStore.findOrderById('TB_NEW').order.isPaid, false);
    assert.strictEqual(AppStore.getCustomerActiveDebtTotal('0909000111'), 60000);
  });

  runTest('Đổi SĐT trong CRM di chuyển toàn bộ lịch sử, sổ nợ và ví sang SĐT mới', () => {
    AppStore.upsertCustomer('0909000111', 'An');
    AppStore.setCustomerCredit('0909000111', 25000, 'Nạp ví', '');
    AppStore.updateCustomerDetails('0909000111', '0909000222', 'An Mới', 'VIP');
    assert.strictEqual(AppStore.getCustomerCredit('0909000111'), 0);
    assert.strictEqual(AppStore.getCustomerCredit('0909000222'), 25000);
    assert.strictEqual(AppStore.getCustomerActiveDebtTotal('0909000222'), 60000);
    assert.strictEqual(AppStore.findOrderById('TB_OLD').order.phone, '0909000222');
  });

  runTest('Xóa đơn hoàn lại creditUsed cho khách và xóa công nợ liên quan', () => {
    AppStore.saveNewOrder({
      id: 'TB_DEL', date: '2026-12-10', phone: '0909000222', customerName: 'An Mới',
      creditUsed: 10000, isPaid: false, total: 40000, items: []
    });
    AppStore.addDebtRecord({
      id: 'DEBT_TB_DEL', orderId: 'TB_DEL', phone: '0909000222', date: '2026-12-10',
      originalAmount: 40000, paidAmount: 0, remainingAmount: 40000, payLogs: []
    });
    const beforeBal = AppStore.getCustomerCredit('0909000222');
    AppStore.deleteOrderById('TB_DEL', false);
    assert.strictEqual(AppStore.findOrderById('TB_DEL'), null);
    assert.strictEqual(AppStore.getCustomerCredit('0909000222'), beforeBal + 10000);
    assert.strictEqual(AppStore.getDebts().some(d => d.orderId === 'TB_DEL'), false);
  });

  console.log('\n=== 3. KIỂM TRA ĐỐI CHIẾU HÀM TRONG index.html vs main.js ===');
  runTest('Mọi handler onclick/onchange/oninput trong index.html đều được export đầy đủ', () => {
    const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const mainJs = fs.readFileSync(path.join(rootDir, 'js/main.js'), 'utf8');
    const regex = /\b(?:onclick|onchange|oninput)="([^"]+)"/g;
    const missing = [];
    let m;
    while ((m = regex.exec(html)) !== null) {
      const expr = m[1];
      const fnMatches = expr.matchAll(/\b([a-zA-Z_]\w*)\s*\(/g);
      for (const fm of fnMatches) {
        const fnName = fm[1];
        if (['document', 'getElementById', 'click', 'return'].includes(fnName)) continue;
        if (!mainJs.includes(`${fnName}:`)) {
          missing.push(fnName);
        }
      }
    }
    assert.deepStrictEqual(Array.from(new Set(missing)), [], `Thiếu hàm trong main.js: ${missing.join(', ')}`);
  });


  console.log('\n=== 4. KIỂM THỬ TƯƠNG THÍCH DỮ LIỆU FIRESTORE TOOL CŨ (schema-adapter.js) ===');

  runTest('Đơn cũ từ Firestore (name, payment, cart, cardList/serial) giữ nguyên tên khách, phương thức CK và giỏ hàng', () => {
    const legacyOrder = {
      id: 'TB1TTQH',
      date: '2026-10-26',
      time: '18:18',
      name: 'Anh Dự',
      phone: '0396941915',
      payment: 'TRANSFER',
      isPaid: true,
      total: 30000,
      cart: [{
        cardType: 'Garena',
        faceValue: 30000,
        price: 30000,
        qty: 1,
        total: 30000,
        cardList: [{ code: '99887766', serial: 'SR001', fromStock: true }]
      }]
    };
    AppStore.mergeOrders([legacyOrder]);
    const loaded = AppStore.findOrderById('TB1TTQH').order;
    assert.strictEqual(loaded.customerName, 'Anh Dự');
    assert.strictEqual(loaded.paymentMethod, 'TRANSFER');
    assert.strictEqual(loaded.isPaid, true);
    assert.strictEqual(loaded.items.length, 1);
    assert.strictEqual(loaded.items[0].productName, 'Garena');
    assert.strictEqual(loaded.items[0].cards[0].seri, 'SR001');
  });

  runTest('Đơn cũ có isPaid=false nhưng Sổ nợ đã trả hết (remainingAmount=0) tự đồng bộ sang Đã TT', () => {
    AppStore.mergeDebts([{
      id: 'DEBT_TBPT5LV',
      orderId: 'TBPT5LV',
      date: '2026-11-01',
      name: 'Anh Hiển',
      phone: '0866836639',
      originalAmount: 50000,
      paidAmount: 50000,
      remainingAmount: 0
    }]);
    AppStore.mergeOrders([{
      id: 'TBPT5LV',
      date: '2026-11-01',
      time: '22:28',
      name: 'Anh Hiển',
      phone: '0866836639',
      payment: 'CASH',
      isPaid: false,
      total: 50000,
      cart: [{ cardType: 'Viettel', faceValue: 50000, price: 50000, qty: 1, total: 50000, cardList: [] }]
    }]);
    const loaded = AppStore.findOrderById('TBPT5LV').order;
    assert.strictEqual(loaded.customerName, 'Anh Hiển');
    assert.strictEqual(loaded.isPaid, true);
  });

  runTest('Chuẩn hóa StoreConfig cũ (brandName, bankId/bankId2), Inventory cũ & CustomerCredits cũ (bỏ last_updated)', () => {
    const cfg = AppSchema.normalizeStoreConfig({
      brandName: 'THE BÁO', slogan: 'Shop thẻ', hotline: '0354.830.400',
      bankId: 'MB', accNum: '0354830400', accName: 'NGUYEN VAN A',
      bankId2: 'VCB', accNum2: '998877', accName2: 'NGUYEN VAN B'
    });
    assert.strictEqual(cfg.shopName, 'THE BÁO');
    assert.strictEqual(cfg.banks[0].accNum, '0354830400');
    assert.strictEqual(cfg.banks[1].bankId, 'VCB');

    const inv = AppSchema.normalizeInventoryObj({
      last_updated: '2026-11-01T00:00:00Z',
      'Garena_50000': [{ code: 'ABC', serial: 'S1' }]
    });
    assert.strictEqual(inv.last_updated, undefined);
    assert.strictEqual(inv['Garena_50000'][0].seri, 'S1');

    const cred = AppSchema.normalizeCreditsObj({
      last_updated: '2026-11-01T00:00:00Z',
      '0866836639': 25000
    });
    assert.strictEqual(cred.last_updated, undefined);
    assert.strictEqual(cred['0866836639'], 25000);
  });

  runTest('Ghi đơn mới lên Cloud đính kèm trường tương thích ngược (name, payment, cart)', () => {
    const o = AppStore.findOrderById('TB1TTQH').order;
    const serialized = AppSchema.serializeOrderForCloud(o);
    assert.strictEqual(serialized.name, 'Anh Dự');
    assert.strictEqual(serialized.payment, 'TRANSFER');
    assert.strictEqual(serialized.cart[0].cardType, 'Garena');
    assert.strictEqual(serialized.cart[0].cardList[0].serial, 'SR001');
  });

  
console.log('\n=== 5. KIỂM THỬ ĐỔI TÊN SẢN PHẨM & XÓA DỮ LIỆU KHI ĐỔI TÀI KHOẢN ===');

runTest('Đổi tên sản phẩm tự động chuyển toàn bộ mã thẻ tồn kho sang key mới không mất thẻ', () => {
  const oldKey = AppCalc.makeInventoryKey('Garena', 50000);
  const newKey = AppCalc.makeInventoryKey('Garena VN', 50000);
  AppStore.clearInventoryKey(oldKey);
  AppStore.clearInventoryKey(newKey);
  AppStore.importInventoryBulk(oldKey, [{ code: 'GRN-111', seri: 'S1' }, { code: 'GRN-222', seri: 'S2' }]);
  const moved = AppStore.renameProductInventoryKeys('Garena', 'Garena VN');
  assert.strictEqual(moved, 1);
  assert.strictEqual((AppStore.getInventory()[oldKey] || []).length, 0);
  assert.strictEqual((AppStore.getInventory()[newKey] || []).length, 2);
});

runTest('resetLocalDataForAccountSwitch xóa sạch đơn hàng, công nợ, khách hàng, cửa hàng nhưng GIỮ NGUYÊN Firebase Config', () => {
  AppStore.saveFirebaseConfig({ apiKey: 'TEST_KEY', projectId: 'test-proj' });
  AppStore.saveStoreConfig({ shopName: 'SHOP CŨ', slogan: 'Old', hotline: '0999', paperSize: 'K80', banks: [] });
  AppStore.upsertCustomer('0909000111', 'Khách Cũ');
  AppStore.setCustomerCredit('0909000111', 25000, 'test', '');
  AppStore.saveNewOrder({
    id: 'TB_OLD_01', date: '2026-12-27', time: '10:00:00',
    phone: '0909000111', customerName: 'Khách Cũ', items: [],
    subTotal: 50000, revenue: 50000, orderNetTotal: 50000, total: 50000,
    prepaid: 50000, paymentMethod: 'CASH', isPaid: true
  });
  AppStore.resetLocalDataForAccountSwitch();
  assert.strictEqual(AppStore.getActiveHistory().length, 0);
  assert.strictEqual(AppStore.getDebts().length, 0);
  assert.strictEqual(Object.keys(AppStore.getCustomers()).length, 0);
  assert.strictEqual(Object.keys(AppStore.getCustomerCredits()).length, 0);
  assert.strictEqual(AppStore.getStoreConfig().shopName, AppConfig.DEFAULT_STORE_CONFIG.shopName);
  assert.strictEqual(AppStore.getFirebaseConfig().apiKey, 'TEST_KEY');
});


console.log('\n=== 6. KIỂM THỬ GHI CHÚ CÔNG KHAI & ĐỒNG BỘ 15 CỘT GOOGLE SHEET ===');

runTest('normalizeOrder & serializeOrderForCloud giữ tách bạch publicNote và note nội bộ', () => {
  const norm = AppSchema.normalizeOrder({
    id: 'TB_PUB_01', date: '2026-12-29', time: '17:10:00',
    phone: '0901234567', customerName: 'Anh A',
    publicNote: 'Bảo hành 24h', note: 'Khách quen',
    items: [], subTotal: 50000, revenue: 50000, orderNetTotal: 50000, total: 50000,
    prepaid: 50000, paymentMethod: 'TRANSFER', isPaid: true
  });
  assert.strictEqual(norm.publicNote, 'Bảo hành 24h');
  assert.strictEqual(norm.note, 'Khách quen');
  const ser = AppSchema.serializeOrderForCloud(norm);
  assert.strictEqual(ser.publicNote, 'Bảo hành 24h');
  assert.strictEqual(ser.internalNote, 'Khách quen');
});

runTest('AppGSheet.mapOrderToSheetRow ánh xạ chính xác đủ 15 cột đúng thứ tự', () => {
  const expectedHeaders = [
    'MaDon', 'Ngay', 'Gio', 'SDT', 'KhachHang',
    'DoanhThu', 'PhuThu', 'GiamGia', 'DungVi', 'ThucThuDon',
    'TraTruoc', 'PhuongThuc', 'DaThanhToan', 'LaiRong', 'GhiChu'
  ];
  assert.deepStrictEqual(AppGSheet.SHEET_HEADERS, expectedHeaders);
  const row = AppGSheet.mapOrderToSheetRow({
    id: 'TB_GS_01', date: '2026-12-29', time: '17:15:00',
    phone: '0901234567', customerName: 'Anh B',
    revenue: 100000, surcharge: 5000, discount: 10000, creditUsed: 15000,
    orderNetTotal: 80000, prepaid: 80000, paymentMethod: 'TRANSFER',
    isPaid: true, netProfit: 12000, publicNote: 'Cảm ơn quý khách', note: 'Đã giao'
  });
  assert.deepStrictEqual(Object.keys(row), expectedHeaders);
  assert.strictEqual(row.MaDon, 'TB_GS_01');
  assert.strictEqual(row.DoanhThu, 100000);
  assert.strictEqual(row.ThucThuDon, 80000);
  assert.strictEqual(row.DaThanhToan, 'TRUE');
  assert.strictEqual(row.LaiRong, 12000);
  assert.strictEqual(row.GhiChu, '[Công khai] Cảm ơn quý khách | [Nội bộ] Đã giao');
});


runTest('AppGSheet.resolveYearSheetName tự chia 1 năm = 1 trang tính (HoaDon_2026, HoaDon_2027)', () => {
  assert.strictEqual(AppGSheet.resolveYearSheetName('HoaDon', '2026-12-29'), 'HoaDon_2026');
  assert.strictEqual(AppGSheet.resolveYearSheetName('HoaDon', '2027-01-01'), 'HoaDon_2027');
  assert.strictEqual(AppGSheet.resolveYearSheetName('HoaDon_2026', '2025-08-15'), 'HoaDon_2025');
});

runTest('AppGSheet.mergeLocalAndSheetOrders ưu tiên hiển thị nội bộ trước và lọc trùng MaDon từ Sheet', () => {
  const local = [{ id: 'TB_001', revenue: 50000 }, { id: 'TB_002', revenue: 100000 }];
  const sheet = [
    { MaDon: 'TB_001', DoanhThu: 50000, _sheetName: 'HoaDon_2026' },
    { MaDon: 'TB_OLD_2025', DoanhThu: 200000, _sheetName: 'HoaDon_2025' }
  ];
  const merged = AppGSheet.mergeLocalAndSheetOrders(local, sheet);
  assert.strictEqual(merged.localList.length, 2);
  assert.strictEqual(merged.sheetOnly.length, 1);
  assert.strictEqual(merged.sheetOnly[0].MaDon, 'TB_OLD_2025');
});


console.log('\n=== 7. KIỂM THỬ GOOGLE SHEET V3 (CỘT 16 JSON, TÁCH SCOPE UID, HÀNG ĐỢI GỬI BÙ) ===');

runTest('Cột 16 ChiTietDon_JSON giữ nguyên 15 cột A-O và khôi phục trọn vẹn giỏ hàng + mã thẻ/seri', () => {
  const sampleOrder = {
    id: 'TB_V3_001',
    date: '2026-12-29',
    time: '18:30:00',
    phone: '0909888777',
    customerName: 'Anh Minh',
    subTotal: 100000,
    surcharge: 0,
    discount: 5000,
    revenue: 95000,
    creditUsed: 10000,
    orderNetTotal: 85000,
    total: 85000,
    prepaid: 85000,
    paymentMethod: 'TRANSFER',
    selectedBank: 1,
    isPaid: true,
    netProfit: 7000,
    publicNote: 'Bảo hành 24h',
    note: 'Khách VIP',
    items: [
      {
        productName: 'Garena',
        faceValue: 50000,
        price: 50000,
        cost: 46500,
        qty: 2,
        cards: [
          { code: 'GRN-AAA-111', seri: 'SR-001' },
          { code: 'GRN-BBB-222', seri: 'SR-002' }
        ]
      }
    ]
  };
  const rowWithDetail = AppGSheet.mapOrderToSheetRow(sampleOrder, true);
  assert.strictEqual(Object.keys(rowWithDetail).length, 16);
  assert.ok(rowWithDetail.ChiTietDon_JSON && rowWithDetail.ChiTietDon_JSON.includes('GRN-AAA-111'));
  const restored = AppGSheet.sheetRowToStoreOrder(rowWithDetail);
  assert.strictEqual(restored.id, 'TB_V3_001');
  assert.strictEqual(restored.selectedBank, 1);
  assert.strictEqual(restored.publicNote, 'Bảo hành 24h');
  assert.strictEqual(restored.note, 'Khách VIP');
  assert.strictEqual(restored.items.length, 1);
  assert.strictEqual(restored.items[0].cards.length, 2);
  assert.strictEqual(restored.items[0].cards[1].code, 'GRN-BBB-222');
  assert.strictEqual(restored.items[0].cards[1].seri, 'SR-002');
});

runTest('Tách cấu hình Google Sheet theo từng UID tài khoản (không đẩy nhầm cửa hàng)', () => {
  AppGSheet.setAccountScope('uid_shop_A');
  AppGSheet.saveScopedConfig({
    enabled: true,
    webAppUrl: 'https://script.google.com/macros/s/SHOP_A/exec',
    secretToken: 'TOKEN_A',
    sheetName: 'ShopA'
  });
  assert.strictEqual(AppGSheet.getConfig().sheetName, 'ShopA');
  assert.strictEqual(AppGSheet.isReady(), true);

  AppGSheet.setAccountScope('uid_shop_B');
  assert.strictEqual(AppGSheet.getConfig().enabled, false);
  assert.strictEqual(AppGSheet.getConfig().webAppUrl, '');
  assert.strictEqual(AppGSheet.isReady(), false);

  AppGSheet.setAccountScope('uid_shop_A');
  assert.strictEqual(AppGSheet.getConfig().webAppUrl, 'https://script.google.com/macros/s/SHOP_A/exec');
  AppGSheet.clearPendingQueueForCurrentScope();
  AppGSheet.setAccountScope('offline');
});

runTest('Hàng đợi batchSync gộp trùng khi sửa cùng 1 đơn liên tiếp & tôn trọng suppressSync', () => {
  AppGSheet.setAccountScope('uid_queue_test');
  AppGSheet.saveScopedConfig({
    enabled: true,
    webAppUrl: 'https://script.google.com/macros/s/QUEUE_TEST/exec',
    secretToken: 'TOKEN_Q',
    sheetName: 'HoaDon'
  });
  AppGSheet.clearPendingQueueForCurrentScope();

  // Khi đang kéo từ Cloud/Sheet (suppressSync=true), không được đẩy ngược lại
  AppGSheet.setSuppressSync(true);
  AppStore.emit('order:saved', { id: 'TB_SUPPRESS', date: '2026-12-29', revenue: 10000 });
  AppGSheet.setSuppressSync(false);
  assert.strictEqual(AppGSheet.getPendingCount(), 0);

  // Khi bật bình thường: 2 sự kiện trên cùng 1 đơn được gộp thành 1 op duy nhất
  AppStore.emit('order:saved', { id: 'TB_COALESCE', date: '2026-12-29', revenue: 50000 });
  AppStore.emit('order:saved', { id: 'TB_COALESCE', date: '2026-12-29', revenue: 75000 });
  assert.strictEqual(AppGSheet.getPendingCount(), 1);

  AppGSheet.clearPendingQueueForCurrentScope();
  AppGSheet.setAccountScope('offline');
});


runTest('Phân trang fullRestore trên Code.gs & gsheet-sync.js tải đủ > 500 đơn không bị cắt trần', () => {
  const codeGs = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  const gsyncJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'gsheet-sync.js'), 'utf8');
  assert.ok(!codeGs.includes('Math.min(2000, Math.max(50, Number(payload.orderLimit) || 500))'), 'Code.gs vẫn còn trần cứng 500/2000');
  assert.ok(codeGs.includes('hasMoreOrders') && codeGs.includes('nextOffset') && codeGs.includes('orderOffset'), 'Code.gs thiếu biến phân trang');
  assert.ok(gsyncJs.includes('while (hasMore)') && gsyncJs.includes('orderOffset: offset'), 'gsheet-sync.js thiếu vòng lặp phân trang');
});


console.log('\n=== 8. KIỂM THỬ GIỜ THỦ CÔNG, GHI CHÚ TỪNG SP, CHÂN TRANG HÓA ĐƠN, K57/K80 & ĐỒNG BỘ 50 ĐƠN ===');

runTest('Ghi chú từng sản phẩm (item.note) giữ nguyên qua normalizeOrder, serializeOrderForCloud & Google Sheet cột 16', () => {
  const order = AppSchema.normalizeOrder({
    id: 'TB_ITEM_NOTE_01',
    date: '2026-12-30',
    time: '09:15:30',
    phone: '0901234567',
    customerName: 'Anh K',
    paymentMethod: 'CASH',
    isPaid: true,
    items: [
      {
        productName: 'Thẻ Garena',
        face: 50000,
        sellingPrice: 50000,
        costPrice: 48000,
        qty: 1,
        note: 'Nạp thẳng vào ID 123456',
        cards: [{ code: 'GRN-999', seri: 'SR-999' }]
      }
    ]
  });
  assert.strictEqual(order.time, '09:15:30');
  assert.strictEqual(order.items[0].note, 'Nạp thẳng vào ID 123456');

  const cloudPayload = AppSchema.serializeOrderForCloud(order);
  assert.strictEqual(cloudPayload.items[0].note, 'Nạp thẳng vào ID 123456');
  assert.strictEqual(cloudPayload.cart[0].note, 'Nạp thẳng vào ID 123456');

  const sheetRow = AppGSheet.mapOrderToSheetRow(order, true);
  const restored = AppGSheet.sheetRowToStoreOrder(sheetRow);
  assert.strictEqual(restored.time, '09:15:30');
  assert.strictEqual(restored.items[0].note, 'Nạp thẳng vào ID 123456');
});

runTest('StoreConfig lưu & chuẩn hóa ghi chú chân trang hóa đơn (footerNote)', () => {
  const cfg = AppSchema.normalizeStoreConfig({
    shopName: 'SHOP TEST',
    footerNote: 'Cảm ơn quý khách đã ủng hộ dịch vụ, mọi thắc mắc vui lòng quét mã QR trên để liên hệ CSKH'
  });
  assert.strictEqual(cfg.footerNote, 'Cảm ơn quý khách đã ủng hộ dịch vụ, mọi thắc mắc vui lòng quét mã QR trên để liên hệ CSKH');
});

runTest('Giao diện & CSS có đủ ô chỉnh giờ, ghi chú SP, chân trang, nút 50 đơn Sheet và nới rộng cột Thành tiền K80/K57', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  assert.ok(html.includes('id="inpTime"'), 'Thiếu ô nhập giờ inpTime');
  assert.ok(html.includes('id="cfgFooterNote"') && html.includes('id="invFooterNote"'), 'Thiếu cấu hình/hiển thị chân trang hóa đơn');
  assert.ok(html.includes('id="newItemNoteBox"') && html.includes('id="inpItemNote"'), 'Thiếu khung ghi chú sản phẩm');
  assert.ok(html.includes('restoreRecentOrdersFromGoogleSheet(50)') && html.includes('restoreAllDataFromGoogleSheet()'), 'Thiếu nút đồng bộ 50 đơn hoặc nút toàn bộ');
  assert.ok(css.includes('.inv-table .col-amt { width: 88px;'), 'Chưa nới rộng cột Thành tiền K80');
  assert.ok(css.includes('.invoice-card.paper-k57 .inv-table .col-amt { width: 74px;'), 'Chưa nới rộng cột Thành tiền K57');
});


runTest('Đăng xuất Google Sheet xóa cấu hình Sheet, hàng đợi gửi bù và dọn sạch dữ liệu cục bộ', async () => {
  AppGSheet.setAccountScope('uid_logout_test');
  AppGSheet.saveScopedConfig({
    enabled: true,
    webAppUrl: 'https://script.google.com/macros/s/LOGOUT/exec',
    secretToken: 'TOKEN_L',
    sheetName: 'ShopLogout'
  });
  AppStore.upsertCustomer('0909111222', 'Khách Test');
  await AppGSheet.logoutGoogleSheet(true, true);
  assert.strictEqual(AppGSheet.getConfig().enabled, false);
  assert.strictEqual(AppGSheet.getConfig().webAppUrl, '');
  assert.strictEqual(AppGSheet.getPendingCount(), 0);
  assert.strictEqual(Object.keys(AppStore.getCustomers()).length, 0);
  AppGSheet.setAccountScope('offline');
});

runTest('Ghi chú công khai nằm trong mục 4 Thanh toán, có nút Đăng xuất Sheet/Tất cả và nút Bot cố định góc dưới phải', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const botJs = fs.readFileSync(path.join(__dirname, '..', 'js', 'chatbot.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'css', 'style.css'), 'utf8');
  const sec4Idx = html.indexOf('4. Thanh toán & Hoàn tất');
  const pubNoteIdx = html.indexOf('id="inpPublicNote"');
  assert.ok(sec4Idx > 0 && pubNoteIdx > sec4Idx, 'inpPublicNote phải nằm trong mục 4 Thanh toán & Hoàn tất');
  assert.ok(html.includes('onclick="logoutGoogleSheet()"'), 'Thiếu nút đăng xuất Google Sheet');
  assert.ok(html.includes('onclick="handleLogoutAll()"'), 'Thiếu nút đăng xuất tất cả (FB + Sheet)');
  assert.ok(!botJs.includes('initDraggableFab') && !botJs.includes('fabWasDragged'), 'Nút bot phải cố định, không còn logic kéo thả');
  assert.ok(css.includes('.chatbot-fab') && css.includes('right: 18px;') && css.includes('bottom: 18px;'), 'CSS .chatbot-fab phải cố định góc dưới phải');
});

console.log(`\n=== TỔNG KẾT: ${passed} PASS / ${failed} FAIL ===`);
  if (failed > 0) process.exit(1);
})();
