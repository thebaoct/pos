/**
 * config.js - Cấu hình mặc định, mã BIN ngân hàng Việt Nam (VietQR/Napas),
 * danh mục sản phẩm mẫu và hằng số toàn cục.
 */
(function (global) {
  'use strict';

  const TRACKING_GEM_URL = 'https://gemini.google.com/gem/12mcKhrxsT76JdEKzA8dLaHZS94ZIHJFZ?usp=sharing';

  // Danh sách ngân hàng phổ biến tại Việt Nam kèm mã BIN (EMVCo/Napas) & shortName (VietQR/SePay)
  const VN_BANKS = [
    { code: 'MB', bin: '970422', name: 'MB Bank (Quân Đội)' },
    { code: 'VCB', bin: '970436', name: 'Vietcombank' },
    { code: 'TCB', bin: '970407', name: 'Techcombank' },
    { code: 'ACB', bin: '970416', name: 'ACB (Á Châu)' },
    { code: 'BIDV', bin: '970418', name: 'BIDV' },
    { code: 'ICB', bin: '970415', name: 'VietinBank' },
    { code: 'VPB', bin: '970432', name: 'VPBank' },
    { code: 'TPB', bin: '970423', name: 'TPBank' },
    { code: 'STB', bin: '970403', name: 'Sacombank' },
    { code: 'VBA', bin: '970405', name: 'Agribank' },
    { code: 'VIB', bin: '970441', name: 'VIB' },
    { code: 'SHB', bin: '970443', name: 'SHB' },
    { code: 'HDB', bin: '970437', name: 'HDBank' },
    { code: 'OCB', bin: '970448', name: 'OCB' },
    { code: 'MSB', bin: '970426', name: 'MSB' },
    { code: 'SEAB', bin: '970440', name: 'SeABank' },
    { code: 'EIB', bin: '970431', name: 'Eximbank' },
    { code: 'LPB', bin: '970449', name: 'LPBank' },
    { code: 'CAKE', bin: '546034', name: 'CAKE by VPBank' },
    { code: 'TIMO', bin: '963388', name: 'Timo by BVBank' }
  ];

  const DEFAULT_STORE_CONFIG = {
    shopName: 'THẾ BẢO CARD & POS',
    slogan: 'Uy tín - Nhanh chóng - Giá tốt nhất',
    hotline: '0900 000 000',
    address: 'Cần Thơ, Việt Nam',
    paperSize: 'K80', // 'K80' | 'K57'
    trackingQrUrl: TRACKING_GEM_URL,
    footerNote: '',
    banks: [
      { id: 1, bankId: 'MB', bin: '970422', accNum: '', accName: '', label: 'NH 1' },
      { id: 2, bankId: 'VCB', bin: '970436', accNum: '', accName: '', label: 'NH 2' },
      { id: 3, bankId: 'TCB', bin: '970407', accNum: '', accName: '', label: 'NH 3' }
    ]
  };

  const DEFAULT_PRODUCT_CATALOG = [
    {
      id: 'cat_game',
      name: 'Thẻ Game',
      products: [
        {
          id: 'prod_garena',
          name: 'Thẻ Garena',
          prices: [
            { face: 20000, sell: 20000, cost: 19200, surcharge: 0 },
            { face: 50000, sell: 50000, cost: 48000, surcharge: 0 },
            { face: 100000, sell: 100000, cost: 96000, surcharge: 0 },
            { face: 200000, sell: 200000, cost: 192000, surcharge: 0 },
            { face: 500000, sell: 500000, cost: 480000, surcharge: 0 }
          ]
        },
        {
          id: 'prod_zing',
          name: 'Thẻ Zing',
          prices: [
            { face: 20000, sell: 20000, cost: 19100, surcharge: 0 },
            { face: 50000, sell: 50000, cost: 47750, surcharge: 0 },
            { face: 100000, sell: 100000, cost: 95500, surcharge: 0 },
            { face: 200000, sell: 200000, cost: 191000, surcharge: 0 },
            { face: 500000, sell: 500000, cost: 477500, surcharge: 0 }
          ]
        }
      ]
    },
    {
      id: 'cat_telco',
      name: 'Thẻ Điện Thoại',
      products: [
        {
          id: 'prod_viettel',
          name: 'Viettel',
          prices: [
            { face: 10000, sell: 10000, cost: 9600, surcharge: 0 },
            { face: 20000, sell: 20000, cost: 19200, surcharge: 0 },
            { face: 50000, sell: 50000, cost: 48000, surcharge: 0 },
            { face: 100000, sell: 100000, cost: 96000, surcharge: 0 },
            { face: 200000, sell: 200000, cost: 192000, surcharge: 0 }
          ]
        },
        {
          id: 'prod_mobifone',
          name: 'Mobifone',
          prices: [
            { face: 20000, sell: 20000, cost: 19000, surcharge: 0 },
            { face: 50000, sell: 50000, cost: 47500, surcharge: 0 },
            { face: 100000, sell: 100000, cost: 95000, surcharge: 0 }
          ]
        },
        {
          id: 'prod_vinaphone',
          name: 'Vinaphone',
          prices: [
            { face: 20000, sell: 20000, cost: 19000, surcharge: 0 },
            { face: 50000, sell: 50000, cost: 47500, surcharge: 0 },
            { face: 100000, sell: 100000, cost: 95000, surcharge: 0 }
          ]
        }
      ]
    }
  ];

  // Khung cấu hình Firebase (người dùng có thể dán trực tiếp tại đây hoặc nhập trong Cài đặt -> Dữ liệu)
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: '',
    authDomain: 'thebaovn-1ce9d.firebaseapp.com',
    projectId: 'thebaovn-1ce9d',
    storageBucket: 'thebaovn-1ce9d.firebasestorage.app',
    messagingSenderId: '',
    appId: ''
  };

  const DEFAULT_GSHEET_CONFIG = {
    enabled: false,
    webAppUrl: '',
    secretToken: '',
    sheetName: 'HoaDon'
  };

  function getBankByCode(code) {
    const upper = String(code || '').trim().toUpperCase();
    return VN_BANKS.find(b => b.code === upper || b.bin === upper) || {
      code: upper || 'MB',
      bin: '970422',
      name: upper || 'MB Bank'
    };
  }

  const AppConfig = {
    TRACKING_GEM_URL,
    VN_BANKS,
    DEFAULT_STORE_CONFIG,
    DEFAULT_PRODUCT_CATALOG,
    DEFAULT_FIREBASE_CONFIG,
    DEFAULT_GSHEET_CONFIG,
    ACTIVE_HISTORY_LIMIT: 150,
    FIRESTORE_BATCH_LIMIT: 300,
    CHUNK_READ_BYTES: 5 * 1024 * 1024, // 5MB
    getBankByCode
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AppConfig;
  } else {
    global.AppConfig = AppConfig;
  }
})(typeof window !== 'undefined' ? window : globalThis);
