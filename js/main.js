/**
 * main.js - Điểm khởi chạy ứng dụng, gắn toàn bộ global handlers cho các nút trên UI
 * và điều phối khởi tạo Store -> POS -> Cloud.
 */
(function (global) {
  'use strict';

  function bindGlobalFunctions() {
    const POS = global.AppPOS;
    const HD = global.AppHistoryDebt;
    const CS = global.AppCRMSettings;
    const Cloud = global.AppCloud;
    const Bot = global.AppBot;

    // Expose chuẩn theo tên hàm đã chốt trong đặc tả
    Object.assign(global, {
      // Khu vực Thông tin đơn hàng & POS
      openHistoryModal: HD.openHistoryModal,
      openDebtModal: HD.openDebtModal,
      openSettings: CS.openSettings,
      cancelEditMode: POS.cancelEditMode,
      applyCreditToOrder: POS.applyCreditToOrder,
      clearCreditManual: POS.clearCreditManual,
      renderAll: POS.renderAll,
      onCustomerPhoneInput: POS.onCustomerPhoneInput,
      onCustomerNameInput: POS.onCustomerNameInput,
      selectCustomerSuggestion: POS.selectCustomerSuggestion,

      // Khu vực Chọn sản phẩm & Giỏ hàng
      onCategoryChange: POS.onCategoryChange,
      onProductChange: POS.onProductChange,
      onPriceChange: POS.onPriceChange,
      updateStockHint: POS.updateStockHint,
      renderCardInputs: POS.renderCardInputs,
      toggleBulk: POS.toggleBulk,
      processBulkData: POS.processBulkData,
      toggleNewItemNoteBox: POS.toggleNewItemNoteBox,
      toggleCartItemNote: POS.toggleCartItemNote,
      updateCartItemNote: POS.updateCartItemNote,
      addToCart: POS.addToCart,
      copyCartCodes: POS.copyCartCodes,
      resetCart: POS.resetCart,
      removeItem: POS.removeItem,

      // Thanh toán & In
      setPayment: POS.setPayment,
      selectBank: POS.selectBank,
      setPaymentStatus: POS.setPaymentStatus,
      confirmOrder: POS.confirmOrder,
      startNewOrderClean: POS.startNewOrderClean,
      printOfficial: POS.printOfficial,
      printProvisional: POS.printProvisional,
      downloadInvoiceImage: POS.downloadInvoiceImage,
      shareInvoiceImage: POS.shareInvoiceImage,
      shareProvisionalImage: POS.shareProvisionalImage,
      saveEditedOrder: POS.saveEditedOrder,

      // Modal Sổ nợ
      closeModal: HD.closeModal,
      switchDebtTab: HD.switchDebtTab,
      renderDebtModal: HD.renderDebtModal,
      exportDebtToExcel: HD.exportDebtToExcel,
      viewDebtInvoice: HD.viewDebtInvoice,
      payDebt: HD.payDebt,
      deleteDebt: HD.deleteDebt,
      viewCreditCustomer: HD.viewCreditCustomer,
      refundCreditCustomer: HD.refundCreditCustomer,
      deleteCreditCustomer: HD.deleteCreditCustomer,

      // Modal Lịch sử & Chi tiết hóa đơn
      loadHistory: HD.loadHistory,
      deleteSelectedHistory: HD.deleteSelectedHistory,
      exportHistoryToExcel: HD.exportHistoryToExcel,
      downloadCloudHistoryJSONL: Bot.downloadCloudHistoryJSONL,
      toggleAllHist: HD.toggleAllHist,
      viewHistoryDetail: HD.viewHistoryDetail,
      restoreHistory: HD.restoreHistory,
      deleteHistoryItem: HD.deleteHistoryItem,
      printHistoryDetail: HD.printHistoryDetail,
      downloadHistoryDetail: HD.downloadHistoryDetail,
      shareHistoryDetail: HD.shareHistoryDetail,
      copyHistoryDetailCodes: HD.copyHistoryDetailCodes,

      // Modal Cài đặt 5 tab
      switchSettingTab: CS.switchSettingTab,
      saveGlobalSettings: CS.saveGlobalSettings,
      selectCategory: CS.selectCategory,
      selectProduct: CS.selectProduct,
      addCategory: CS.addCategory,
      editCategoryName: CS.editCategoryName,
      deleteCategory: CS.deleteCategory,
      addProduct: CS.addProduct,
      editProductName: CS.editProductName,
      deleteProduct: CS.deleteProduct,
      addPrice: CS.addPrice,
      updateDraftPrice: CS.updateDraftPrice,
      deletePrice: CS.deletePrice,
      saveCatalogSettings: CS.saveCatalogSettings,
      importToInventory: CS.importToInventory,
      clearStock: CS.clearStock,
      syncCustomersFromHistory: CS.syncCustomersFromHistory,
      addNewCustomer: CS.addNewCustomer,
      renderCustomerSettingsTable: CS.renderCustomerSettingsTable,
      openCRM: CS.openCRM,

      // Tab Dữ liệu & Cloud
      saveFirebaseConfigUI: CS.saveFirebaseConfigUI,
      saveGoogleSheetConfigUI: CS.saveGoogleSheetConfigUI,
      testGoogleSheetConnectionUI: CS.testGoogleSheetConnectionUI,
      syncAllOrdersToGoogleSheet: () => global.AppGSheet && global.AppGSheet.syncAllOrdersToGoogleSheet(),
      restoreAllDataFromGoogleSheet: () => global.AppGSheet && global.AppGSheet.restoreAllDataFromGoogleSheet(),
      restoreRecentOrdersFromGoogleSheet: (limit) => global.AppGSheet && global.AppGSheet.restoreRecentOrdersFromGoogleSheet(limit || 50),
      logoutGoogleSheet: () => global.AppGSheet && global.AppGSheet.logoutGoogleSheet(),
      flushGoogleSheetQueueUI: () => global.AppGSheet && global.AppGSheet.flushPendingQueue(true),
      exportEncryptedConnectionBundle: CS.exportEncryptedConnectionBundle,
      importEncryptedConnectionBundle: CS.importEncryptedConnectionBundle,
      migrateOldDataToCloud: Cloud.migrateOldDataToCloud,
      manualSyncToCloud: Cloud.manualSyncToCloud,
      loadAllDataFromCloud: Cloud.loadAllDataFromCloud,
      downloadAllFromCloud: Cloud.downloadAllFromCloud,
      restoreBackupToCloud: CS.restoreBackupToCloud,
      backupDataJSONL: CS.backupDataJSONL,
      triggerRestoreJSONL: CS.triggerRestoreJSONL,
      exportShopConfig: CS.exportShopConfig,
      importShopConfig: CS.importShopConfig,
      exportCatalog: CS.exportCatalog,
      importCatalog: CS.importCatalog,
      exportCustomersExcel: CS.exportCustomersExcel,
      importCustomersExcel: CS.importCustomersExcel,
      triggerImportExcel: CS.triggerImportExcel,
      importFromExcel: CS.importFromExcel,
      exportHistoryJSONL: CS.exportHistoryJSONL,
      triggerImportHistoryJSONL: CS.triggerImportHistoryJSONL,

      // Modal CRM
      openDebtFromCRM: CS.openDebtFromCRM,
      generateCRMDebtQR: CS.generateCRMDebtQR,
      topUpWalletCRM: CS.topUpWalletCRM,
      clearWalletCRM: CS.clearWalletCRM,
      payDebtFromCRM: CS.payDebtFromCRM,
      deleteCurrentCustomer: CS.deleteCurrentCustomer,
      saveCRMDetails: CS.saveCRMDetails,
      renderCRMHistory: CS.renderCRMHistory,
      exportCurrentCustomerHistory: CS.exportCurrentCustomerHistory,

      // Auth
      showAuthModal: Cloud.showAuthModal,
      enterOfflineMode: Cloud.enterOfflineMode,
      handleLogin: Cloud.handleLogin,
      handleSignUp: Cloud.handleSignUp,
      handleForgotPassword: Cloud.handleForgotPassword,
      handleChangePassword: Cloud.handleChangePassword,
      handleSendResetForCurrentUser: Cloud.handleSendResetForCurrentUser,
      handleLogout: Cloud.handleLogout,
      handleLogoutAll: Cloud.handleLogoutAll,

      // Chatbot BÁO MINI
      toggleChatWindow: Bot.toggleChatWindow,
      showMainMenu: Bot.showMainMenu,
      sendUserMessage: Bot.sendUserMessage,
      askOrder: Bot.askOrder,
      askCustomer: Bot.askCustomer,
      askHistory: Bot.askHistory,
      askDebt: Bot.askDebt,
      askCustomerDebt: Bot.askCustomerDebt,
      showDailyStats: Bot.showDailyStats,
      showProductList: Bot.showProductList,
      askSheetQuery: Bot.askSheetQuery,
      querySheetMoreHistory: Bot.querySheetMoreHistory,
      querySheetByYear: Bot.querySheetByYear,
      copyDebtReminder: Bot.copyDebtReminder
    });

    global.AppUI = {
      openProgress: CS.openProgress,
      updateProgress: CS.updateProgress,
      refreshAllViews: () => {
        POS.populateCatalogDropdowns();
        POS.renderCustomerAlerts();
        POS.renderAll();
      }
    };
  }

  function setupKeyboardAndFileInputs() {
    // Phím Enter trong khu vực chọn sản phẩm -> Thêm vào đơn
    const prodSection = document.getElementById('productEntrySection');
    if (prodSection) {
      prodSection.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
          e.preventDefault();
          global.AppPOS.addToCart();
        }
      });
    }

    // Phím Enter trong ô chat Báo Mini
    const chatInp = document.getElementById('chatInput');
    if (chatInp) {
      chatInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          global.AppBot.sendUserMessage();
        }
      });
    }

    // Input ẩn khôi phục JSONL (Chunked 5MB)
    const jsonlInp = document.getElementById('fileRestoreJSONL');
    if (jsonlInp) {
      jsonlInp.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        const pushCloud = jsonlInp.dataset.pushCloud === '1';
        if (file) global.AppCRMSettings.restoreDataJSONL(file, pushCloud);
      });
    }
  }

  async function bootstrap() {
    bindGlobalFunctions();
    setupKeyboardAndFileInputs();

    await global.AppStore.init();

    // Khởi tạo POS
    const POS = global.AppPOS;
    POS.populateCatalogDropdowns();
    POS.startNewOrderClean(true);

    // Khởi tạo Firebase (tự động chuyển Offline nếu chưa nhập API Key)
    global.AppCloud.initFirebase();
    if (global.AppGSheet && global.AppGSheet.updateTopbarStatus) global.AppGSheet.updateTopbarStatus();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})(typeof window !== 'undefined' ? window : globalThis);
