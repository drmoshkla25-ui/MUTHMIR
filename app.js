(function() {
  'use strict';

  var API_KEY = 'MOTHMER_PWA_API_URL';
  var SELECTED_LOGIN_ID = 'mohamed', CREDS = null, CURRENT_USER = null, APP = null, ADMIN_DASH = null;
  var REPS_LIST = ['محمد حمدي', 'أحمد حسني'], activeTab = 'ar', agingFilter = 'all', prodFilter = 'all';
  var carLeg = 'start', invPayType = 'آجل', supTxType = 'purchase', renderedTabs = {};
  var invItems = [], lastInvPdf = null, lastPayPdf = null, lastStmtPdf = null;
  var IMAGES = { inv: '', pay: '', ret: '', exp: '', car: '', visit: '', cf: '' };
  var GPS_STATE = { visit: { lat: null, lng: null }, newc: { lat: null, lng: null }, car: { lat: null, lng: null } };
  var deferredInstallPrompt = null;

  function $(id) { return document.getElementById(id); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
  function pct(n) { return (Number(n || 0) * 100).toFixed(1) + '%'; }
  function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function showToast(msg) {
    var t = $('toast'); t.textContent = msg; t.style.display = 'block';
    clearTimeout(window._toastTimer); window._toastTimer = setTimeout(function() { t.style.display = 'none'; }, 3600);
  }

  // ===== تسجيل Service Worker وتثبيت التطبيق =====
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function() {
      navigator.serviceWorker.register('./sw.js').catch(function() {});
    });
  }
  window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    deferredInstallPrompt = e;
    var bar = $('installBar'); if (bar) bar.style.display = 'flex';
  });
  if ($('installPwaBtn')) {
    $('installPwaBtn').addEventListener('click', function() {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      deferredInstallPrompt.userChoice.finally(function() {
        deferredInstallPrompt = null;
        $('installBar').style.display = 'none';
      });
    });
  }

  // ===== IndexedDB للتخزين الأوفلاين الحقيقي (بيانات + صور كبيرة بدون حد 5 ميجا) =====
  var dbPromise = null;
  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function(resolve, reject) {
      var req = indexedDB.open('MothmerOfflineDB_V1', 1);
      req.onupgradeneeded = function(e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'k' });
        if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' });
      };
      req.onsuccess = function(e) { resolve(e.target.result); };
      req.onerror = function(e) { reject(e.target.error); };
    });
    return dbPromise;
  }
  function dbSetKV(k, v) {
    return openDB().then(function(db) {
      return new Promise(function(res, rej) {
        var tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put({ k: k, v: v });
        tx.oncomplete = function() { res(); };
        tx.onerror = function(e) { rej(e.target.error); };
      });
    });
  }
  function dbGetKV(k) {
    return openDB().then(function(db) {
      return new Promise(function(res, rej) {
        var tx = db.transaction('kv', 'readonly');
        var req = tx.objectStore('kv').get(k);
        req.onsuccess = function() { res(req.result ? req.result.v : null); };
        req.onerror = function(e) { rej(e.target.error); };
      });
    });
  }
  function dbAddQueue(item) {
    return openDB().then(function(db) {
      return new Promise(function(res, rej) {
        var tx = db.transaction('queue', 'readwrite');
        tx.objectStore('queue').put(item);
        tx.oncomplete = function() { res(); };
        tx.onerror = function(e) { rej(e.target.error); };
      });
    });
  }
  function dbGetQueue(userId) {
    return openDB().then(function(db) {
      return new Promise(function(res, rej) {
        var tx = db.transaction('queue', 'readonly');
        var req = tx.objectStore('queue').getAll();
        req.onsuccess = function() {
          var all = req.result || [];
          all.sort(function(a, b) { return (a.ts || 0) - (b.ts || 0); });
          res(userId ? all.filter(function(x) { return x.userId === userId; }) : all);
        };
        req.onerror = function(e) { rej(e.target.error); };
      });
    });
  }
  function dbDeleteQueue(id) {
    return openDB().then(function(db) {
      return new Promise(function(res, rej) {
        var tx = db.transaction('queue', 'readwrite');
        tx.objectStore('queue').delete(id);
        tx.oncomplete = function() { res(); };
        tx.onerror = function(e) { rej(e.target.error); };
      });
    });
  }

  // ===== إعداد رابط السيرفر والاتصال بالـ API =====
  function getApiUrl() { return (localStorage.getItem(API_KEY) || '').trim(); }
  function setApiUrl(u) { localStorage.setItem(API_KEY, String(u || '').trim()); updateApiStatusUI(); }
  function initApiFromQuery() {
    try {
      var params = new URLSearchParams(window.location.search);
      var apiParam = params.get('api');
      if (apiParam && apiParam.indexOf('https://script.google.com/') === 0) {
        setApiUrl(apiParam);
        if (window.history && window.history.replaceState) {
          window.history.replaceState({}, document.title, window.location.pathname);
        }
        showToast('✅ تم ربط التطبيق بسيرفر مثمر تلقائياً');
      }
    } catch (e) {}
    updateApiStatusUI();
  }
  function updateApiStatusUI() {
    var u = getApiUrl(), st = $('apiStatusTxt'), inp = $('apiUrlInput');
    if (inp && u) inp.value = u;
    if (!st) return;
    if (u) { st.textContent = '✅ السيرفر مربوط وجاهز'; st.style.color = '#1b4332'; }
    else { st.textContent = '⚠️ أدخل رابط السيرفر أولاً (مرة واحدة)'; st.style.color = '#b91c1c'; $('apiSettingsPanel').style.display = 'block'; }
  }
  window.toggleApiSettings = function() {
    var p = $('apiSettingsPanel'); p.style.display = (p.style.display === 'none' || !p.style.display) ? 'block' : 'none';
  };
  window.saveApiUrlFromLogin = function() {
    var u = ($('apiUrlInput').value || '').trim();
    if (!u || u.indexOf('https://script.google.com/') !== 0) { showToast('أدخل رابط Google Apps Script صحيح يبدأ بـ https://script.google.com/'); return; }
    setApiUrl(u);
    showToast('جاري فحص الاتصال بالسيرفر...');
    callApi('ping', null, {}).then(function() {
      showToast('✅ تم الربط بنجاح بسيرفر مثمر!');
      $('apiSettingsPanel').style.display = 'none';
    }).catch(function(err) {
      showToast('تعذر الاتصال: ' + err.message);
    });
  };
  window.copyRepSetupLink = function() {
    var u = getApiUrl();
    if (!u) { showToast('احفظ رابط السيرفر أولاً'); return; }
    var shareUrl = window.location.origin + window.location.pathname + '?api=' + encodeURIComponent(u);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shareUrl).then(function() { showToast('✅ تم نسخ الرابط الجاهز — ابعته للمندوب على الواتساب'); });
    } else {
      window.prompt('انسخ الرابط التالي وأرسله للمندوب:', shareUrl);
    }
  };

  function callApi(action, creds, payload) {
    var url = getApiUrl();
    if (!url) return Promise.reject(new Error('لم يتم إدخال رابط السيرفر في الإعدادات'));
    if (!navigator.onLine) return Promise.reject(new Error('OFFLINE_NETWORK'));
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, creds: creds, payload: payload || {} })
    }).then(function(resp) {
      if (!resp.ok) throw new Error('خطأ في السيرفر (' + resp.status + ')');
      return resp.text();
    }).then(function(txt) {
      var json;
      try { json = JSON.parse(txt); } catch (e) { throw new Error('تأكد من نشر Api.gs بصلاحية Anyone'); }
      if (!json.ok) throw new Error(json.error || 'حدث خطأ غير متوقع');
      return json.data;
    });
  }

  function isNetworkErr(err) {
    if (!navigator.onLine) return true;
    var m = String((err && err.message) || err || '').toLowerCase();
    return m.indexOf('offline_network') !== -1 || m.indexOf('failed to fetch') !== -1 || m.indexOf('network') !== -1 || m.indexOf('load failed') !== -1 || m.indexOf('timeout') !== -1;
  }

  // ===== واتساب مباشر =====
  function openWhatsAppDirect(phone, message) {
    var d = String(phone || '').replace(/\D/g, '');
    if (d.indexOf('00') === 0) d = d.slice(2);
    if (d.indexOf('01') === 0 && d.length === 11) d = '2' + d;
    else if (d.indexOf('1') === 0 && d.length === 10) d = '20' + d;
    window.open((d.length >= 10 ? ('https://wa.me/' + d) : 'https://wa.me/') + '?text=' + encodeURIComponent(message), '_blank');
  }
  window.sendDocWhatsApp = function(phone, title, ref, pdfUrl) {
    openWhatsAppDirect(phone, 'شركة مثمر — ' + title + ' (' + ref + ')\nرابط الملف PDF:\n' + pdfUrl);
  };
  window.sendTextWhatsApp = function(phone, textEncoded) {
    openWhatsAppDirect(phone, decodeURIComponent(textEncoded));
  };

  // ===== قائمة الأوفلاين والمزامنة =====
  function enqueueOffline(action, label, payload, summary) {
    var item = {
      id: 'OFF-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      userId: CREDS ? CREDS.id : 'guest',
      action: action,
      label: label,
      summary: summary || label,
      payload: payload,
      ts: Date.now(),
      timeTxt: new Date().toLocaleString('ar-EG', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
    };
    return dbAddQueue(item).then(function() {
      updateOfflineBar();
      showToast('📡 تم الحفظ أوفلاين (' + label + ') على الموبايل ✓');
      return item;
    });
  }

  function updateOfflineBar() {
    var bar = $('offlineBar'), txt = $('offlineBarText'), btn = $('syncOfflineBtn'), hdrBadge = $('queueHdrBadge');
    if (!bar) return;
    dbGetQueue(CREDS ? CREDS.id : null).then(function(q) {
      var offline = !navigator.onLine;
      if (hdrBadge) { hdrBadge.textContent = q.length; hdrBadge.style.display = q.length > 0 ? 'inline-block' : 'none'; }
      if (!offline && !q.length) { bar.style.display = 'none'; return; }
      bar.style.display = 'flex';
      bar.classList.toggle('offline-now', offline);
      if (offline) {
        txt.textContent = '📡 وضع أوفلاين (بدون نت) — العمل مستمر' + (q.length ? (' • ' + q.length + ' حركة محفوظة') : '');
        btn.style.display = 'none';
      } else {
        txt.textContent = '✅ الإنترنت متاح — لديك ' + q.length + ' حركة محفوظة بانتظار الإرسال';
        btn.style.display = 'inline-block';
      }
    });
  }

  window.openQueueModal = function() {
    if (!CREDS) return;
    dbGetQueue(CREDS.id).then(function(q) {
      var wrap = $('queueModalList');
      if (!q.length) {
        wrap.innerHTML = '<div class="empty">لا توجد حركات معلقة أوفلاين حالياً ✓</div>';
      } else {
        wrap.innerHTML = q.map(function(it) {
          return '<div class="card" style="padding:10px;margin-bottom:8px;"><div class="card-top"><div><div class="card-title" style="font-size:13px;">' + esc(it.label) + '</div><div class="card-code">' + esc(it.timeTxt || '') + '</div></div><button type="button" class="btn btn-danger" style="flex:0 0 auto;padding:4px 8px;font-size:11px;" onclick="deleteOfflineItem(\'' + esc(it.id) + '\')">حذف</button></div>' + (it.summary ? '<div class="notes-box" style="margin-top:5px;">' + esc(it.summary) + '</div>' : '') + '</div>';
        }).join('');
      }
      $('modalSyncBtn').style.display = (q.length && navigator.onLine) ? 'block' : 'none';
      $('queueModal').classList.add('open');
    });
  };
  window.closeQueueModal = function() { $('queueModal').classList.remove('open'); };
  window.deleteOfflineItem = function(id) {
    dbDeleteQueue(id).then(function() { updateOfflineBar(); window.openQueueModal(); showToast('تم الحذف من قائمة الأوفلاين'); });
  };

  window.syncOfflineNow = function() {
    if (!CREDS || !navigator.onLine) { showToast('تأكد من الاتصال بالإنترنت أولاً'); return; }
    dbGetQueue(CREDS.id).then(function(q) {
      if (!q.length) { showToast('لا توجد حركات للمزامنة'); return; }
      var btn = $('syncOfflineBtn'), mBtn = $('modalSyncBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'جاري المزامنة...'; }
      if (mBtn) { mBtn.disabled = true; mBtn.textContent = 'جاري الإرسال...'; }
      // إرسال واحدة تلو الأخرى لتفادي تجاوز حجم الطلب عند وجود عدة صور
      var synced = 0, failed = [];
      var chain = Promise.resolve();
      q.forEach(function(item) {
        chain = chain.then(function() {
          return callApi(item.action, CREDS, item.payload).then(function() {
            synced++;
            return dbDeleteQueue(item.id);
          }).catch(function(err) {
            failed.push(item.label + ': ' + err.message);
          });
        });
      });
      chain.then(function() {
        if (btn) { btn.disabled = false; btn.textContent = '🔄 مزامنة الآن'; }
        if (mBtn) { mBtn.disabled = false; mBtn.textContent = '🔄 مزامنة الكل الآن'; }
        updateOfflineBar();
        window.closeQueueModal();
        showToast('تمت مزامنة ' + synced + ' حركة بنجاح' + (failed.length ? (' (تعذر ' + failed.length + ')') : ' ✓'));
        if (synced > 0) window.refreshApp();
      });
    });
  };

  window.addEventListener('online', function() { updateOfflineBar(); showToast('✅ عاد الإنترنت — يمكنك المزامنة الآن'); });
  window.addEventListener('offline', function() { updateOfflineBar(); showToast('📡 انقطع الإنترنت — التطبيق يعمل بالوضع الأوفلاين'); });

  // ===== الدخول (أونلاين + أوفلاين كامل من الذاكرة المحلية) =====
  window.selectLoginAccount = function(id, btn) {
    SELECTED_LOGIN_ID = id;
    document.querySelectorAll('.role-pill').forEach(function(p) { p.classList.remove('active'); });
    if (btn) btn.classList.add('active');
    $('loginError').textContent = ''; $('loginPinInput').focus();
  };

  function applyCachedLogo(logoUrl) {
    if (!logoUrl) return;
    $('loginLogo').src = logoUrl;
    $('appLogo').src = logoUrl;
  }

  window.doLogin = function() {
    var pin = ($('loginPinInput').value || '').trim(), errEl = $('loginError');
    if (!pin) { errEl.textContent = 'أدخل كلمة المرور أولاً'; return; }
    errEl.textContent = '';
    var btn = $('loginBtn'); btn.disabled = true; btn.textContent = 'جاري التحقق...';
    var creds = { id: SELECTED_LOGIN_ID, pin: pin };

    if (!navigator.onLine) {
      // دخول أوفلاين من النسخة المحفوظة
      dbGetKV('session_' + creds.id).then(function(saved) {
        btn.disabled = false; btn.textContent = 'تسجيل الدخول 🔓';
        if (!saved) { errEl.textContent = 'لا توجد نسخة محفوظة لهذا الحساب — سجّل الدخول مرة واحدة بالإنترنت أولاً'; return; }
        if (saved.pin !== pin) { errEl.textContent = 'كلمة المرور غير صحيحة'; return; }
        CREDS = creds;
        applySession(saved.session, true, true);
        showToast('📡 تم الدخول بالوضع الأوفلاين (آخر مزامنة: ' + saved.session.appData.updatedAt + ')');
      }).catch(function() {
        btn.disabled = false; btn.textContent = 'تسجيل الدخول 🔓';
        errEl.textContent = 'تعذر قراءة البيانات المحفوظة';
      });
      return;
    }

    callApi('loginUser', creds, {}).then(function(res) {
      btn.disabled = false; btn.textContent = 'تسجيل الدخول 🔓';
      CREDS = creds;
      if (res.logoUrl) { applyCachedLogo(res.logoUrl); dbSetKV('brand_logo', res.logoUrl); }
      dbSetKV('session_' + creds.id, { pin: pin, session: res, savedAt: Date.now() });
      dbSetKV('last_active_creds', creds);
      applySession(res, true, false);
    }).catch(function(err) {
      if (isNetworkErr(err)) {
        // Fallback أوفلاين تلقائي لو الشبكة ضعيفة جداً
        dbGetKV('session_' + creds.id).then(function(saved) {
          btn.disabled = false; btn.textContent = 'تسجيل الدخول 🔓';
          if (saved && saved.pin === pin) {
            CREDS = creds;
            applySession(saved.session, true, true);
            showToast('📡 الشبكة ضعيفة — تم الفتح بالنسخة المحفوظة أوفلاين');
          } else {
            errEl.textContent = 'لا يوجد اتصال بالإنترنت ولا توجد نسخة محفوظة لهذا الحساب';
          }
        });
      } else {
        btn.disabled = false; btn.textContent = 'تسجيل الدخول 🔓';
        errEl.textContent = err.message || 'فشل الدخول';
      }
    });
  };

  window.doLogout = function() {
    CREDS = null; CURRENT_USER = null; APP = null; ADMIN_DASH = null; renderedTabs = {};
    dbSetKV('last_active_creds', null);
    $('loginPinInput').value = ''; $('loginError').textContent = '';
    $('appShell').style.display = 'none'; $('loginScreen').style.display = 'flex';
  };

  window.refreshApp = function() {
    if (!CREDS) return;
    if (!navigator.onLine) { showToast('أنت في وضع أوفلاين — البيانات المحلية جاهزة'); updateOfflineBar(); return; }
    showToast('جاري التحديث من الشيت...');
    callApi('refreshUserData', CREDS, {}).then(function(res) {
      dbSetKV('session_' + CREDS.id, { pin: CREDS.pin, session: res, savedAt: Date.now() });
      applySession(res, false, false);
      showToast('تم التحديث وحفظ نسخة أوفلاين جديدة ✓');
    }).catch(function(err) { showToast('خطأ: ' + err.message); });
  };

  function applySession(res, isFirst, isOfflineMode) {
    CURRENT_USER = res.user; REPS_LIST = res.repsList || REPS_LIST; APP = res.appData; ADMIN_DASH = res.adminDashboard; renderedTabs = {};
    var isAdmin = CURRENT_USER.role === 'admin';
    $('loginScreen').style.display = 'none'; $('appShell').style.display = 'block';
    $('headerUserTitle').textContent = isAdmin ? 'إدارة مثمر' : ('مندوب: ' + CURRENT_USER.name);
    $('lastUpdate').textContent = (isOfflineMode ? '📡 أوفلاين • ' : '') + 'آخر تحديث: ' + APP.updatedAt;
    $('adminHdrBtn').style.display = isAdmin ? 'inline-block' : 'none';
    $('newcAdminRepWrap').style.display = isAdmin ? 'block' : 'none';
    $('chipProdVan').style.display = isAdmin ? 'none' : 'inline-block';
    $('newcSubmitBtn').textContent = isAdmin ? 'إضافة العميل مباشرة ✓' : 'حفظ بيانات العميل ✓';
    $('carImgReqTag').textContent = isAdmin ? '(اختياري للإدارة)' : '(إجباري *)';
    $('carImgBox').classList.toggle('mandatory', !isAdmin);

    initFilters(); toggleExpFuelPhotoReq(); toggleCfFields(); updateOfflineBar();
    if (isAdmin && ADMIN_DASH) {
      var pCnt = (ADMIN_DASH.pending || []).length, b = $('pendingBadge');
      b.textContent = pCnt; b.style.display = pCnt > 0 ? 'inline-block' : 'none';
      $('admPendCnt').textContent = pCnt;
    }
    var targetTab = isFirst ? (isAdmin ? 'admin' : 'ar') : activeTab;
    window.switchTab(targetTab, targetTab === 'admin' ? null : $('nav-' + targetTab));
  }

  // فتح تلقائي للجلسة الأخيرة عند إعادة فتح الأيقونة أوفلاين
  function bootApp() {
    initApiFromQuery();
    dbGetKV('brand_logo').then(function(l) { if (l) applyCachedLogo(l); }).catch(function() {});
    dbGetKV('last_active_creds').then(function(lastCreds) {
      if (!lastCreds || !lastCreds.id) return;
      dbGetKV('session_' + lastCreds.id).then(function(saved) {
        if (saved && saved.pin === lastCreds.pin && saved.session) {
          CREDS = lastCreds;
          applySession(saved.session, true, !navigator.onLine);
          if (navigator.onLine && getApiUrl()) {
            callApi('loginUser', lastCreds, {}).then(function(fresh) {
              dbSetKV('session_' + lastCreds.id, { pin: lastCreds.pin, session: fresh, savedAt: Date.now() });
              applySession(fresh, false, false);
            }).catch(function() {});
          }
        }
      });
    }).catch(function() {});
  }

  // ===== التنقل =====
  function renderTabIfNeeded(tab) {
    if (!APP || renderedTabs[tab]) return;
    renderedTabs[tab] = true;
    if (tab === 'ar') { renderPromisesRadar(); renderAR(); }
    else if (tab === 'stmt') { renderStatement(); }
    else if (tab === 'ops') { updatePayPreview(); updateInvClientAlert(); updateInvProdPrice(); updateInvDiscHint(); renderInvLines(); updateRetPrice(); renderRecentInvoices(); renderRecentReceipts(); renderCustody(); }
    else if (tab === 'car') { updateCarPreview(); renderCarLogs(); }
    else if (tab === 'prod') { renderProducts(); }
    else if (tab === 'comm') { renderCommissions(); }
    else if (tab === 'visit') { renderVisits(); }
    else if (tab === 'admin' && ADMIN_DASH) { renderAdminDashboard(ADMIN_DASH); fillDiscountSettingsForm(); fillEditVehForm(); fillEditClientForm(); fillEditProdForm(); }
  }
  window.switchTab = function(tab, btn) {
    if (tab === 'admin' && (!CURRENT_USER || CURRENT_USER.role !== 'admin')) return;
    activeTab = tab;
    document.querySelectorAll('.section').forEach(function(s) { s.classList.remove('active'); });
    document.querySelectorAll('.nav-item').forEach(function(b) { b.classList.remove('active'); });
    $('sec-' + tab).classList.add('active');
    if (btn) btn.classList.add('active');
    renderTabIfNeeded(tab);
    window.scrollTo(0, 0);
  };
  window.switchOpTab = function(op, btn) {
    document.querySelectorAll('.op-pane').forEach(function(p) { p.classList.remove('active'); });
    document.querySelectorAll('#opChips .chip').forEach(function(c) { c.classList.remove('active'); });
    $('op-' + op).classList.add('active');
    if (btn) btn.classList.add('active'); else { var ch = $('chip-' + op); if (ch) ch.classList.add('active'); }
    if (op === 'newc') window.captureGPS('newc');
  };
  window.switchAdmTab = function(pane, btn) {
    document.querySelectorAll('.adm-pane').forEach(function(p) { p.classList.remove('active'); });
    document.querySelectorAll('#admChips .chip').forEach(function(c) { c.classList.remove('active'); });
    $('adm-' + pane).classList.add('active');
    if (btn) btn.classList.add('active');
  };
  window.openOpTab = function(op, clientCode) {
    window.switchTab('ops', $('nav-ops')); window.switchOpTab(op, $('chip-' + op));
    if (clientCode) {
      if (op === 'pay') { $('payClient').value = clientCode; updatePayPreview(); }
      if (op === 'inv') { $('invClient').value = clientCode; updateInvClientAlert(); renderInvLines(); }
    }
  };
  window.setAgingFilter = function(filter, btn) { agingFilter = filter; document.querySelectorAll('#agingChips .chip').forEach(function(c) { c.classList.remove('active'); }); if (btn) btn.classList.add('active'); renderAR(); };
  window.setProdFilter = function(filter, btn) { prodFilter = filter; document.querySelectorAll('#prodFilterChips .chip').forEach(function(c) { c.classList.remove('active'); }); if (btn) btn.classList.add('active'); renderProducts(); };
  window.openClientStatement = function(code) { $('stmtClient').value = code; $('stmtPdfResult').style.display = 'none'; renderedTabs.stmt = false; window.switchTab('stmt', $('nav-stmt')); };
  window.openVisitForClient = function(code) { var s = $('visitClient'); if (code) s.value = code; else if (s.options.length) s.selectedIndex = 0; window.toggleNewVisitClient(); window.switchTab('visit', null); window.captureGPS('visit'); };
  window.toggleNewVisitClient = function() { $('newVisitClientWrap').style.display = ($('visitClient').value === 'NEW') ? 'block' : 'none'; };

  window.toggleExpFuelPhotoReq = function() {
    var isFuel = $('expCat').value.indexOf('بنزين') !== -1;
    $('expImgLabel').innerHTML = isFuel ? 'صورة عداد العربية <span class="req-tag">(إجباري مع البنزين *)</span>' : 'صورة الإيصال (اختياري)';
    $('expImgBox').classList.toggle('mandatory', isFuel);
    var btn = $('expImgBtn'); btn.className = isFuel ? 'btn btn-danger' : 'btn btn-outline';
    btn.textContent = isFuel ? '📷 تصوير العداد (إجباري للبنزين)' : '📷 تصوير الإيصال';
  };
  window.toggleCfFields = function() {
    var cat = $('cfCat').value;
    $('cfFuelPhotoWrap').style.display = cat.indexOf('بنزين') !== -1 ? 'block' : 'none';
    $('cfOilOdoWrap').style.display = cat.indexOf('زيت') !== -1 ? 'block' : 'none';
  };
  window.setSupTxType = function(t) {
    supTxType = t;
    $('supModePurch').classList.toggle('active', t === 'purchase');
    $('supModePay').classList.toggle('active', t === 'payment');
    $('supPurchaseFields').style.display = t === 'purchase' ? 'block' : 'none';
    $('supPaymentFields').style.display = t === 'payment' ? 'block' : 'none';
  };

  function downloadPdfFile(b64, fileName, fallbackUrl) {
    if (b64) {
      try {
        var bin = atob(b64), bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), a = document.createElement('a');
        a.href = url; a.download = fileName || 'مثمر.pdf'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function() { URL.revokeObjectURL(url); }, 10000); return;
      } catch (e) {}
    }
    if (fallbackUrl) window.open(fallbackUrl, '_blank');
  }
  window.downloadLastInvPdf = function() { if (lastInvPdf) downloadPdfFile(lastInvPdf.pdfBase64, lastInvPdf.pdfName, lastInvPdf.downloadUrl || lastInvPdf.pdfUrl); };
  window.downloadLastPayPdf = function() { if (lastPayPdf) downloadPdfFile(lastPayPdf.pdfBase64, lastPayPdf.pdfName, lastPayPdf.downloadUrl || lastPayPdf.pdfUrl); };
  window.downloadLastStmtPdf = function() { if (lastStmtPdf) downloadPdfFile(lastStmtPdf.b64, lastStmtPdf.name, lastStmtPdf.downloadUrl || lastStmtPdf.url); };

  window.handleImgUpload = function(input, key, previewId, wrapId) {
    var file = input.files && input.files[0]; if (!file) return;
    var reader = new FileReader();
    reader.onload = function(e) {
      var img = new Image();
      img.onload = function() {
        var m = 800, w = img.width, h = img.height;
        if (w > m || h > m) { if (w > h) { h = Math.round(h * m / w); w = m; } else { w = Math.round(w * m / h); h = m; } }
        var c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(img, 0, 0, w, h);
        var d = c.toDataURL('image/jpeg', 0.65); IMAGES[key] = d.split(',')[1];
        $(previewId).src = d; $(wrapId).style.display = 'block';
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  };
  window.clearImgUpload = function(key, inputId, previewId, wrapId) { IMAGES[key] = ''; $(inputId).value = ''; $(previewId).src = ''; $(wrapId).style.display = 'none'; };

  window.captureGPS = function(target) {
    var mapIds = { newc: 'newcGpsText', visit: 'visitGpsText', car: 'carGpsText' }, txtEl = $(mapIds[target]);
    GPS_STATE[target] = { lat: null, lng: null };
    if (!navigator.geolocation) { txtEl.textContent = 'المتصفح لا يدعم GPS'; return; }
    txtEl.textContent = 'جاري تحديد الموقع...';
    navigator.geolocation.getCurrentPosition(
      function(pos) {
        GPS_STATE[target].lat = pos.coords.latitude; GPS_STATE[target].lng = pos.coords.longitude;
        txtEl.innerHTML = '✅ تم التقاط الموقع (دقة ' + Math.round(pos.coords.accuracy || 0) + ' م)<div style="font-size:10px;">' + pos.coords.latitude.toFixed(5) + ', ' + pos.coords.longitude.toFixed(5) + '</div>';
      },
      function() { txtEl.textContent = '⚠️ فعّل الموقع بالموبايل واضغط تحديد'; },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  };

  function initFilters() {
    var clientOpts = (APP.receivables || []).map(function(c) { return '<option value="' + esc(c.code) + '">' + esc(c.name) + ' (' + esc(c.code) + ') - باقي: ' + fmt(c.balance) + ' ج.م</option>'; }).join('');
    ['stmtClient', 'payClient', 'invClient', 'retClient', 'editClientSel'].forEach(function(id) { var el = $(id); if (!el) return; var p = el.value; el.innerHTML = clientOpts; if (p) el.value = p; });

    var repOpts = REPS_LIST.map(function(r) { return '<option value="' + esc(r) + '">' + esc(r) + '</option>'; }).join('');
    ['editClientRep', 'topupRepSel', 'newcRep', 'vanRepSel'].forEach(function(id) { var el = $(id); if (!el) return; var p = el.value; el.innerHTML = repOpts; if (p) el.value = p; });

    var visSel = $('visitClient'), pVis = visSel.value;
    visSel.innerHTML = '<option value="NEW">➕ عميل جديد / غير مسجل</option>' + (APP.receivables || []).map(function(c) { return '<option value="' + esc(c.code) + '">' + esc(c.name) + ' (' + esc(c.code) + ')</option>'; }).join('');
    if (pVis) visSel.value = pVis;

    var localToday = new Date().toISOString().slice(0, 10);
    ['payDate', 'carDate', 'invDate', 'retDate', 'expDate', 'cfDate', 'supDate'].forEach(function(id) { var el = $(id); if (el && !el.value) el.value = APP.today || localToday; });

    ['invProdSelect', 'retProd', 'editProdSel', 'vanProdSel', 'supProdSel'].forEach(function(id) {
      var el = $(id); if (!el) return; var prev = el.value;
      el.innerHTML = (APP.products || []).map(function(p) {
        var extra = (id === 'invProdSelect' && p.vanQty > 0) ? (' [عربية: ' + p.vanQty + ']') : (p.hasStock ? (' [مخزن: ' + p.stock + ']') : '');
        return '<option value="' + esc(p.code || p.name) + '">' + esc(p.name) + ' (' + esc(p.unit) + ') - ' + fmt(p.price) + ' ج.م' + extra + '</option>';
      }).join('');
      if (prev) el.value = prev;
    });

    var vehOpts = (APP.vehicles || []).map(function(v) { return '<option value="' + esc(v.id) + '">' + esc(v.id) + ' - ' + esc(v.type) + ' ' + esc(v.model) + ' (' + esc(v.driver) + ')</option>'; }).join('');
    ['carSelect', 'editVehSel'].forEach(function(id) { var el = $(id); if (!el) return; var p = el.value; el.innerHTML = vehOpts; if (p) el.value = p; });

    var cfVeh = $('cfVehSel');
    if (cfVeh) { var pCf = cfVeh.value; cfVeh.innerHTML = '<option value="">عام (بدون عربية)</option>' + (APP.vehicles || []).map(function(v) { return '<option value="' + esc(v.id) + '">' + esc(v.id) + ' (' + esc(v.driver) + ')</option>'; }).join(''); if (pCf) cfVeh.value = pCf; }

    var cats = {}; (APP.products || []).forEach(function(p) { cats[p.category] = true; });
    $('prodCat').innerHTML = '<option value="">كل الفئات (' + (APP.products || []).length + ' صنف)</option>' + Object.keys(cats).sort().map(function(ct) { return '<option value="' + esc(ct) + '">' + esc(ct) + '</option>'; }).join('');
    $('commRep').innerHTML = (APP.commissions || []).map(function(r) { return '<option value="' + esc(r.rep) + '">' + esc(r.rep) + '</option>'; }).join('');
  }

  // ===== المديونيات وكشف الحساب =====
  function renderPromisesRadar() {
    var list = APP.paymentPromises || [], box = $('promisesRadarBox');
    if (!list.length) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    $('promisesRadarList').innerHTML = list.map(function(p) {
      var tag = p.diffDays < 0 ? ('<span style="color:#b91c1c;font-weight:800;">متأخر ' + Math.abs(p.diffDays) + ' يوم</span>') : (p.diffDays === 0 ? '<span style="color:#b45309;font-weight:800;">اليوم</span>' : 'خلال ' + p.diffDays + ' يوم');
      return '<div class="radar-item"><div><b>' + esc(p.clientName) + '</b> (' + tag + ')<div style="font-size:10.5px;color:#5c6b63;">الموعد: ' + p.promiseDate + ' • باقي: ' + fmt(p.balance) + ' ج.م</div></div>'
        + '<div style="display:flex;gap:4px;">' + (p.clientCode && p.clientCode !== 'عميل جديد' ? '<button class="btn btn-primary" style="flex:0 0 auto;padding:5px 8px;" onclick="openOpTab(\'pay\',\'' + esc(p.clientCode) + '\')">تحصيل</button>' : '') + (p.phone ? '<a href="tel:' + p.phone + '" class="btn btn-icon" style="padding:5px 8px;">📞</a>' : '') + '</div></div>';
    }).join('');
  }
  window.renderAR = function() {
    var q = ($('arSearch').value || '').trim().toLowerCase();
    var totalAR = 0, debtors = 0, cntBlock = 0, cntWarn = 0, cntDorm = 0, cntOk = 0, html = [];
    (APP.receivables || []).forEach(function(c) {
      if (c.balance > 0) { totalAR += c.balance; debtors++; }
      if (c.agingStatus === 'block') cntBlock++; else if (c.agingStatus === 'warn') cntWarn++; else if (c.agingStatus === 'ok') cntOk++;
      if (c.isDormant) cntDorm++;
      if (agingFilter === 'dormant') { if (!c.isDormant) return; }
      else if (agingFilter !== 'all' && c.agingStatus !== agingFilter) return;
      if (q && (c.name + ' ' + c.code + ' ' + c.city + ' ' + c.rep).toLowerCase().indexOf(q) === -1) return;

      var cardCls = c.agingStatus === 'block' ? ' blocked-card' : (c.agingStatus === 'warn' ? ' warn-card' : '');
      var alertHtml = c.agingStatus === 'block' ? '<div class="alert-strip block">⛔ تحصيل فقط — ممنوع الآجل (' + esc(c.blockReason) + ')</div>' : (c.agingStatus === 'warn' ? '<div class="alert-strip warn">⚠️ ' + esc(c.blockReason) + '</div>' : '');
      var dormBadge = c.isDormant ? '<span class="stock-badge stock-low">😴 خامل (' + (c.daysDormant >= 999 ? 'لم يُزر' : (c.daysDormant + ' يوم')) + ')</span>' : '';
      var datesRow = c.balance > 0 ? ('<span>آخر فاتورة: <b>' + (c.lastInvoice || '-') + '</b></span><span>آخر تحصيل: <b>' + (c.lastCollection || '-') + '</b></span><span>توقف: <b>' + (c.daysOverdue || 0) + ' يوم</b></span>') : '';
      html.push('<div class="card' + cardCls + '"><div class="card-top"><div><div class="card-title">' + esc(c.name) + '</div><div class="card-code">' + esc(c.code) + (c.city ? ' • ' + esc(c.city) : '') + (c.rep ? ' • ' + esc(c.rep) : '') + ' • سقف: ' + fmt(c.creditLimit) + '</div>' + dormBadge + '</div>'
        + '<div class="amount-badge ' + (c.balance <= 0 ? 'green' : '') + '">' + fmt(c.balance) + ' ج.م</div></div>'
        + '<div class="meta-row"><span>فواتير: <b>' + fmt(c.sales) + '</b></span><span>سداد: <b>' + fmt(c.collections + c.returns) + '</b></span>' + datesRow + '</div>' + alertHtml
        + '<div class="card-actions"><button class="btn btn-primary" onclick="openClientStatement(\'' + esc(c.code) + '\')">كشف حساب</button><button class="btn btn-outline" onclick="openOpTab(\'pay\',\'' + esc(c.code) + '\')">+ تحصيل</button><button class="btn btn-outline" onclick="openVisitForClient(\'' + esc(c.code) + '\')">📍 زيارة</button>' + (c.phone ? '<a class="btn btn-icon" href="tel:' + c.phone + '">📞</a>' : '') + '</div></div>');
    });
    $('kpiTotalAR').textContent = fmt(totalAR) + ' ج.م';
    $('kpiDebtors').textContent = debtors + ' / ' + cntBlock;
    $('cntAll').textContent = (APP.receivables || []).length; $('cntBlock').textContent = cntBlock;
    $('cntWarn').textContent = cntWarn; $('cntDormant').textContent = cntDorm; $('cntOk').textContent = cntOk;
    $('arList').innerHTML = html.join('') || '<div class="empty">لا توجد نتائج مطابقة</div>';
  };
  window.renderStatement = function() {
    var code = $('stmtClient').value, client = (APP.receivables || []).find(function(c) { return c.code === code; });
    if (!client) return;
    $('stSales').textContent = fmt(client.sales); $('stPaid').textContent = fmt(client.collections + client.returns); $('stBal').textContent = fmt(client.balance);
    var rows = (APP.statements && APP.statements[code]) || [];
    $('stmtTableWrap').innerHTML = !rows.length ? '<div class="empty">لا توجد حركات</div>' : ('<table><thead><tr><th>التاريخ</th><th>البيان</th><th>فواتير</th><th>سداد</th><th>الرصيد</th></tr></thead><tbody>'
      + rows.map(function(r) { return '<tr><td>' + r.date + '<div style="font-size:10px;color:#5c6b63;">' + esc(r.ref) + '</div></td><td>' + esc(r.desc) + '</td><td class="tag-inv">' + (r.debit ? fmt(r.debit) : '-') + '</td><td class="tag-pay">' + (r.credit ? fmt(r.credit) : '-') + '</td><td><b>' + fmt(r.balance) + '</b></td></tr>'; }).join('') + '</tbody></table>');
  };
  window.createStatementPdf = function() {
    if (!navigator.onLine) { showToast('إصدار PDF يتطلب إنترنت — يمكنك استخدام زر الواتساب لإرسال ملخص الحساب أوفلاين'); return; }
    var code = $('stmtClient').value; if (!code) return;
    var btn = $('stmtPdfBtn'); btn.disabled = true; btn.textContent = 'جاري التجهيز...';
    callApi('generateStatementPdf', CREDS, { clientCode: code }).then(function(res) {
      btn.disabled = false; btn.textContent = '📄 إصدار كشف PDF'; lastStmtPdf = res; downloadPdfFile(res.b64, res.name, res.downloadUrl || res.url);
      var box = $('stmtPdfResult'); box.style.display = 'block';
      box.innerHTML = '<div class="alert-strip info"><div style="margin-bottom:6px;">✅ كشف الحساب PDF جاهز وبدأ التحميل</div><div class="card-actions" style="margin-top:0;"><a class="btn btn-primary" href="' + res.url + '" target="_blank">📄 فتح</a><button type="button" class="btn btn-outline" onclick="downloadLastStmtPdf()">⬇️ تحميل</button><button type="button" class="btn btn-wa" onclick="sendDocWhatsApp(\'' + esc(res.clientPhone) + '\', \'كشف حساب ' + esc(res.clientName) + '\', \'باقي ' + fmt(res.balance) + ' ج.م\', \'' + res.url + '\')">💬 واتساب</button></div></div>';
    }).catch(function(err) { btn.disabled = false; btn.textContent = '📄 إصدار كشف PDF'; showToast('خطأ: ' + err.message); });
  };
  window.sendStatementWhatsApp = function() {
    var c = (APP.receivables || []).find(function(x) { return x.code === $('stmtClient').value; }); if (!c) return;
    openWhatsAppDirect(c.phone, 'ملخص حساب شركة مثمر\nالعميل: ' + c.name + ' (' + c.code + ')\nفواتير: ' + fmt(c.sales) + ' ج.م\nسداد ومرتجعات: ' + fmt(c.collections + c.returns) + ' ج.م\nباقي الحساب المستحق: ' + fmt(c.balance) + ' ج.م');
  };

  // ===== الفواتير =====
  function getAllowedMaxDiscount() {
    if (CURRENT_USER && CURRENT_USER.role === 'admin') return 100;
    var ds = (APP && APP.discountSettings) ? APP.discountSettings : { maxRepCash: 7, maxRepCredit: 5 };
    return invPayType === 'كاش' ? Number(ds.maxRepCash || 0) : Number(ds.maxRepCredit || 0);
  }
  function updateInvDiscHint() {
    var lbl = $('invDiscLbl'), inp = $('invTotalDisc'); if (!lbl || !inp) return;
    var maxD = getAllowedMaxDiscount(); inp.max = maxD;
    lbl.textContent = (CURRENT_USER && CURRENT_USER.role === 'admin') ? 'خصم الفاتورة (%) — مفتوح للإدارة' : ('خصم الفاتورة (%) — أقصى حد (' + invPayType + '): ' + maxD + '%');
  }
  window.setInvPayType = function(type) {
    invPayType = type;
    $('invModeCredit').classList.toggle('active', type === 'آجل');
    $('invModeCash').classList.toggle('active', type === 'كاش');
    $('invPriceLbl').textContent = type === 'كاش' ? 'سعر الكاش' : 'سعر الآجل';
    $('invTypeTag').textContent = type;
    window.updateInvProdPrice(); updateInvDiscHint();
    invItems.forEach(function(it) { it.price = (type === 'كاش') ? it.cashPrice : it.creditPrice; it.net = Math.round(it.qty * it.price * 100) / 100; });
    window.renderInvLines();
  };
  window.updateInvClientAlert = function() {
    if (!APP) return;
    var c = (APP.receivables || []).find(function(x) { return x.code === $('invClient').value; }), el = $('invClientAlert');
    if (!c) { el.innerHTML = ''; return; }
    el.innerHTML = c.agingStatus === 'block' ? '<div class="alert-strip block">⛔ ممنوع آجل (' + esc(c.blockReason) + ') — باقي: ' + fmt(c.balance) + ' ج.م</div>'
      : (c.agingStatus === 'warn' ? '<div class="alert-strip warn">⚠️ ' + esc(c.blockReason) + ' — باقي: ' + fmt(c.balance) + ' ج.م</div>'
      : '<div class="alert-strip info">🟢 المديونية: ' + fmt(c.balance) + ' ج.م | السقف: ' + fmt(c.creditLimit) + ' ج.م</div>');
  };
  window.updateInvProdPrice = function() {
    var p = APP && (APP.products || []).find(function(x) { return (x.code || x.name) === $('invProdSelect').value; });
    $('invProdPrice').value = p ? (invPayType === 'كاش' ? p.cashPrice : p.price) : 0;
  };
  window.addInvoiceLine = function() {
    var p = (APP.products || []).find(function(x) { return (x.code || x.name) === $('invProdSelect').value; }); if (!p) return;
    var qty = Number($('invProdQty').value), price = Number($('invProdPrice').value);
    if (!qty || qty <= 0) { showToast('أدخل كمية صحيحة'); return; }
    invItems.push({ code: p.code, name: p.name, unit: p.unit, qty: qty, price: price, creditPrice: p.price, cashPrice: p.cashPrice, net: Math.round(qty * price * 100) / 100 });
    $('invProdQty').value = '1'; window.renderInvLines();
  };
  window.removeInvLine = function(idx) { invItems.splice(idx, 1); window.renderInvLines(); };
  window.renderInvLines = function() {
    var grossTotal = 0;
    $('invLinesWrap').innerHTML = !invItems.length ? '' : ('<table><thead><tr><th>الصنف</th><th>كمية</th><th>الإجمالي</th><th></th></tr></thead><tbody>'
      + invItems.map(function(it, idx) {
        var lg = Math.round(it.qty * it.price * 100) / 100; grossTotal += lg;
        return '<tr><td><b>' + esc(it.name) + '</b></td><td>' + fmt(it.qty) + '</td><td class="tag-inv">' + fmt(lg) + '</td><td><button type="button" style="border:none;background:#fee2e2;color:#b91c1c;border-radius:6px;padding:3px 7px;" onclick="removeInvLine(' + idx + ')">✕</button></td></tr>';
      }).join('') + '</tbody></table>');

    var rawDisc = Number($('invTotalDisc').value || 0); if (isNaN(rawDisc) || rawDisc < 0) rawDisc = 0;
    var maxD = getAllowedMaxDiscount(), alertEl = $('invDiscLimitAlert');
    if (CURRENT_USER && CURRENT_USER.role !== 'admin' && rawDisc > maxD) {
      alertEl.style.display = 'block';
      alertEl.innerHTML = '<div class="alert-strip block">⛔ تجاوزت سقف الخصم المسموح (' + maxD + '% لنظام ' + invPayType + ') — ارجع للإدارة لاعتماد خصم أعلى.</div>';
    } else { alertEl.style.display = 'none'; alertEl.innerHTML = ''; }

    var discPct = Math.min(rawDisc, 100), discAmt = Math.round(grossTotal * (discPct / 100) * 100) / 100, subTotal = Math.round((grossTotal - discAmt) * 100) / 100;
    var c = APP && (APP.receivables || []).find(function(x) { return x.code === $('invClient').value; }), prev = c ? Number(c.balance || 0) : 0;
    $('invGrossTotal').textContent = fmt(grossTotal) + ' ج.م';
    $('invDiscPreview').value = discAmt > 0 ? ('- ' + fmt(discAmt) + ' ج.م') : '0 ج.م';
    $('invDiscSummaryRow').style.display = discAmt > 0 ? 'flex' : 'none';
    $('invDiscPctTag').textContent = discPct; $('invDiscVal').textContent = '-' + fmt(discAmt) + ' ج.م';
    $('invSubTotal').textContent = fmt(subTotal) + ' ج.م'; $('invPrevBal').textContent = fmt(prev) + ' ج.م'; $('invGrandTotal').textContent = fmt(subTotal + prev) + ' ج.م';
  };
  function resetInvForm() { invItems = []; $('invTotalDisc').value = '0'; window.renderInvLines(); $('invNote').value = ''; window.clearImgUpload('inv', 'invImageInput', 'invImgPreview', 'invImgPreviewWrap'); }

  function buildOfflineInvWhatsAppMsg(c, payload, grossTotal, discAmt, subTotal) {
    var lines = payload.items.map(function(it, i) { return (i + 1) + '. ' + it.name + ' ×' + it.qty + ' = ' + fmt(it.qty * it.price) + ' ج.م'; }).join('\n');
    return 'شركة مثمر — ملخص فاتورة (' + payload.paymentType + ')\nالعميل: ' + c.name + '\nالتاريخ: ' + payload.date + '\n' + lines + '\nقبل الخصم: ' + fmt(grossTotal) + ' ج.م' + (discAmt > 0 ? ('\nخصم (' + payload.invoiceDiscount + '%): -' + fmt(discAmt) + ' ج.م') : '') + '\nصافي الفاتورة: ' + fmt(subTotal) + ' ج.م\nالحساب السابق: ' + fmt(c.balance) + ' ج.م\nالإجمالي المستحق: ' + fmt(subTotal + c.balance) + ' ج.م';
  }
  function showOfflineSavedCard(boxId, title, phone, waText) {
    var box = $(boxId); box.style.display = 'block';
    box.innerHTML = '<div class="card" style="border:2px solid #f59e0b;background:#fffbeb;"><div class="card-title" style="color:#92400e;margin-bottom:6px;">📡 ' + esc(title) + ' (محفوظة أوفلاين لحين المزامنة)</div><div class="card-actions" style="margin-top:0;"><button type="button" class="btn btn-wa" onclick="sendTextWhatsApp(\'' + esc(phone) + '\', \'' + encodeURIComponent(waText) + '\')">💬 إرسال ملخص واتساب للعميل</button><button type="button" class="btn btn-outline" onclick="openQueueModal()">عرض قائمة الأوفلاين</button></div></div>';
    window.scrollTo(0, 0);
  }

  window.submitInvoice = function() {
    var c = (APP.receivables || []).find(function(x) { return x.code === $('invClient').value; });
    if (!c || !invItems.length) { showToast('اختر العميل وأضف صنفاً واحداً على الأقل'); return; }
    var discPct = Number($('invTotalDisc').value || 0);
    if (isNaN(discPct) || discPct < 0 || discPct > 100) { showToast('أدخل نسبة خصم صحيحة بين 0 و 100'); return; }
    var maxD = getAllowedMaxDiscount();
    if (CURRENT_USER.role !== 'admin' && discPct > maxD) { showToast('أقصى خصم مسموح (' + invPayType + ') هو ' + maxD + '% فقط'); return; }

    var grossTotal = invItems.reduce(function(s, it) { return s + (it.qty * it.price); }, 0);
    var discAmt = Math.round(grossTotal * (discPct / 100) * 100) / 100;
    var subTotal = Math.round((grossTotal - discAmt) * 100) / 100;
    var payload = { clientCode: c.code, clientName: c.name, date: $('invDate').value, paymentType: invPayType, invoiceDiscount: discPct, items: invItems.slice(), note: $('invNote').value.trim(), imageBase64: IMAGES.inv };
    var waMsg = buildOfflineInvWhatsAppMsg(c, payload, grossTotal, discAmt, subTotal);

    if (!navigator.onLine) {
      enqueueOffline('addInvoice', 'فاتورة ' + c.name + ' (' + fmt(subTotal) + ' ج.م)', payload, payload.paymentType + ' • ' + payload.items.length + ' صنف • خصم ' + discPct + '%');
      showOfflineSavedCard('invInstantPdfBox', 'تم حفظ الفاتورة أوفلاين', c.phone || '', waMsg);
      resetInvForm(); return;
    }
    var btn = $('invSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري إصدار PDF...';
    callApi('addInvoice', CREDS, payload).then(function(res) {
      btn.disabled = false; btn.textContent = 'حفظ وإصدار الفاتورة ✓'; resetInvForm();
      lastInvPdf = res; downloadPdfFile(res.pdfBase64, res.pdfName, res.downloadUrl || res.pdfUrl);
      var box = $('invInstantPdfBox'); box.style.display = 'block';
      box.innerHTML = '<div class="card" style="border:2px solid var(--primary);background:var(--accent);"><div class="card-title" style="margin-bottom:6px;">✅ تم إصدار الفاتورة PDF (' + esc(res.ref) + ')</div><div class="card-actions" style="margin-top:0;"><a class="btn btn-primary" href="' + res.pdfUrl + '" target="_blank">📄 فتح PDF</a><button type="button" class="btn btn-outline" onclick="downloadLastInvPdf()">⬇️ تحميل</button><button type="button" class="btn btn-wa" onclick="sendDocWhatsApp(\'' + esc(res.clientPhone) + '\', \'فاتورة مبيعات\', \'' + esc(res.ref) + '\', \'' + res.pdfUrl + '\')">💬 واتساب</button></div></div>';
      showToast('تم إصدار الفاتورة PDF ✓'); window.scrollTo(0, 0); window.refreshApp();
    }).catch(function(err) {
      btn.disabled = false; btn.textContent = 'حفظ وإصدار الفاتورة ✓';
      if (isNetworkErr(err)) {
        enqueueOffline('addInvoice', 'فاتورة ' + c.name + ' (' + fmt(subTotal) + ' ج.م)', payload, payload.paymentType + ' • ' + payload.items.length + ' صنف');
        showOfflineSavedCard('invInstantPdfBox', 'انقطع النت — حُفظت الفاتورة أوفلاين', c.phone || '', waMsg);
        resetInvForm();
      } else showToast('خطأ: ' + err.message);
    });
  };
  function renderRecentInvoices() {
    var list = APP.recentInvoices || [];
    $('recentInvoicesWrap').innerHTML = !list.length ? '<div class="empty">لا توجد فواتير مسجلة</div>' : list.map(function(inv) {
      var sCls = inv.status === 'معتمد' ? 'stock-ok' : (inv.status === 'مرفوض' ? 'stock-zero' : 'stock-low');
      return '<div class="card"><div class="card-top"><div><div class="card-title">' + esc(inv.invNo) + ' <span class="stock-badge ' + sCls + '">' + esc(inv.status || 'قيد المراجعة') + '</span></div><div class="card-code">' + esc(inv.date) + '</div></div><div class="amount-badge green">' + esc(inv.total) + '</div></div>'
        + '<div class="notes-box">' + esc(inv.summary) + '</div><div class="card-actions"><a class="btn btn-primary" href="' + inv.pdfUrl + '" target="_blank">📄 فتح</a><a class="btn btn-outline" href="' + (inv.downloadUrl || inv.pdfUrl) + '" target="_blank">⬇️ تحميل</a><button class="btn btn-wa" onclick="sendDocWhatsApp(\'' + esc(inv.clientPhone) + '\', \'فاتورة مبيعات\', \'' + esc(inv.invNo) + '\', \'' + inv.pdfUrl + '\')">💬 واتساب</button></div></div>';
    }).join('');
  }

  // ===== التحصيل والمرتجع والعهدة والعميل الجديد =====
  window.updatePayPreview = function() { var c = APP && (APP.receivables || []).find(function(x) { return x.code === $('payClient').value; }); $('payClientBal').textContent = c ? (fmt(c.balance) + ' ج.م') : '0 ج.م'; };
  function resetPayForm() { $('payAmount').value = ''; $('payNote').value = ''; window.clearImgUpload('pay', 'payImageInput', 'payImgPreview', 'payImgPreviewWrap'); }
  window.submitCollection = function() {
    var c = (APP.receivables || []).find(function(x) { return x.code === $('payClient').value; }), amt = Number($('payAmount').value);
    if (!c || !amt || amt <= 0) { showToast('أدخل العميل والمبلغ'); return; }
    var payload = { clientCode: c.code, clientName: c.name, amount: amt, date: $('payDate').value, method: $('payMethod').value, note: $('payNote').value.trim(), imageBase64: IMAGES.pay, direct: CURRENT_USER.role === 'admin' };
    var waMsg = 'شركة مثمر — إيصال استلام نقدية\nالعميل: ' + c.name + '\nالتاريخ: ' + payload.date + '\nالمبلغ المستلم: ' + fmt(amt) + ' ج.م (' + payload.method + ')\nالحساب السابق: ' + fmt(c.balance) + ' ج.م\nالباقي بعد السداد: ' + fmt(Math.round((c.balance - amt) * 100) / 100) + ' ج.م';

    if (!navigator.onLine) {
      enqueueOffline('addCollection', 'تحصيل ' + c.name + ' (' + fmt(amt) + ' ج.م)', payload, payload.method + ' • ' + payload.date);
      showOfflineSavedCard('payInstantPdfBox', 'تم حفظ التحصيل أوفلاين', c.phone || '', waMsg);
      resetPayForm(); return;
    }
    var btn = $('paySubmitBtn'); btn.disabled = true; btn.textContent = 'جاري إصدار وصل PDF...';
    callApi('addCollection', CREDS, payload).then(function(res) {
      btn.disabled = false; btn.textContent = 'حفظ وإصدار الوصل ✓'; resetPayForm();
      lastPayPdf = res; downloadPdfFile(res.pdfBase64, res.pdfName, res.downloadUrl || res.pdfUrl);
      var box = $('payInstantPdfBox'); box.style.display = 'block';
      box.innerHTML = '<div class="card" style="border:2px solid var(--primary);background:var(--accent);"><div class="card-title" style="margin-bottom:6px;">✅ تم إصدار وصل التحصيل PDF (' + esc(res.ref) + ')</div><div class="card-actions" style="margin-top:0;"><a class="btn btn-primary" href="' + res.pdfUrl + '" target="_blank">📄 فتح الوصل</a><button type="button" class="btn btn-outline" onclick="downloadLastPayPdf()">⬇️ تحميل</button><button type="button" class="btn btn-wa" onclick="sendDocWhatsApp(\'' + esc(res.clientPhone) + '\', \'وصل استلام نقدية\', \'' + esc(res.ref) + '\', \'' + res.pdfUrl + '\')">💬 واتساب</button></div></div>';
      showToast('تم إصدار وصل التحصيل PDF ✓'); window.scrollTo(0, 0); window.refreshApp();
    }).catch(function(err) {
      btn.disabled = false; btn.textContent = 'حفظ وإصدار الوصل ✓';
      if (isNetworkErr(err)) {
        enqueueOffline('addCollection', 'تحصيل ' + c.name + ' (' + fmt(amt) + ' ج.م)', payload, payload.method);
        showOfflineSavedCard('payInstantPdfBox', 'انقطع النت — حُفظ التحصيل أوفلاين', c.phone || '', waMsg);
        resetPayForm();
      } else showToast('خطأ: ' + err.message);
    });
  };
  function renderRecentReceipts() {
    var list = APP.recentReceipts || [];
    $('recentReceiptsWrap').innerHTML = !list.length ? '<div class="empty">لا توجد وصولات مسجلة بعد</div>' : list.map(function(rc) {
      var sCls = rc.status === 'معتمد' ? 'stock-ok' : (rc.status === 'مرفوض' ? 'stock-zero' : 'stock-low');
      return '<div class="card"><div class="card-top"><div><div class="card-title">' + esc(rc.recNo) + ' <span class="stock-badge ' + sCls + '">' + esc(rc.status || 'قيد المراجعة') + '</span></div><div class="card-code">' + esc(rc.date) + '</div></div><div class="amount-badge green">' + esc(rc.amount) + '</div></div>'
        + '<div class="notes-box">' + esc(rc.summary) + '</div><div class="card-actions"><a class="btn btn-primary" href="' + rc.pdfUrl + '" target="_blank">📄 فتح</a><a class="btn btn-outline" href="' + (rc.downloadUrl || rc.pdfUrl) + '" target="_blank">⬇️ تحميل</a><button class="btn btn-wa" onclick="sendDocWhatsApp(\'' + esc(rc.clientPhone) + '\', \'وصل استلام نقدية\', \'' + esc(rc.recNo) + '\', \'' + rc.pdfUrl + '\')">💬 واتساب</button></div></div>';
    }).join('');
  }
  window.updateRetPrice = function() { var p = APP && (APP.products || []).find(function(x) { return (x.code || x.name) === $('retProd').value; }); $('retPrice').value = p ? p.price : 0; };
  function resetRetForm() { $('retQty').value = '1'; $('retReason').value = ''; window.clearImgUpload('ret', 'retImageInput', 'retImgPreview', 'retImgPreviewWrap'); }
  window.submitReturn = function() {
    var c = (APP.receivables || []).find(function(x) { return x.code === $('retClient').value; }), p = (APP.products || []).find(function(x) { return (x.code || x.name) === $('retProd').value; }), qty = Number($('retQty').value);
    if (!c || !p || !qty || qty <= 0) { showToast('أكمل بيانات المرتجع'); return; }
    var payload = { clientCode: c.code, clientName: c.name, prodCode: p.code, prodName: p.name, qty: qty, price: Number($('retPrice').value), date: $('retDate').value, reason: $('retReason').value.trim(), imageBase64: IMAGES.ret };
    if (!navigator.onLine) { enqueueOffline('addReturn', 'مرتجع ' + c.name, payload, p.name + ' ×' + qty); resetRetForm(); return; }
    var btn = $('retSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الإرسال...';
    callApi('addReturn', CREDS, payload).then(function(res) { btn.disabled = false; btn.textContent = 'حفظ المرتجع ✓'; resetRetForm(); showToast('تم الإرسال (' + res.ref + ') ✓'); window.refreshApp(); })
      .catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ المرتجع ✓'; if (isNetworkErr(err)) { enqueueOffline('addReturn', 'مرتجع ' + c.name, payload, p.name + ' ×' + qty); resetRetForm(); } else showToast('خطأ: ' + err.message); });
  };
  function renderCustody() {
    $('custodyBalDisplay').textContent = fmt(APP.custodyBalance) + ' ج.م';
    var logs = APP.custodyLogs || [];
    $('custodyLogsWrap').innerHTML = !logs.length ? '<div class="empty">لا توجد حركات عهدة</div>' : ('<table><thead><tr><th>التاريخ</th><th>البيان</th><th>المبلغ</th></tr></thead><tbody>'
      + logs.map(function(l) { return '<tr><td>' + l.date + '</td><td><b>' + esc(l.category) + '</b> <span style="font-size:10px;color:#5c6b63;">(' + esc(l.rep) + ')</span></td><td class="' + (l.type === 'إضافة عهدة' ? 'tag-pay' : 'tag-inv') + '">' + (l.type === 'إضافة عهدة' ? '+' : '-') + fmt(l.amount) + ' ج.م</td></tr>'; }).join('') + '</tbody></table>');
  }
  function resetExpForm() { $('expAmount').value = ''; $('expNote').value = ''; window.clearImgUpload('exp', 'expImageInput', 'expImgPreview', 'expImgPreviewWrap'); }
  window.submitExpense = function() {
    var cat = $('expCat').value, amt = Number($('expAmount').value);
    if (!amt || amt <= 0) { showToast('أدخل المبلغ'); return; }
    if (cat.indexOf('بنزين') !== -1 && !IMAGES.exp) { showToast('تصوير عداد العربية إجباري عند تسجيل البنزين'); return; }
    var payload = { category: cat, amount: amt, date: $('expDate').value, note: $('expNote').value.trim(), imageBase64: IMAGES.exp };
    if (!navigator.onLine) { enqueueOffline('addExpense', 'مصروف ' + cat + ' (' + fmt(amt) + ' ج.م)', payload, payload.note || payload.date); resetExpForm(); return; }
    var btn = $('expSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الإرسال...';
    callApi('addExpense', CREDS, payload).then(function(res) { btn.disabled = false; btn.textContent = 'حفظ المصروف ✓'; resetExpForm(); showToast('تم الإرسال (' + res.ref + ') ✓'); window.refreshApp(); })
      .catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ المصروف ✓'; if (isNetworkErr(err)) { enqueueOffline('addExpense', 'مصروف ' + cat, payload, fmt(amt) + ' ج.م'); resetExpForm(); } else showToast('خطأ: ' + err.message); });
  };
  function resetNewCForm() { $('newcName').value = ''; $('newcPhone').value = ''; $('newcCity').value = ''; $('newcAddr').value = ''; }
  window.submitNewClient = function() {
    var name = $('newcName').value.trim(); if (!name) { showToast('أدخل اسم العميل'); return; }
    var payload = { name: name, phone: $('newcPhone').value.trim(), city: $('newcCity').value.trim(), address: $('newcAddr').value.trim(), rep: $('newcRep').value, lat: GPS_STATE.newc.lat, lng: GPS_STATE.newc.lng, direct: CURRENT_USER.role === 'admin' };
    if (!navigator.onLine) { enqueueOffline('addNewClientRequest', 'عميل جديد: ' + name, payload, payload.city || payload.phone); resetNewCForm(); return; }
    var btn = $('newcSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('addNewClientRequest', CREDS, payload).then(function(res) { btn.disabled = false; btn.textContent = CURRENT_USER.role === 'admin' ? 'إضافة العميل مباشرة ✓' : 'حفظ بيانات العميل ✓'; resetNewCForm(); showToast('تم الحفظ (' + res.ref + ') ✓'); window.refreshApp(); })
      .catch(function(err) { btn.disabled = false; if (isNetworkErr(err)) { enqueueOffline('addNewClientRequest', 'عميل جديد: ' + name, payload, payload.city); resetNewCForm(); } else showToast('خطأ: ' + err.message); });
  };

  // ===== العربية والزيارات والمنتجات والعمولات =====
  window.setCarLeg = function(leg) {
    carLeg = leg;
    $('legStartBtn').classList.toggle('active', leg === 'start'); $('legEndBtn').classList.toggle('active', leg === 'end');
    $('carStartFields').style.display = leg === 'start' ? 'block' : 'none'; $('carEndFields').style.display = leg === 'end' ? 'block' : 'none';
    $('carOdoLabel').innerHTML = (leg === 'start' ? 'قراءة العداد بداية اليوم' : 'قراءة العداد نهاية اليوم') + ' <span class="req-tag">*</span>';
    $('carSubmitBtn').textContent = leg === 'start' ? 'تسجيل بداية اليوم وخط السير ✓' : 'تسجيل نهاية اليوم بالموقع GPS ✓';
    if (leg === 'end') window.captureGPS('car');
  };
  window.updateCarPreview = function() {
    if (!APP || !APP.vehicles) return;
    var v = APP.vehicles.find(function(x) { return x.id === $('carSelect').value; }), healthEl = $('carHealthBox');
    if (v && v.lastOdo > 0) {
      $('carLastOdoLabel').textContent = 'آخر عداد: ' + fmt(v.lastOdo);
      $('carOpenTripLabel').textContent = v.openStartOdo > 0 ? ('بداية مفتوحة: ' + fmt(v.openStartOdo)) : 'لا توجد رحلة مفتوحة';
      window.setCarLeg(v.openStartOdo > 0 ? 'end' : 'start');
      var oilValTxt = v.serviceOverdue ? ('تجاوز بـ ' + fmt(Math.abs(v.kmToService)) + ' كم') : ('متبقي ' + fmt(v.kmToService) + ' كم');
      var hHtml = '<div class="kpi-grid"><div class="kpi ' + (v.serviceAlert ? 'cream-kpi' : '') + '"><div class="label">🛢️ غيار الزيت (كل ' + fmt(v.oilIntervalKm) + ' كم)</div><div class="val ' + (v.serviceAlert ? 'danger' : '') + '">' + oilValTxt + '</div></div><div class="kpi"><div class="label">آخر قراءة عداد</div><div class="val">' + fmt(v.lastOdo) + '</div></div></div>';
      if (v.serviceOverdue) hHtml += '<div class="alert-strip block" style="margin-bottom:10px;">🛢️ عاجل: تجاوزت موعد غيار الزيت عند عداد ' + fmt(v.nextServiceAt) + ' كم!</div>';
      else if (v.serviceAlert) hHtml += '<div class="alert-strip warn" style="margin-bottom:10px;">🛢️ تنبيه غيار زيت: اقترب الموعد عند عداد ' + fmt(v.nextServiceAt) + ' كم.</div>';
      healthEl.innerHTML = hHtml;
    } else { $('carLastOdoLabel').textContent = 'آخر عداد: غير مسجل'; $('carOpenTripLabel').textContent = 'جاهز'; healthEl.innerHTML = ''; }
  };
  function resetCarForm() { $('carOdoInput').value = ''; $('carRent').value = ''; $('carTo').value = ''; $('carNote').value = ''; window.clearImgUpload('car', 'carImageInput', 'carImgPreview', 'carImgPreviewWrap'); }
  window.submitVehicleLog = function() {
    var v = (APP.vehicles || []).find(function(x) { return x.id === $('carSelect').value; }), odo = $('carOdoInput').value.trim();
    if (!v || !odo || Number(odo) <= 0) { showToast('اختر العربية وأدخل العداد'); return; }
    if (CURRENT_USER.role !== 'admin' && !IMAGES.car) { showToast('تصوير عداد العربية إجباري'); return; }
    if (carLeg === 'end' && CURRENT_USER.role !== 'admin' && (GPS_STATE.car.lat === null || GPS_STATE.car.lng === null)) { showToast('حدد موقع نهاية اليوم بالـ GPS أولاً'); window.captureGPS('car'); return; }
    var payload = { leg: carLeg, vehicleId: v.id, driver: v.driver, date: $('carDate').value, odo: odo, rent: $('carRent').value.trim(), purpose: $('carPurpose').value, from: $('carFrom').value.trim(), to: $('carTo').value.trim(), status: $('carStatus').value, note: $('carNote').value.trim(), lat: GPS_STATE.car.lat, lng: GPS_STATE.car.lng, imageBase64: IMAGES.car, direct: CURRENT_USER.role === 'admin' };
    var lbl = (carLeg === 'start' ? 'بداية يوم ' : 'نهاية يوم ') + v.id;
    if (!navigator.onLine) { enqueueOffline('addVehicleLog', lbl, payload, 'عداد: ' + odo); resetCarForm(); return; }
    var btn = $('carSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الإرسال...';
    callApi('addVehicleLog', CREDS, payload).then(function(res) { btn.disabled = false; window.setCarLeg(carLeg); resetCarForm(); showToast('تم الحفظ (' + res.ref + ') ✓'); window.refreshApp(); })
      .catch(function(err) { btn.disabled = false; window.setCarLeg(carLeg); if (isNetworkErr(err)) { enqueueOffline('addVehicleLog', lbl, payload, 'عداد: ' + odo); resetCarForm(); } else showToast('خطأ: ' + err.message); });
  };
  function renderCarLogs() {
    var logs = APP.vehicleLogs || [];
    $('carLogsWrap').innerHTML = !logs.length ? '<div class="empty">لا توجد حركات مسجلة</div>' : ('<table><thead><tr><th>التاريخ</th><th>السائق / خط السير</th><th>العداد / كم</th><th>GPS</th></tr></thead><tbody>'
      + logs.map(function(l) {
        var odoTxt = (l.startOdo ? fmt(l.startOdo) : '-') + ' ← ' + (l.endOdo ? fmt(l.endOdo) : 'مفتوح');
        return '<tr><td>' + l.date + '</td><td><b>' + esc(l.driver) + '</b><div style="font-size:10px;color:#5c6b63;">' + esc((l.from || l.to) ? (l.from + ' ← ' + l.to) : l.status) + '</div></td><td>' + odoTxt + (l.km ? '<div class="tag-pay">' + fmt(l.km) + ' كم</div>' : '') + '</td><td>' + (l.mapUrl ? '<a href="' + l.mapUrl + '" target="_blank">🗺️</a>' : '-') + '</td></tr>';
      }).join('') + '</tbody></table>');
  }
  function resetVisitForm() { $('visitNewName').value = ''; $('visitPromiseDate').value = ''; $('visitNote').value = ''; window.clearImgUpload('visit', 'visitImageInput', 'visitImgPreview', 'visitImgPreviewWrap'); }
  window.submitVisit = function() {
    var selVal = $('visitClient').value, clientCode = selVal, clientName = '';
    if (selVal === 'NEW') { clientCode = 'عميل جديد'; clientName = $('visitNewName').value.trim(); if (!clientName) { showToast('اكتب اسم العميل'); return; } }
    else { var c = (APP.receivables || []).find(function(x) { return x.code === selVal; }); clientName = c ? c.name : selVal; }
    var payload = { clientCode: clientCode, clientName: clientName, outcome: $('visitOutcome').value, promiseDate: $('visitPromiseDate').value, note: $('visitNote').value.trim(), lat: GPS_STATE.visit.lat, lng: GPS_STATE.visit.lng, imageBase64: IMAGES.visit };
    if (!navigator.onLine) { enqueueOffline('addVisit', 'زيارة ' + clientName, payload, payload.outcome); resetVisitForm(); return; }
    var btn = $('visitSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('addVisit', CREDS, payload).then(function(res) { btn.disabled = false; btn.textContent = 'حفظ الزيارة بالموقع ✓'; resetVisitForm(); showToast('تم تسجيل الزيارة (' + res.ref + ') ✓'); window.refreshApp(); })
      .catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ الزيارة بالموقع ✓'; if (isNetworkErr(err)) { enqueueOffline('addVisit', 'زيارة ' + clientName, payload, payload.outcome); resetVisitForm(); } else showToast('خطأ: ' + err.message); });
  };
  function renderVisits() {
    var list = APP.recentVisits || [];
    $('visitsListWrap').innerHTML = !list.length ? '<div class="empty">لا توجد زيارات</div>' : ('<table><thead><tr><th>التاريخ</th><th>العميل / النتيجة</th><th>الموقع</th></tr></thead><tbody>'
      + list.map(function(v) { return '<tr><td>' + esc(v.time) + '</td><td><b>' + esc(v.clientName) + '</b><div style="font-size:11px;color:#1b4332;">' + esc(v.outcome) + (v.rep ? ' • ' + esc(v.rep) : '') + '</div></td><td>' + (v.mapUrl ? '<a href="' + v.mapUrl + '" target="_blank">🗺️</a>' : '-') + '</td></tr>'; }).join('') + '</tbody></table>');
  }
  window.renderProducts = function() {
    var vb = $('repVanBanner');
    if (CURRENT_USER && CURRENT_USER.role === 'rep' && (APP.vanStockList || []).length) {
      vb.style.display = 'block'; vb.innerHTML = '<div class="alert-strip info">🚚 عهدة عربيتك الحالية: <b>' + APP.vanStockList.length + ' صنف</b> — اختر فلتر «عهدة عربيتي».</div>';
    } else vb.style.display = 'none';
    var q = ($('prodSearch').value || '').trim().toLowerCase(), cat = $('prodCat').value, html = [];
    (APP.products || []).forEach(function(p) {
      if (cat && p.category !== cat) return;
      if (prodFilter === 'van' && !(p.vanQty > 0)) return;
      if (prodFilter === 'expiring' && p.expiryStatus !== 'soon' && p.expiryStatus !== 'expired') return;
      if (q && (p.name + ' ' + p.code + ' ' + p.category + ' ' + p.notes).toLowerCase().indexOf(q) === -1) return;
      var badges = '';
      if (p.vanQty > 0) badges += '<span class="stock-badge stock-van">🚚 بعربيتك: ' + fmt(p.vanQty) + '</span>';
      if (p.hasStock) badges += '<span class="stock-badge ' + (p.stock <= 0 ? 'stock-zero' : (p.stock <= p.minStock ? 'stock-low' : 'stock-ok')) + '">' + (p.stock <= 0 ? 'نفد المخزن' : ('مخزن: ' + fmt(p.stock))) + '</span>';
      if (p.expiryStatus === 'expired') badges += '<span class="stock-badge stock-zero">⛔ منتهي: ' + p.expiryDate + '</span>';
      else if (p.expiryStatus === 'soon') badges += '<span class="stock-badge stock-low">⏳ أولوية بيع (' + p.daysToExpiry + ' يوم): ' + p.expiryDate + '</span>';
      html.push('<div class="card"><div class="card-top"><div><div class="card-title">' + esc(p.name) + '</div><div class="card-code">' + esc(p.code) + ' • ' + esc(p.category) + ' • ' + esc(p.unit) + '</div><div>' + badges + '</div></div>'
        + '<div style="text-align:left;"><div class="amount-badge green">آجل: ' + fmt(p.price) + '</div><div style="font-size:11px;font-weight:700;color:var(--primary);margin-top:3px;">كاش: ' + fmt(p.cashPrice) + ' ج.م</div></div></div>'
        + (p.notes ? '<div class="notes-box">' + esc(p.notes) + '</div>' : '') + '</div>');
    });
    $('prodList').innerHTML = html.join('') || '<div class="empty">لا توجد منتجات مطابقة</div>';
  };
  window.renderCommissions = function() {
    var rep = $('commRep').value, r = (APP.commissions || []).find(function(x) { return x.rep === rep; });
    if (!r) { $('commSummary').innerHTML = '<div class="empty">لا توجد بيانات</div>'; $('commMonthly').innerHTML = ''; return; }
    $('commSummary').innerHTML = '<div class="kpi-grid"><div class="kpi"><div class="label">التحصيل النقدي</div><div class="val">' + fmt(r.netCash) + ' ج.م</div></div><div class="kpi"><div class="label">نسبة العمولة</div><div class="val">' + pct(r.rate) + '</div></div><div class="kpi"><div class="label">المستحقة</div><div class="val">' + fmt(r.earned) + ' ج.م</div></div><div class="kpi cream-kpi"><div class="label">المتبقي للصرف</div><div class="val danger">' + fmt(r.remaining) + ' ج.م</div></div></div>'
      + '<div class="card" style="font-size:12px;">المبيعات: <b>' + fmt(r.sales) + ' ج.م</b> | نسبة التحصيل: <b>' + pct(r.collPct) + '</b><br>مرتجعات مستبعدة: <b>' + fmt(r.excludedReturns) + ' ج.م</b> | المدفوع: <b>' + fmt(r.paid) + ' ج.م</b></div>';
    var mRows = (APP.monthlyCommissions || []).filter(function(m) { return m.rep === rep && (m.sales > 0 || m.netCash > 0); });
    $('commMonthly').innerHTML = mRows.length ? ('<table><thead><tr><th>الشهر</th><th>المبيعات</th><th>التحصيل</th><th>العمولة</th></tr></thead><tbody>' + mRows.map(function(m) { return '<tr><td><b>' + esc(m.month) + '</b></td><td>' + fmt(m.sales) + '</td><td>' + fmt(m.netCash) + '</td><td class="tag-pay">' + fmt(m.earned) + ' ج.م</td></tr>'; }).join('') + '</tbody></table>') : '<div class="empty">لا توجد حركات شهرية</div>';
  };

  // ===== لوحة الإدارة =====
  function renderAdminDashboard(res) {
    var list = res.pending || [], a = res.analytics || {};
    $('pendingListWrap').innerHTML = !list.length ? '<div class="empty">لا توجد طلبات معلقة حالياً ✓</div>' : list.map(function(item) {
      var imgBtn = item.imageUrl ? ('<a class="btn btn-outline" href="' + item.imageUrl + '" target="_blank">' + (item.type === 'عميل جديد' ? '🗺️ الموقع' : '📷 الصورة') + '</a>') : '';
      var pdfBtn = item.pdfUrl ? ('<a class="btn btn-outline" href="' + item.pdfUrl + '" target="_blank">📄 PDF</a>') : '';
      var editHtml = (item.editableAmount !== null && item.editableAmount !== undefined) ? ('<div class="edit-inline"><div style="font-size:10.5px;color:#5c6b63;margin-bottom:4px;">✏️ تعديل قبل الاعتماد:</div><div class="two-col"><input type="number" id="ed-amt-' + item.reqId + '" class="input-ctrl" style="margin-bottom:0;padding:7px;" value="' + item.editableAmount + '" inputmode="decimal"><input type="text" id="ed-note-' + item.reqId + '" class="input-ctrl" style="margin-bottom:0;padding:7px;" placeholder="ملاحظة" value="' + esc(item.editableNote) + '"></div></div>') : '';
      return '<div class="card"><div class="card-top"><div><div class="card-title">' + esc(item.type) + ' • ' + esc(item.reqId) + '</div><div class="card-code">' + esc(item.sentAt) + (item.submittedBy ? ' • ' + esc(item.submittedBy) : '') + '</div></div><div class="amount-badge green">' + esc(item.metric) + '</div></div><div class="notes-box">' + esc(item.summary) + '</div>' + editHtml + '<div class="card-actions">' + imgBtn + pdfBtn + '<button class="btn btn-primary" onclick="handleReview(\'' + item.reqId + '\', \'approve\', this)">موافقة ✓</button><button class="btn btn-danger" onclick="handleReview(\'' + item.reqId + '\', \'reject\', this)">رفض ✕</button></div></div>';
    }).join('');

    var vanHtml = '<div class="card"><div class="card-title" style="margin-bottom:8px;">📋 جرد عهدة بضاعة العربيات الحالية</div>';
    (a.vanInventoryByRep || []).forEach(function(rv) {
      vanHtml += '<div style="margin-bottom:10px;padding:8px;background:var(--bg);border-radius:9px;border:1px solid var(--border);"><div style="display:flex;justify-content:space-between;font-weight:700;color:var(--primary);margin-bottom:5px;"><span>👤 ' + esc(rv.rep) + '</span><span>القيمة: ' + fmt(rv.totalVal) + ' ج.م</span></div>';
      vanHtml += !rv.items.length ? '<div style="font-size:11.5px;color:var(--muted);">لا توجد بضاعة محملة حالياً</div>' : ('<table><thead><tr><th>الصنف</th><th>الكمية</th><th>القيمة</th></tr></thead><tbody>' + rv.items.map(function(it) { return '<tr><td>' + esc(it.name) + ' (' + esc(it.unit) + ')</td><td class="tag-pay">' + fmt(it.qty) + '</td><td>' + fmt(it.val) + '</td></tr>'; }).join('') + '</tbody></table>');
      vanHtml += '</div>';
    });
    $('adminVanInventoryWrap').innerHTML = vanHtml + '</div>';

    var supList = a.suppliersSummary || [], supHtml = '<div class="card"><div class="card-title" style="margin-bottom:8px;">🏭 حسابات الموردين (الدين: ' + fmt(a.totalSupplierDebt) + ' ج.م)</div>';
    supHtml += !supList.length ? '<div class="empty">لم تُسجّل فواتير موردين بعد</div>' : ('<table><thead><tr><th>المورد</th><th>مشتريات / مسدد</th><th>المتبقي</th></tr></thead><tbody>' + supList.map(function(s) {
      return '<tr><td><b>' + esc(s.name) + '</b>' + (s.nextDueDate ? ('<div style="font-size:10px;color:' + (s.overdue ? '#b91c1c;font-weight:700;' : '#5c6b63;') + '">استحقاق: ' + s.nextDueDate + '</div>') : '') + '</td><td>' + fmt(s.purchases) + ' / ' + fmt(s.paid) + '</td><td class="' + (s.balance > 0 ? 'tag-inv' : 'tag-pay') + '">' + fmt(s.balance) + ' ج.م</td></tr>';
    }).join('') + '</tbody></table>');
    $('adminSuppliersWrap').innerHTML = supHtml + '</div>';

    var aHtml = '<div class="kpi-grid"><div class="kpi"><div class="label">مبيعات ' + esc(a.monthLabel) + '</div><div class="val">' + fmt(a.monthSales) + ' ج.م</div></div>'
      + '<div class="kpi"><div class="label">مجمل ربح البضاعة</div><div class="val">' + fmt(a.monthGrossProfit) + ' ج.م</div></div>'
      + '<div class="kpi"><div class="label">مصروفات الشهر</div><div class="val danger">' + fmt(a.monthExp) + ' ج.م</div></div>'
      + '<div class="kpi cream-kpi"><div class="label">صافي الربح التقديري</div><div class="val ' + (a.monthRealNetProfit < 0 ? 'danger' : '') + '">' + fmt(a.monthRealNetProfit) + ' ج.م</div></div></div>'
      + '<div class="kpi-grid"><div class="kpi"><div class="label">تحصيل كاش (' + (a.cashRatio || 0) + '%)</div><div class="val">' + fmt(a.monthCash) + ' ج.م</div></div>'
      + '<div class="kpi"><div class="label">مستحقات الموردين</div><div class="val danger">' + fmt(a.totalSupplierDebt) + ' ج.م</div></div></div>';
    if ((a.vehicleAlerts || []).length) aHtml += '<div class="alert-strip block" style="margin-bottom:10px;">' + a.vehicleAlerts.map(esc).join('<br>') + '</div>';
    if ((a.repProfitability || []).length) aHtml += '<div class="card"><div class="card-title" style="margin-bottom:6px;">📈 ربحية كل مندوب (' + esc(a.monthLabel) + ')</div><table><thead><tr><th>المندوب</th><th>المبيعات</th><th>عمولة+مصروف</th><th>الصافي</th></tr></thead><tbody>' + a.repProfitability.map(function(rp) { return '<tr><td><b>' + esc(rp.rep) + '</b></td><td>' + fmt(rp.sales) + '</td><td class="tag-inv">' + fmt(rp.commission + rp.expenses) + '</td><td class="' + (rp.netProfit < 0 ? 'tag-inv' : 'tag-pay') + '">' + fmt(rp.netProfit) + ' ج.م</td></tr>'; }).join('') + '</tbody></table></div>';
    if ((a.routeCompliance || []).length) aHtml += '<div class="card"><div class="card-title" style="margin-bottom:6px;">📍 مطابقة خط السير وزيارات GPS اليوم</div><table><thead><tr><th>المندوب</th><th>خط السير</th><th>زيارات / GPS</th></tr></thead><tbody>' + a.routeCompliance.map(function(rc) { return '<tr><td><b>' + esc(rc.rep) + '</b></td><td>' + esc(rc.plannedRoute) + '</td><td>' + rc.visitsCount + ' (' + rc.gpsCount + ' GPS)' + (rc.endGpsUrl ? ' <a href="' + rc.endGpsUrl + '" target="_blank">🗺️</a>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
    if ((a.expiringProducts || []).length) aHtml += '<div class="card" style="border-right:4px solid var(--warn);"><div class="card-title" style="margin-bottom:6px;">⏳ رادار الصلاحية (أقل من 90 يوم)</div>' + a.expiringProducts.map(function(p) { return '<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px solid #f0ece2;"><span><b>' + esc(p.name) + '</b></span><span style="color:' + (p.status === 'expired' ? '#b91c1c' : '#b45309') + ';font-weight:700;">' + p.expiryDate + ' (' + (p.daysToExpiry <= 0 ? 'منتهي' : (p.daysToExpiry + ' يوم')) + ')</span></div>'; }).join('') + '</div>';
    if ((a.dormantClients || []).length) aHtml += '<div class="card"><div class="card-title" style="margin-bottom:6px;">😴 عملاء خاملون (+30 يوم)</div>' + a.dormantClients.slice(0, 8).map(function(d) { return '<div style="display:flex;justify-content:space-between;font-size:11.5px;padding:4px 0;border-bottom:1px solid #f0ece2;"><span><b>' + esc(d.name) + '</b> (' + esc(d.rep || '-') + ')</span><span style="color:var(--warn);">' + (d.daysDormant >= 999 ? 'لم يُزر' : (d.daysDormant + ' يوم')) + ' • ' + fmt(d.balance) + '</span></div>'; }).join('') + '</div>';
    if (a.repCustody) aHtml += '<div class="card"><div class="card-title" style="margin-bottom:6px;">💼 العهدة النقدية لكل مندوب</div>' + Object.keys(a.repCustody).map(function(rk) { return '<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px solid #f0ece2;"><span>' + esc(rk) + '</span><b>' + fmt(a.repCustody[rk]) + ' ج.م</b></div>'; }).join('') + '</div>';
    if ((a.recentCashflow || []).length) aHtml += '<div class="card"><div class="card-title" style="margin-bottom:6px;">💵 آخر حركات المصروفات والإيرادات</div><table><thead><tr><th>التاريخ</th><th>الفئة</th><th>المبلغ</th></tr></thead><tbody>' + a.recentCashflow.map(function(cf) { var isRev = cf.type.indexOf('إيراد') !== -1 || cf.type.indexOf('ايراد') !== -1; return '<tr><td>' + cf.date + '</td><td><b>' + esc(cf.category) + '</b><div style="font-size:10px;color:#5c6b63;">' + esc(cf.desc) + '</div></td><td class="' + (isRev ? 'tag-pay' : 'tag-inv') + '">' + (isRev ? '+' : '-') + fmt(cf.amount) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    $('adminAnalyticsWrap').innerHTML = aHtml;
  }

  function requireOnlineAdmin() {
    if (!navigator.onLine) { showToast('أوامر تعديل الإدارة تتطلب اتصالاً بالإنترنت'); return false; }
    return true;
  }
  function fillDiscountSettingsForm() {
    var ds = (APP && APP.discountSettings) ? APP.discountSettings : { maxRepCash: 7, maxRepCredit: 5 };
    if ($('editMaxCashDisc')) $('editMaxCashDisc').value = ds.maxRepCash;
    if ($('editMaxCreditDisc')) $('editMaxCreditDisc').value = ds.maxRepCredit;
  }
  window.saveDiscountSettings = function() {
    if (!requireOnlineAdmin()) return;
    var maxCash = Number($('editMaxCashDisc').value), maxCredit = Number($('editMaxCreditDisc').value);
    if (isNaN(maxCash) || maxCash < 0 || maxCash > 100 || isNaN(maxCredit) || maxCredit < 0 || maxCredit > 100) { showToast('أدخل نسباً بين 0 و 100'); return; }
    var btn = $('saveDiscSettingsBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('adminUpdateDiscountSettings', CREDS, { maxRepCash: maxCash, maxRepCredit: maxCredit }).then(function() {
      btn.disabled = false; btn.textContent = 'حفظ سقف الخصم للمناديب ✓'; showToast('تم تحديث سقف الخصم ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ سقف الخصم للمناديب ✓'; showToast('خطأ: ' + err.message); });
  };
  window.handleReview = function(reqId, action, btn) {
    if (!requireOnlineAdmin()) return;
    btn.disabled = true; btn.textContent = '...';
    var amtEl = $('ed-amt-' + reqId), noteEl = $('ed-note-' + reqId);
    var edits = (amtEl || noteEl) ? { amount: amtEl ? amtEl.value : undefined, note: noteEl ? noteEl.value : undefined } : null;
    callApi('processPendingRequest', CREDS, { reqId: reqId, action: action, edits: edits }).then(function(res) {
      showToast(action === 'approve' ? ('تم الاعتماد (' + res.officialRef + ') ✓') : 'تم الرفض');
      if (res.pdfUrl) {
        var box = $('lastApprovedPdfBox'); box.style.display = 'block';
        box.innerHTML = '<div class="alert-strip info" style="display:flex;justify-content:space-between;align-items:center;"><span>✅ مستند ' + esc(res.officialRef) + ' جاهز PDF</span><a class="btn btn-primary" style="flex:0 0 auto;padding:6px 10px;" href="' + res.pdfUrl + '" target="_blank">فتح PDF</a></div>';
      }
      window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = action === 'approve' ? 'موافقة ✓' : 'رفض ✕'; showToast('خطأ: ' + err.message); });
  };
  window.submitVanTransfer = function() {
    if (!requireOnlineAdmin()) return;
    var qty = Number($('vanQtyInput').value); if (!qty || qty <= 0) { showToast('أدخل كمية صحيحة'); return; }
    var btn = $('vanSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري التنفيذ...';
    callApi('adminTransferVanStock', CREDS, { rep: $('vanRepSel').value, direction: $('vanDirSel').value, prodKey: $('vanProdSel').value, qty: qty, note: $('vanNoteInput').value.trim() }).then(function(res) {
      btn.disabled = false; btn.textContent = 'تنفيذ الإذن وتحديث الجرد ✓'; $('vanQtyInput').value = '1'; $('vanNoteInput').value = ''; showToast('تم التنفيذ (' + res.ref + ') ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'تنفيذ الإذن وتحديث الجرد ✓'; showToast('خطأ: ' + err.message); });
  };
  window.submitSupplierTx = function() {
    if (!requireOnlineAdmin()) return;
    var sup = $('supName').value.trim(); if (!sup) { showToast('اكتب اسم المورد'); return; }
    var btn = $('supSubmitBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('adminAddSupplierTx', CREDS, { supplier: sup, txType: supTxType, date: $('supDate').value, prodKey: $('supProdSel').value, qty: $('supQty').value, unitCost: $('supCost').value, paidNow: $('supPaidNow').value, dueDate: $('supDueDate').value, expiryDate: $('supExpiryDate').value, amount: $('supPayAmount').value, method: $('supMethod').value, note: $('supNote').value.trim() }).then(function(res) {
      btn.disabled = false; btn.textContent = 'حفظ حركة المورد وتحديث المخزون ✓'; $('supQty').value = ''; $('supCost').value = ''; $('supPaidNow').value = '0'; $('supPayAmount').value = ''; $('supNote').value = ''; showToast('تم التسجيل (' + res.ref + ') ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ حركة المورد وتحديث المخزون ✓'; showToast('خطأ: ' + err.message); });
  };
  window.fillEditVehForm = function() {
    var v = APP && (APP.vehicles || []).find(function(x) { return x.id === $('editVehSel').value; }); if (!v) return;
    $('editVehOilInt').value = v.oilIntervalKm || 5000; $('editVehLastOil').value = v.lastOilOdo || v.lastOdo || ''; $('editVehRent').value = v.defaultRent || '';
  };
  window.saveVehicleSettings = function() {
    if (!requireOnlineAdmin()) return;
    var vId = $('editVehSel').value; if (!vId) return;
    var btn = $('saveVehEditBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('adminUpdateVehicleSettings', CREDS, { vehicleId: vId, oilIntervalKm: $('editVehOilInt').value, lastOilOdo: $('editVehLastOil').value, defaultRent: $('editVehRent').value }).then(function() {
      btn.disabled = false; btn.textContent = 'حفظ إعدادات العربية وغيار الزيت ✓'; showToast('تم الحفظ ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ إعدادات العربية وغيار الزيت ✓'; showToast('خطأ: ' + err.message); });
  };
  window.submitAdminCashflow = function() {
    if (!requireOnlineAdmin()) return;
    var cat = $('cfCat').value, amt = Number($('cfAmount').value);
    if (!amt || amt <= 0) { showToast('أدخل المبلغ'); return; }
    if (cat.indexOf('بنزين') !== -1 && !IMAGES.cf) { showToast('تصوير عداد العربية إجباري مع البنزين'); return; }
    var btn = $('saveCfBtn'); btn.disabled = true; btn.textContent = 'جاري التسجيل...';
    callApi('adminAddCashflow', CREDS, { type: $('cfType').value, category: cat, amount: amt, date: $('cfDate').value, vehicleId: $('cfVehSel').value, method: $('cfMethod').value, oilOdo: $('cfOilOdo').value, description: $('cfDesc').value.trim(), imageBase64: IMAGES.cf }).then(function(res) {
      btn.disabled = false; btn.textContent = 'تسجيل في المصروفات والإيرادات ✓'; $('cfAmount').value = ''; $('cfDesc').value = ''; $('cfOilOdo').value = ''; window.clearImgUpload('cf', 'cfImageInput', 'cfImgPreview', 'cfImgPreviewWrap'); showToast('تم التسجيل (' + res.ref + ') ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'تسجيل في المصروفات والإيرادات ✓'; showToast('خطأ: ' + err.message); });
  };
  window.fillEditProdForm = function() {
    var p = APP && (APP.products || []).find(function(x) { return (x.code || x.name) === $('editProdSel').value; }); if (!p) return;
    $('editProdPrice').value = p.price || ''; $('editProdCashPrice').value = p.cashPrice || ''; $('editProdCostPrice').value = p.costPrice || ''; $('editProdStock').value = p.hasStock ? p.stock : ''; $('editProdExpiry').value = p.expiryDate || '';
  };
  window.saveProductEdit = function() {
    if (!requireOnlineAdmin()) return;
    var key = $('editProdSel').value; if (!key) return;
    var btn = $('saveProdEditBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('adminUpdateProduct', CREDS, { key: key, price: $('editProdPrice').value, cashPrice: $('editProdCashPrice').value, costPrice: $('editProdCostPrice').value, stock: $('editProdStock').value, expiryDate: $('editProdExpiry').value }).then(function(res) {
      btn.disabled = false; btn.textContent = 'حفظ تعديل المنتج ✓'; showToast(res.msg || 'تم التحديث ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ تعديل المنتج ✓'; showToast('خطأ: ' + err.message); });
  };
  window.fillEditClientForm = function() {
    var c = APP && (APP.receivables || []).find(function(x) { return x.code === $('editClientSel').value; }); if (!c) return;
    $('editClientLimit').value = c.creditLimit || ''; $('editClientPhone').value = c.phone || ''; $('editClientCity').value = c.city || '';
    if (c.rep) $('editClientRep').value = c.rep;
  };
  window.saveClientEdit = function() {
    if (!requireOnlineAdmin()) return;
    var code = $('editClientSel').value; if (!code) return;
    var btn = $('saveClientEditBtn'); btn.disabled = true; btn.textContent = 'جاري الحفظ...';
    callApi('adminUpdateClient', CREDS, { code: code, creditLimit: $('editClientLimit').value, rep: $('editClientRep').value, phone: $('editClientPhone').value, city: $('editClientCity').value }).then(function() {
      btn.disabled = false; btn.textContent = 'حفظ تعديل العميل ✓'; showToast('تم التحديث ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'حفظ تعديل العميل ✓'; showToast('خطأ: ' + err.message); });
  };
  window.submitCustodyTopUp = function() {
    if (!requireOnlineAdmin()) return;
    var amt = Number($('topupAmt').value); if (!amt || amt <= 0) { showToast('أدخل المبلغ'); return; }
    var btn = $('topupBtn'); btn.disabled = true; btn.textContent = 'جاري الإضافة...';
    callApi('addCustodyTopUp', CREDS, { amount: amt, rep: $('topupRepSel').value, note: $('topupNote').value.trim() }).then(function(res) {
      btn.disabled = false; btn.textContent = 'إضافة للعهدة ✓'; $('topupAmt').value = ''; $('topupNote').value = ''; showToast('تمت تغذية العهدة (' + res.ref + ') ✓'); window.refreshApp();
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'إضافة للعهدة ✓'; showToast('خطأ: ' + err.message); });
  };
  window.triggerEveningReportNow = function() {
    if (!requireOnlineAdmin()) return;
    var btn = $('sendReportBtn'); btn.disabled = true; btn.textContent = 'جاري الإرسال...';
    callApi('sendDailyEveningReportByAdmin', CREDS, {}).then(function() {
      btn.disabled = false; btn.textContent = 'إرسال ملخص اليوم الآن على إيميلي'; showToast('تم إرسال التقرير ✓');
    }).catch(function(err) { btn.disabled = false; btn.textContent = 'إرسال ملخص اليوم الآن على إيميلي'; showToast('خطأ: ' + err.message); });
  };

  bootApp();
})();
