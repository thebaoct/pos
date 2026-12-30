/**
 * firebase-sync.js - Đồng bộ Firebase Auth + Cloud Firestore v9 (compat).
 * Lắng nghe sự kiện từ AppStore (không override hàm gốc), tách document Inventory/{skuKey}
 * và CustomerCredits/{phone} để tránh ghi đè khi bán nhiều thiết bị, chia batch 300 lệnh.
 */
(function (global) {
  'use strict';

  const Store = global.AppStore;
  const CFG = global.AppConfig;
  const Media = global.AppMedia;
  const Schema = global.AppSchema;

  let fbApp = null;
  let auth = null;
  let db = null;
  let currentUser = null;
  let isOfflineMode = false;
  let remoteApplyDepth = 0;

  function isApplyingRemote() {
    return remoteApplyDepth > 0;
  }

  function setSheetSuppress(flag) {
    if (global.AppGSheet && global.AppGSheet.setSuppressSync) {
      global.AppGSheet.setSuppressSync(flag);
    }
  }

  function setSheetAccountScope(uid) {
    if (global.AppGSheet && global.AppGSheet.setAccountScope) {
      global.AppGSheet.setAccountScope(uid || 'offline');
    }
  }

  const LOGIN_GUARD_KEY = 'thebao_login_guard_v1';
  const LAST_UID_KEY = 'thebao_last_uid_v1';

  function getUserRoot() {
    if (!db || !currentUser) return null;
    return db.collection('UserData').doc(currentUser.uid);
  }

  function isCloudReady() {
    return Boolean(db && currentUser && !isOfflineMode);
  }

  function getLoginGuardState() {
    try {
      const raw = localStorage.getItem(LOGIN_GUARD_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return { fails: 0, lockUntil: 0, penaltySec: 120 };
  }

  function saveLoginGuardState(s) {
    try {
      localStorage.setItem(LOGIN_GUARD_KEY, JSON.stringify(s));
    } catch (e) {}
  }

  function resetLoginGuard() {
    saveLoginGuardState({ fails: 0, lockUntil: 0, penaltySec: 120 });
  }

  function recordLoginFailure() {
    const g = getLoginGuardState();
    g.fails = (g.fails || 0) + 1;
    if (g.fails >= 5) {
      const penalty = g.penaltySec || 120;
      g.lockUntil = Date.now() + penalty * 1000;
      g.fails = 0;
      g.penaltySec = penalty + 60;
    }
    saveLoginGuardState(g);
    return g;
  }

  function getRemainingLockSeconds() {
    const g = getLoginGuardState();
    if (!g.lockUntil) return 0;
    const diff = Math.ceil((g.lockUntil - Date.now()) / 1000);
    return diff > 0 ? diff : 0;
  }

  function updateCloudStatusBadge(text, type) {
    const el = document.getElementById('cloudStatusBadge');
    if (!el) return;
    el.textContent = text;
    el.className = 'cloud-badge ' + (type || 'offline');
  }

  function initFirebase() {
    const fbCfg = Store.getFirebaseConfig();
    const hasConfig = Boolean(fbCfg && fbCfg.apiKey && fbCfg.projectId);

    if (typeof global.firebase === 'undefined' || !hasConfig) {
      isOfflineMode = true;
      setSheetAccountScope('offline');
      updateCloudStatusBadge('Offline (Chưa nối Firebase)', 'offline');
      hideAuthModal();
      return false;
    }

    try {
      if (!global.firebase.apps.length) {
        fbApp = global.firebase.initializeApp(fbCfg);
      } else {
        fbApp = global.firebase.app();
      }
      auth = global.firebase.auth();
      db = global.firebase.firestore();

      db.enablePersistence({ synchronizeTabs: true }).catch(err => {
        console.warn('Firestore persistence warning:', err && err.code);
      });

      auth.onAuthStateChanged(async (user) => {
        currentUser = user;
        if (user) {
          isOfflineMode = false;
          setSheetAccountScope(user.uid);
          hideAuthModal();
          updateCloudStatusBadge(`Cloud: ${user.email || user.uid.slice(0, 6)}`, 'online');
          const logoutBtn = document.getElementById('btnLogout');
          if (logoutBtn) logoutBtn.style.display = 'inline-flex';
          const loginBtn = document.getElementById('btnOpenLogin');
          if (loginBtn) loginBtn.style.display = 'none';

          const lastUid = localStorage.getItem(LAST_UID_KEY);
          const isAccountSwitched = Boolean(lastUid && lastUid !== user.uid);

          if (isAccountSwitched) {
            remoteApplyDepth++;
            setSheetSuppress(true);
            try {
              await Store.resetLocalDataForAccountSwitch();
              if (global.AppPOS && global.AppPOS.startNewOrderClean) {
                global.AppPOS.startNewOrderClean(true);
              }
            } finally {
              setSheetSuppress(false);
              remoteApplyDepth = Math.max(0, remoteApplyDepth - 1);
            }
          }

          localStorage.setItem(LAST_UID_KEY, user.uid);

          if (isAccountSwitched || Store.getActiveHistory().length === 0) {
            // Tài khoản mới đăng nhập hoặc vừa đổi tài khoản: tải thông tin cửa hàng + 50 đơn gần nhất từ Cloud (nếu có)
            await loadAllDataFromCloud(50, true);
          } else {
            await loadConfigsFromCloud();
          }
          if (global.AppUI && global.AppUI.refreshAllViews) {
            global.AppUI.refreshAllViews();
          }
        } else {
          const logoutBtn = document.getElementById('btnLogout');
          if (logoutBtn) logoutBtn.style.display = 'none';
          const loginBtn = document.getElementById('btnOpenLogin');
          if (loginBtn) loginBtn.style.display = 'inline-flex';
          setSheetAccountScope('offline');
          if (localStorage.getItem('thebao_prefer_offline') === '1') {
            isOfflineMode = true;
            updateCloudStatusBadge('Chế độ Offline', 'offline');
            hideAuthModal();
          } else {
            updateCloudStatusBadge('Chưa đăng nhập', 'warn');
            showAuthModal();
          }
        }
      });

      return true;
    } catch (err) {
      console.error('Lỗi khởi tạo Firebase:', err);
      isOfflineMode = true;
      updateCloudStatusBadge('Offline (Lỗi Firebase Config)', 'offline');
      hideAuthModal();
      return false;
    }
  }

  function showAuthModal() {
    const m = document.getElementById('authModal');
    if (m) m.classList.add('open');
  }

  function hideAuthModal() {
    const m = document.getElementById('authModal');
    if (m) m.classList.remove('open');
  }

  function enterOfflineMode() {
    isOfflineMode = true;
    localStorage.setItem('thebao_prefer_offline', '1');
    setSheetAccountScope('offline');
    hideAuthModal();
    updateCloudStatusBadge('Chế độ Offline', 'offline');
  }

  async function handleLogin() {
    const errEl = document.getElementById('authErrorMsg');
    if (errEl) errEl.textContent = '';

    const lockSec = getRemainingLockSeconds();
    if (lockSec > 0) {
      if (errEl) errEl.textContent = `Bạn đã nhập sai quá 5 lần. Vui lòng thử lại sau ${lockSec} giây.`;
      return;
    }

    if (!auth) {
      if (errEl) errEl.textContent = 'Chưa cấu hình Firebase API Key. Hãy dùng chế độ Offline hoặc nhập cấu hình trong Cài đặt → Dữ liệu.';
      return;
    }

    const email = (document.getElementById('authEmail')?.value || '').trim();
    const pass = document.getElementById('authPassword')?.value || '';
    if (!email || !pass) {
      if (errEl) errEl.textContent = 'Vui lòng nhập đầy đủ Email và Mật khẩu.';
      return;
    }

    try {
      localStorage.removeItem('thebao_prefer_offline');
      await auth.signInWithEmailAndPassword(email, pass);
      resetLoginGuard();
    } catch (err) {
      const g = recordLoginFailure();
      const rem = getRemainingLockSeconds();
      if (rem > 0) {
        if (errEl) errEl.textContent = `Sai 5 lần liên tiếp! Tạm khóa đăng nhập trong ${rem} giây.`;
      } else {
        if (errEl) errEl.textContent = `Đăng nhập thất bại (${g.fails}/5): ${err.message || err.code}`;
      }
    }
  }

  async function handleSignUp() {
    const errEl = document.getElementById('authErrorMsg');
    if (errEl) errEl.textContent = '';
    if (!auth) {
      if (errEl) errEl.textContent = 'Chưa cấu hình Firebase API Key.';
      return;
    }
    const email = (document.getElementById('authEmail')?.value || '').trim();
    const pass = document.getElementById('authPassword')?.value || '';
    if (!email || pass.length < 6) {
      if (errEl) errEl.textContent = 'Email hợp lệ và mật khẩu tối thiểu 6 ký tự.';
      return;
    }
    try {
      localStorage.removeItem('thebao_prefer_offline');
      await auth.createUserWithEmailAndPassword(email, pass);
      resetLoginGuard();
    } catch (err) {
      if (errEl) errEl.textContent = `Đăng ký thất bại: ${err.message || err.code}`;
    }
  }

  function formatFirebaseAuthError(err) {
    const code = (err && err.code) || '';
    if (code === 'auth/invalid-email') return 'Địa chỉ email không hợp lệ.';
    if (code === 'auth/user-not-found') return 'Không tìm thấy tài khoản nào với email này.';
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') return 'Mật khẩu hiện tại không chính xác.';
    if (code === 'auth/weak-password') return 'Mật khẩu mới quá yếu (tối thiểu 6 ký tự).';
    if (code === 'auth/too-many-requests') return 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.';
    if (code === 'auth/requires-recent-login') return 'Phiên đăng nhập đã cũ. Vui lòng đăng xuất rồi đăng nhập lại để đổi mật khẩu.';
    return (err && err.message) || code || 'Lỗi không xác định.';
  }

  async function handleForgotPassword() {
    const errEl = document.getElementById('authErrorMsg');
    const okEl = document.getElementById('authStatusMsg');
    if (errEl) errEl.textContent = '';
    if (okEl) okEl.textContent = '';

    if (!auth) {
      if (errEl) errEl.textContent = 'Chưa cấu hình Firebase API Key. Hãy cấu hình trong Cài đặt → Dữ liệu.';
      return;
    }

    const email = (document.getElementById('authEmail')?.value || '').trim();
    if (!email || !email.includes('@')) {
      if (errEl) errEl.textContent = 'Vui lòng nhập Email (Gmail) đã đăng ký vào ô Email phía trên trước khi bấm Quên mật khẩu.';
      return;
    }

    try {
      auth.languageCode = 'vi';
      await auth.sendPasswordResetEmail(email);
      if (okEl) {
        okEl.textContent = `✅ Đã gửi email đặt lại mật khẩu tới ${email}. Hãy mở Gmail (kiểm tra cả mục Spam) và bấm vào liên kết xác minh để đặt mật khẩu mới.`;
      }
    } catch (err) {
      if (errEl) errEl.textContent = `Không gửi được email khôi phục: ${formatFirebaseAuthError(err)}`;
    }
  }

  async function handleChangePassword() {
    const msgEl = document.getElementById('cpStatusMsg');
    const setMsg = (txt, isErr) => {
      if (!msgEl) return;
      msgEl.textContent = txt;
      msgEl.className = isErr ? 'text-red' : 'text-green';
    };
    setMsg('', false);

    if (!auth || !currentUser || !currentUser.email) {
      setMsg('Bạn cần đăng nhập tài khoản Cloud (Firebase) để đổi mật khẩu.', true);
      return;
    }

    const curPass = document.getElementById('cpCurrentPass')?.value || '';
    const newPass = document.getElementById('cpNewPass')?.value || '';
    const confirmPass = document.getElementById('cpConfirmPass')?.value || '';

    if (!curPass || !newPass || !confirmPass) {
      setMsg('Vui lòng nhập đầy đủ Mật khẩu hiện tại, Mật khẩu mới và Xác nhận mật khẩu.', true);
      return;
    }
    if (newPass.length < 6) {
      setMsg('Mật khẩu mới phải có tối thiểu 6 ký tự.', true);
      return;
    }
    if (newPass !== confirmPass) {
      setMsg('Mật khẩu xác nhận không khớp với mật khẩu mới.', true);
      return;
    }
    if (newPass === curPass) {
      setMsg('Mật khẩu mới phải khác mật khẩu hiện tại.', true);
      return;
    }

    try {
      const cred = global.firebase.auth.EmailAuthProvider.credential(currentUser.email, curPass);
      await currentUser.reauthenticateWithCredential(cred);
      await currentUser.updatePassword(newPass);
      if (document.getElementById('cpCurrentPass')) document.getElementById('cpCurrentPass').value = '';
      if (document.getElementById('cpNewPass')) document.getElementById('cpNewPass').value = '';
      if (document.getElementById('cpConfirmPass')) document.getElementById('cpConfirmPass').value = '';
      setMsg('✅ Đổi mật khẩu thành công! Mật khẩu mới có hiệu lực ngay lập tức.', false);
    } catch (err) {
      setMsg(`Đổi mật khẩu thất bại: ${formatFirebaseAuthError(err)}`, true);
    }
  }

  async function handleSendResetForCurrentUser() {
    const msgEl = document.getElementById('cpStatusMsg');
    const setMsg = (txt, isErr) => {
      if (!msgEl) return;
      msgEl.textContent = txt;
      msgEl.className = isErr ? 'text-red' : 'text-green';
    };
    setMsg('', false);

    if (!auth || !currentUser || !currentUser.email) {
      setMsg('Bạn đang ở chế độ Offline. Hãy đăng nhập hoặc dùng mục Quên mật khẩu ở màn hình đăng nhập.', true);
      return;
    }
    try {
      auth.languageCode = 'vi';
      await auth.sendPasswordResetEmail(currentUser.email);
      setMsg(`✅ Đã gửi liên kết đặt lại mật khẩu tới Gmail ${currentUser.email} (kiểm tra cả hộp thư Spam).`, false);
    } catch (err) {
      setMsg(`Không gửi được email đặt lại mật khẩu: ${formatFirebaseAuthError(err)}`, true);
    }
  }

  async function handleLogout() {
    if (!confirm('Bạn có chắc muốn đăng xuất khỏi Firebase?\n(Dữ liệu cửa hàng hiện tại trên máy sẽ được xóa sạch để tránh lẫn khi đăng nhập tài khoản khác; dữ liệu trên Cloud vẫn được giữ nguyên.)')) return;
    localStorage.removeItem('thebao_prefer_offline');
    localStorage.removeItem(LAST_UID_KEY);
    if (global.AppGSheet && global.AppGSheet.clearPendingQueueForCurrentScope) {
      global.AppGSheet.clearPendingQueueForCurrentScope();
    }
    remoteApplyDepth++;
    setSheetSuppress(true);
    try {
      await Store.resetLocalDataForAccountSwitch();
      setSheetAccountScope('offline');
      if (auth) {
        await auth.signOut();
      }
    } finally {
      setSheetSuppress(false);
      remoteApplyDepth = Math.max(0, remoteApplyDepth - 1);
    }
    location.reload();
  }


  async function handleLogoutAll() {
    if (!confirm('Đăng xuất TẤT CẢ (Firebase + Google Sheet) và xóa sạch dữ liệu cửa hàng hiện tại trên máy rồi tải lại trang?\n(Dữ liệu trên Firebase Cloud và Google Sheet vẫn được giữ nguyên. Phiên mới sẽ sạch 100% để đăng nhập tài khoản khác không bị lỗi.)')) {
      return;
    }
    localStorage.removeItem('thebao_prefer_offline');
    localStorage.removeItem(LAST_UID_KEY);
    remoteApplyDepth++;
    setSheetSuppress(true);
    try {
      if (global.AppGSheet && global.AppGSheet.logoutGoogleSheet) {
        await global.AppGSheet.logoutGoogleSheet(true, true);
      } else {
        await Store.resetLocalDataForAccountSwitch();
      }
      setSheetAccountScope('offline');
      if (auth) {
        await auth.signOut();
      }
    } finally {
      setSheetSuppress(false);
      remoteApplyDepth = Math.max(0, remoteApplyDepth - 1);
    }
    location.reload();
  }

  // ==================== FIRESTORE PATH HELPERS ====================
  function getTreeOrderRef(root, orderId, dateStr) {
    const parts = String(dateStr || '2026-01-01').split('-');
    const yyyy = parts[0] || '2026';
    const mm = parts[1] || '01';
    const dd = parts[2] || '01';
    return root
      .collection('Invoices_Tree').doc(yyyy)
      .collection('Months').doc(mm)
      .collection('Days').doc(dd)
      .collection('DailyInvoices').doc(orderId);
  }

  function safeDocId(key) {
    return String(key || 'unknown').replace(/[\/#?\[\]*]/g, '_');
  }

  // ==================== REALTIME AUTO SYNC LISTENERS ====================
  function bindStoreEvents() {
    Store.on('storeConfig:saved', (cfg) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      getUserRoot().collection('Configs').doc('StoreConfig').set(cfg, { merge: true }).catch(console.warn);
    });

    Store.on('catalog:saved', (catalog) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      getUserRoot().collection('Configs').doc('ProductCatalog').set({ items: catalog }, { merge: true }).catch(console.warn);
    });

    // Tách từng SKU thành 1 document trong Inventory/{skuKey} tránh ghi đè đa thiết bị
    Store.on('inventory:updated', ({ skuKey, list }) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const docRef = getUserRoot().collection('Inventory').doc(safeDocId(skuKey));
      if (!list || list.length === 0) {
        docRef.delete().catch(console.warn);
      } else {
        docRef.set({ skuKey, cards: list, updatedAt: Date.now() }, { merge: true }).catch(console.warn);
      }
    });

    Store.on('customer:saved', (customer) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      getUserRoot().collection('Customers').doc(safeDocId(customer.phone)).set(customer, { merge: true }).catch(console.warn);
    });

    Store.on('customers:bulkSaved', (list) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      syncAllCustomersToCloud(list).catch(console.warn);
    });

    Store.on('customer:migrated', ({ oldPhone, newPhone, customer }) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const root = getUserRoot();
      root.collection('Customers').doc(safeDocId(oldPhone)).delete().catch(console.warn);
      root.collection('Customers').doc(safeDocId(newPhone)).set(customer, { merge: true }).catch(console.warn);
      root.collection('CustomerCredits').doc(safeDocId(oldPhone)).delete().catch(console.warn);
      const bal = Store.getCustomerCredit(newPhone);
      if (bal > 0) {
        root.collection('CustomerCredits').doc(safeDocId(newPhone)).set({ phone: newPhone, balance: bal }, { merge: true }).catch(console.warn);
      }
    });

    Store.on('customer:deleted', (summary) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      deleteCustomerFromCloud(summary).catch(console.warn);
    });

    // Tách từng khách hàng thành 1 document trong CustomerCredits/{phone}
    Store.on('credit:updated', ({ phone, balance, log }) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const root = getUserRoot();
      const ref = root.collection('CustomerCredits').doc(safeDocId(phone));
      if (balance <= 0) {
        ref.delete().catch(console.warn);
      } else {
        ref.set({ phone, balance, updatedAt: Date.now() }, { merge: true }).catch(console.warn);
      }
      if (log) {
        root.collection('CreditLogs').doc(safeDocId(log.id)).set(log, { merge: true }).catch(console.warn);
      }
    });

    Store.on('order:saved', (order) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const root = getUserRoot();
      const payload = Schema ? Schema.serializeOrderForCloud(order) : order;
      root.collection('Invoices').doc(safeDocId(order.id)).set(payload, { merge: true }).catch(console.warn);
      getTreeOrderRef(root, safeDocId(order.id), order.date).set(payload, { merge: true }).catch(console.warn);
    });

    Store.on('order:deleted', ({ id, date }) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const root = getUserRoot();
      root.collection('Invoices').doc(safeDocId(id)).delete().catch(console.warn);
      getTreeOrderRef(root, safeDocId(id), date).delete().catch(console.warn);
    });

    Store.on('debt:saved', (debt) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      const payload = Schema ? Schema.serializeDebtForCloud(debt) : debt;
      getUserRoot().collection('Debts').doc(safeDocId(debt.id)).set(payload, { merge: true }).catch(console.warn);
    });

    Store.on('debt:deleted', (debt) => {
      if (isApplyingRemote() || !isCloudReady()) return;
      getUserRoot().collection('Debts').doc(safeDocId(debt.id)).delete().catch(console.warn);
    });
  }

  // ==================== BATCH HELPERS (MAX 300 OPS/BATCH) ====================
  async function commitOpsInBatches(ops, onProgress) {
    const batchSize = CFG.FIRESTORE_BATCH_LIMIT || 300;
    const total = ops.length;
    for (let i = 0; i < total; i += batchSize) {
      const slice = ops.slice(i, i + batchSize);
      const batch = db.batch();
      for (const op of slice) {
        if (op.type === 'delete') {
          batch.delete(op.ref);
        } else {
          batch.set(op.ref, op.data, { merge: true });
        }
      }
      await batch.commit();
      if (onProgress) onProgress(Math.min(i + slice.length, total), total);
    }
  }

  async function syncAllCustomersToCloud(customList) {
    if (!isCloudReady()) return;
    const root = getUserRoot();
    const list = customList || Object.values(Store.getCustomers());
    const ops = list.map(c => ({
      type: 'set',
      ref: root.collection('Customers').doc(safeDocId(c.phone)),
      data: c
    }));
    await commitOpsInBatches(ops);
  }

  async function deleteCustomerFromCloud({ phone, deletedOrderMeta, deletedDebtIds }) {
    if (!isCloudReady()) return;
    const root = getUserRoot();
    const ops = [
      { type: 'delete', ref: root.collection('Customers').doc(safeDocId(phone)) },
      { type: 'delete', ref: root.collection('CustomerCredits').doc(safeDocId(phone)) }
    ];
    for (const o of (deletedOrderMeta || [])) {
      ops.push({ type: 'delete', ref: root.collection('Invoices').doc(safeDocId(o.id)) });
      ops.push({ type: 'delete', ref: getTreeOrderRef(root, safeDocId(o.id), o.date) });
    }
    for (const did of (deletedDebtIds || [])) {
      ops.push({ type: 'delete', ref: root.collection('Debts').doc(safeDocId(did)) });
    }
    await commitOpsInBatches(ops);
  }

  // ==================== CLOUD LOAD & MIGRATE ====================
  async function loadConfigsFromCloud() {
    if (!isCloudReady()) return;
    const root = getUserRoot();
    remoteApplyDepth++;
    setSheetSuppress(true);
    try {
      const [cfgSnap, catSnap, invSnap, credSnap, legacyInvSnap, legacyCredSnap] = await Promise.all([
        root.collection('Configs').doc('StoreConfig').get(),
        root.collection('Configs').doc('ProductCatalog').get(),
        root.collection('Inventory').get(),
        root.collection('CustomerCredits').get(),
        root.collection('Configs').doc('Inventory').get(),
        root.collection('Configs').doc('CustomerCredits').get()
      ]);

      if (cfgSnap.exists) Store.saveStoreConfig(cfgSnap.data());
      if (catSnap.exists) {
        const catData = catSnap.data();
        const catArr = Array.isArray(catData.items) ? catData.items : (Array.isArray(catData.list) ? catData.list : null);
        if (catArr) Store.saveCatalog(catArr);
      }

      if (!invSnap.empty) {
        const invObj = {};
        invSnap.forEach(doc => {
          const d = doc.data();
          if (d && d.skuKey && Array.isArray(d.cards)) invObj[d.skuKey] = d.cards;
        });
        Store.replaceInventory(invObj);
      } else if (legacyInvSnap.exists) {
        // Fallback đọc kho thẻ từ Configs/Inventory của tool cũ
        Store.replaceInventory(legacyInvSnap.data());
      }

      if (!credSnap.empty) {
        const credObj = {};
        credSnap.forEach(doc => {
          const d = doc.data();
          if (d && d.phone && d.balance > 0) credObj[d.phone] = d.balance;
        });
        Store.replaceCustomerCredits(credObj);
      } else if (legacyCredSnap.exists) {
        // Fallback đọc ví tiền thừa từ Configs/CustomerCredits của tool cũ
        Store.replaceCustomerCredits(legacyCredSnap.data());
      }
    } catch (e) {
      console.warn('Lỗi tải cấu hình Cloud:', e);
    } finally {
      setSheetSuppress(false);
      remoteApplyDepth = Math.max(0, remoteApplyDepth - 1);
    }
  }

  async function loadAllDataFromCloud(limitCount = 50, silent = false) {
    if (!isCloudReady()) {
      if (!silent) alert('Chưa đăng nhập Firebase Cloud.');
      return;
    }
    const root = getUserRoot();
    if (!silent && global.AppUI) global.AppUI.openProgress('Đang tải dữ liệu từ Cloud...', 15);
    remoteApplyDepth++;
    setSheetSuppress(true);
    try {
      await loadConfigsFromCloud();
      if (!silent && global.AppUI) global.AppUI.updateProgress(40, 'Đang tải Khách hàng & Sổ nợ...');

      const [custSnap, debtSnap, invSnap] = await Promise.all([
        root.collection('Customers').get(),
        root.collection('Debts').get(),
        root.collection('Invoices').orderBy('date', 'desc').limit(limitCount).get()
      ]);

      const customers = [];
      custSnap.forEach(d => customers.push({ phone: d.id, ...d.data() }));
      const debts = [];
      debtSnap.forEach(d => debts.push({ id: d.id, ...d.data() }));
      const orders = [];
      invSnap.forEach(d => orders.push({ id: d.id, ...d.data() }));

      Store.mergeCustomers(customers);
      Store.mergeDebts(debts);
      Store.mergeOrders(orders);
      Store.syncDebtStatusToHistory(false);

      if (!silent && global.AppUI) {
        global.AppUI.updateProgress(100, `Hoàn tất! Đã gộp ${orders.length} đơn, ${debts.length} công nợ, ${customers.length} khách.`);
      }
      if (global.AppUI && global.AppUI.refreshAllViews) global.AppUI.refreshAllViews();
    } catch (err) {
      console.error('Lỗi loadAllDataFromCloud:', err);
      if (!silent) alert('Lỗi tải dữ liệu từ Cloud: ' + err.message);
    } finally {
      setSheetSuppress(false);
      remoteApplyDepth = Math.max(0, remoteApplyDepth - 1);
    }
  }

  async function migrateOldDataToCloud() {
    if (!isCloudReady()) {
      alert('Vui lòng đăng nhập Firebase trước khi đồng bộ lên Cloud.');
      return;
    }
    const root = getUserRoot();
    const ops = [];

    ops.push({ type: 'set', ref: root.collection('Configs').doc('StoreConfig'), data: Store.getStoreConfig() });
    ops.push({ type: 'set', ref: root.collection('Configs').doc('ProductCatalog'), data: { items: Store.getCatalog() } });

    const inv = Store.getInventory();
    for (const [skuKey, cards] of Object.entries(inv)) {
      if (Array.isArray(cards) && cards.length > 0) {
        ops.push({ type: 'set', ref: root.collection('Inventory').doc(safeDocId(skuKey)), data: { skuKey, cards, updatedAt: Date.now() } });
      }
    }

    const credits = Store.getCustomerCredits();
    for (const [phone, balance] of Object.entries(credits)) {
      if (balance > 0) {
        ops.push({ type: 'set', ref: root.collection('CustomerCredits').doc(safeDocId(phone)), data: { phone, balance, updatedAt: Date.now() } });
      }
    }

    for (const c of Object.values(Store.getCustomers())) {
      ops.push({ type: 'set', ref: root.collection('Customers').doc(safeDocId(c.phone)), data: c });
    }

    for (const d of Store.getDebts()) {
      const dp = Schema ? Schema.serializeDebtForCloud(d) : d;
      ops.push({ type: 'set', ref: root.collection('Debts').doc(safeDocId(d.id)), data: dp });
    }

    for (const o of Store.getAllHistory()) {
      const op = Schema ? Schema.serializeOrderForCloud(o) : o;
      ops.push({ type: 'set', ref: root.collection('Invoices').doc(safeDocId(o.id)), data: op });
      ops.push({ type: 'set', ref: getTreeOrderRef(root, safeDocId(o.id), o.date), data: op });
    }

    if (global.AppUI) global.AppUI.openProgress(`Đang đồng bộ ${ops.length} mục lên Cloud...`, 5);
    try {
      await commitOpsInBatches(ops, (done, total) => {
        const pct = Math.round((done / Math.max(1, total)) * 100);
        if (global.AppUI) global.AppUI.updateProgress(pct, `Đã đồng bộ ${done}/${total} bản ghi...`);
      });
      if (global.AppUI) global.AppUI.updateProgress(100, `Đồng bộ thành công toàn bộ ${ops.length} bản ghi lên Cloud!`);
    } catch (err) {
      console.error('Lỗi migrateOldDataToCloud:', err);
      alert('Lỗi đồng bộ Cloud: ' + err.message);
    }
  }

  async function downloadCloudHistoryJSONL() {
    if (!isCloudReady()) {
      alert('Chưa đăng nhập Firebase Cloud.');
      return;
    }
    const root = getUserRoot();
    if (global.AppUI) global.AppUI.openProgress('Đang tải toàn bộ Invoices từ Firestore...', 20);
    try {
      const snap = await root.collection('Invoices').get();
      const lines = [];
      snap.forEach(doc => {
        lines.push(JSON.stringify({ _type: 'invoice', data: doc.data() }));
      });
      Media.downloadBlob(lines.join('\n'), `Cloud_Invoices_${global.AppCalc.getTodayISO()}.jsonl`, 'application/x-ndjson');
      if (global.AppUI) global.AppUI.updateProgress(100, `Đã tải ${lines.length} hóa đơn từ Cloud.`);
    } catch (err) {
      alert('Lỗi tải Backup Cloud: ' + err.message);
    }
  }

  async function downloadAllFromCloud() {
    if (!isCloudReady()) {
      alert('Chưa đăng nhập Firebase Cloud.');
      return;
    }
    const root = getUserRoot();
    if (global.AppUI) global.AppUI.openProgress('Đang kéo toàn bộ dữ liệu Cloud...', 15);
    try {
      const [cfg, cat, inv, cred, cust, debt, orders] = await Promise.all([
        root.collection('Configs').doc('StoreConfig').get(),
        root.collection('Configs').doc('ProductCatalog').get(),
        root.collection('Inventory').get(),
        root.collection('CustomerCredits').get(),
        root.collection('Customers').get(),
        root.collection('Debts').get(),
        root.collection('Invoices').get()
      ]);

      const lines = [];
      if (cfg.exists) lines.push(JSON.stringify({ _type: 'storeConfig', data: cfg.data() }));
      if (cat.exists) lines.push(JSON.stringify({ _type: 'productCatalog', data: cat.data().items || [] }));
      inv.forEach(d => lines.push(JSON.stringify({ _type: 'inventorySku', data: d.data() })));
      cred.forEach(d => lines.push(JSON.stringify({ _type: 'credit', data: d.data() })));
      cust.forEach(d => lines.push(JSON.stringify({ _type: 'customer', data: d.data() })));
      debt.forEach(d => lines.push(JSON.stringify({ _type: 'debt', data: d.data() })));
      orders.forEach(d => lines.push(JSON.stringify({ _type: 'invoice', data: d.data() })));

      Media.downloadBlob(lines.join('\n'), `Cloud_Full_Backup_${global.AppCalc.getTodayISO()}.jsonl`, 'application/x-ndjson');
      if (global.AppUI) global.AppUI.updateProgress(100, `Đã đóng gói ${lines.length} dòng dữ liệu Cloud.`);
    } catch (err) {
      alert('Lỗi tải Full Backup Cloud: ' + err.message);
    }
  }

  bindStoreEvents();

  global.AppCloud = {
    initFirebase,
    isCloudReady,
    showAuthModal,
    hideAuthModal,
    enterOfflineMode,
    handleLogin,
    handleSignUp,
    handleForgotPassword,
    handleChangePassword,
    handleSendResetForCurrentUser,
    handleLogout,
    handleLogoutAll,
    loadConfigsFromCloud,
    loadAllDataFromCloud,
    migrateOldDataToCloud,
    manualSyncToCloud: migrateOldDataToCloud,
    syncAllCustomersToCloud,
    downloadCloudHistoryJSONL,
    downloadAllFromCloud
  };
})(typeof window !== 'undefined' ? window : globalThis);
