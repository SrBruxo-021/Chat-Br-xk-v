'use strict';

(function () {
  const els = {
    profileToggleBtn: document.getElementById('profileToggleBtn'),
    loginBtn: document.getElementById('loginBtn'),
    logoutBtn: document.getElementById('logoutBtn'),
    userBadge: document.getElementById('userBadge'),
    userBadgeName: document.getElementById('userBadgeName'),
    userBadgeAvatar: document.getElementById('userBadgeAvatar'),

    profilePanel: document.getElementById('profilePanel'),
    profileAvatarInput: document.getElementById('profileAvatarInput'),
    profileAvatarPreview: document.getElementById('profileAvatarPreview'),
    displayNameInput: document.getElementById('displayNameInput'),
    saveProfileBtn: document.getElementById('saveProfileBtn'),

    messages: document.getElementById('messages'),
    messageForm: document.getElementById('messageForm'),
    messageInput: document.getElementById('messageInput'),

    authModal: document.getElementById('authModal'),
    modalClose: document.getElementById('modalClose'),
    loginView: document.getElementById('loginView'),
    signupView: document.getElementById('signupView'),
    gotoSignup: document.getElementById('gotoSignup'),
    gotoLogin: document.getElementById('gotoLogin'),
    loginForm: document.getElementById('loginForm'),
    signupForm: document.getElementById('signupForm'),

    setupBanner: document.getElementById('setupBanner'),
  };

  const state = {
    db: null,
    messagesRef: null,
    usersRef: null,
    profilesRef: null,
    currentUser: null, 
    profileCache: new Map(), 
    unsubMessages: null,
    
    localMode: false,
    bc: null, 
    renderedIds: new Set(), 
  };

  function qs(sel, el) { return (el || document).querySelector(sel); }
  function createEl(tag, cls) { const e = document.createElement(tag); if (cls) e.className = cls; return e; }
  function formatTime(date) {
    try {
      return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(date);
    } catch { return ''; }
  }
  function isConfiguredFirebase() {
    try {
      if (!window.firebase || !window.FIREBASE_CONFIG) return false;
      const joined = Object.values(window.FIREBASE_CONFIG).join('');
      return !joined.includes('{{');
    } catch { return false; }
  }
  async function sha256(str) {
    const enc = new TextEncoder();
    const buf = await crypto.subtle.digest('SHA-256', enc.encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function clampStr(s, n) { return (s || '').slice(0, n); }

  const LOCAL_KEYS = {
    users: 'BrüxKov_users',
    profiles: 'Brüxkov_profiles',
    msgs: 'BrüxKov_messages',
  };
  function readLocalJSON(key, def) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : def;
    } catch { return def; }
  }
  function writeLocalJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }
  function ensureLocalInit() {
    if (!localStorage.getItem(LOCAL_KEYS.users)) writeLocalJSON(LOCAL_KEYS.users, {});
    if (!localStorage.getItem(LOCAL_KEYS.profiles)) writeLocalJSON(LOCAL_KEYS.profiles, {});
    if (!localStorage.getItem(LOCAL_KEYS.msgs)) writeLocalJSON(LOCAL_KEYS.msgs, []);
  }
 
  async function fileToAvatarDataURL(file, size = 256) {
    if (!file) return '';
    const img = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const s = Math.min(img.width, img.height);
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
  
    ctx.fillStyle = '#0b1118';
    ctx.fillRect(0,0,size,size);
   
    const sx = (img.width - s) / 2;
    const sy = (img.height - s) / 2;
    ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
 
    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    return dataUrl;
  }

  function openModal(view) {
    els.authModal.classList.remove('hidden');
    if (view === 'signup') {
      els.signupView.classList.remove('hidden');
      els.loginView.classList.add('hidden');
    } else {
      els.signupView.classList.add('hidden');
      els.loginView.classList.remove('hidden');
    }
    setTimeout(() => qs('input', view === 'signup' ? els.signupView : els.loginView)?.focus(), 0);
  }
  function closeModal() { els.authModal.classList.add('hidden'); }

  function updateAuthUI() {
    const logged = !!state.currentUser;
    els.loginBtn.hidden = logged;
    els.userBadge.hidden = !logged;
    if (logged) {
      const { username } = state.currentUser;
      els.userBadgeName.textContent = username;
      
      getProfile(username).then(p => {
        els.userBadgeAvatar.src = p?.photoDataUrl || './assets/default-avatar.svg';
      });
    }
  }

  function toggleProfilePanel() {
    const isOpen = els.profilePanel.classList.toggle('open');
    els.profileToggleBtn.setAttribute('aria-expanded', String(isOpen));
  }

  async function loadSession() {
    const username = localStorage.getItem('Brüxkov_user');
    const displayName = localStorage.getItem('BrüxKov_displayName');
    if (username) {
      state.currentUser = { username, displayName: displayName || username };
    }
  }
  function saveSession(u) {
    localStorage.setItem('Brüxkov_user', u.username);
    localStorage.setItem('Brüxkov_displayName', u.displayName || u.username);
  }
  function clearSession() {
    localStorage.removeItem('Brüxkov_user');
    localStorage.removeItem('Brüxkov_displayName');
  }

  function initFirebase() {
    if (!isConfiguredFirebase()) {
      
      state.localMode = true;
      ensureLocalInit();
      els.setupBanner.classList.add('hidden'); 
      els.messageInput.disabled = false;
      els.messageInput.placeholder = 'Mensagem';
      setupLocalBackend();
      subscribeMessages(); 
      return;
    }
    try {
      firebase.initializeApp(window.FIREBASE_CONFIG);
      state.db = firebase.firestore();
      state.messagesRef = state.db.collection('channels').doc('Brüxkov').collection('messages');
      state.usersRef = state.db.collection('users');
      state.profilesRef = state.db.collection('profiles');
    } catch (e) {
      console.error('Erro ao iniciar Firebase:', e);
     
      state.localMode = true;
      ensureLocalInit();
      els.setupBanner.classList.add('hidden');
      setupLocalBackend();
      subscribeMessages();
      return;
    }
    subscribeMessages();
  }

  function subscribeMessages() {
    if (state.localMode) return subscribeMessagesLocal();
    if (!state.messagesRef) return;
    if (state.unsubMessages) { state.unsubMessages(); }
    state.unsubMessages = state.messagesRef.orderBy('ts', 'asc').limit(300)
      .onSnapshot(snap => {
       
        snap.docChanges().forEach(change => {
          if (change.type === 'added') {
            renderMessageDoc(change.doc);
          }
        });
        
        scrollMessagesToEnd();
      }, err => console.error('Erro snapshot:', err));
  }

  function setupLocalBackend() {
    try { state.bc = new BroadcastChannel('Brüxkov_chat'); } catch { state.bc = null; }
    if (state.bc) {
      state.bc.onmessage = (ev) => {
        if (!ev?.data) return;
        if (ev.data.type === 'new-message') {
          const m = ev.data.message;
          if (!m?.id || state.renderedIds.has(m.id)) return;
          state.renderedIds.add(m.id);
          renderMessageDoc({ data: () => m });
          scrollMessagesToEnd();
        }
      };
    }

    window.addEventListener('storage', (e) => {
      if (e.key === LOCAL_KEYS.msgs) {
       
        renderAllLocal();
      }
    });
  }

  function subscribeMessagesLocal() {
    renderAllLocal();
  }

  function renderAllLocal() {
    const list = readLocalJSON(LOCAL_KEYS.msgs, []);
    list.sort((a,b) => (a.ts||0) - (b.ts||0));
   
    for (const m of list) {
      if (!m?.id || state.renderedIds.has(m.id)) continue;
      state.renderedIds.add(m.id);
      renderMessageDoc({ data: () => m });
    }
    scrollMessagesToEnd();
  }

  function addLocalMessage(text, from) {
    const msgs = readLocalJSON(LOCAL_KEYS.msgs, []);
    const m = {
      id: 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
      text: clampStr(text, 500),
      from,
      ts: Date.now(),
    };
    msgs.push(m);
    writeLocalJSON(LOCAL_KEYS.msgs, msgs);
    
    if (!state.renderedIds.has(m.id)) {
      state.renderedIds.add(m.id);
      renderMessageDoc({ data: () => m });
      scrollMessagesToEnd();
    }
    
    try { state.bc?.postMessage({ type: 'new-message', message: m }); } catch {}
  }

  function scrollMessagesToEnd() {
    
    const el = els.messages;
    const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (nearEnd) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }

  async function renderMessageDoc(doc) {
    const data = doc.data();
    const username = data.from || 'desconhecido';
    const text = clampStr(data.text, 500);
    const ts = data.ts?.toDate ? data.ts.toDate() : (typeof data.ts === 'number' ? new Date(data.ts) : new Date());
    const isMe = !!state.currentUser && state.currentUser.username === username;

    const li = createEl('li', 'message ' + (isMe ? 'me' : 'other'));

    const avatar = createEl('img', 'avatar');
    const profile = await getProfile(username);
    avatar.src = profile?.photoDataUrl || './assets/default-avatar.svg';

    const bubble = createEl('div', 'bubble');
    const p = createEl('div');
    p.textContent = text;
    bubble.appendChild(p);

    const meta = createEl('div', 'meta');
    if (!isMe) {
      const name = createEl('span', 'name');
      name.textContent = profile?.displayName || username;
      meta.appendChild(name);
    }
    const time = createEl('span', 'time');
    time.textContent = formatTime(ts);
    meta.appendChild(time);
    bubble.appendChild(meta);

    if (isMe) {
      li.appendChild(bubble);
      li.appendChild(avatar);
    } else {
      li.appendChild(avatar);
      li.appendChild(bubble);
    }

    els.messages.appendChild(li);
  }

  async function getProfile(username) {
    if (!username) return null;
    if (state.profileCache.has(username)) return state.profileCache.get(username);

    if (state.localMode) {
      ensureLocalInit();
      const profiles = readLocalJSON(LOCAL_KEYS.profiles, {});
      const data = profiles[username] || { displayName: username, photoDataUrl: '' };
      state.profileCache.set(username, data);
      return data;
    }

    if (!state.profilesRef) return null; 
    try {
      const snap = await state.profilesRef.doc(username).get();
      const data = snap.exists ? snap.data() : { displayName: username, photoDataUrl: '' };
      state.profileCache.set(username, data);
      return data;
    } catch (e) {
      console.warn('getProfile erro', e);
      return { displayName: username, photoDataUrl: '' };
    }
  }

  els.profileToggleBtn?.addEventListener('click', toggleProfilePanel);
  els.loginBtn?.addEventListener('click', () => openModal('login'));
  els.modalClose?.addEventListener('click', closeModal);
  els.gotoSignup?.addEventListener('click', () => openModal('signup'));
  els.gotoLogin?.addEventListener('click', () => openModal('login'));

  els.logoutBtn?.addEventListener('click', () => {
    state.currentUser = null;
    clearSession();
    updateAuthUI();
  });

  els.loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = (e.target.username.value || '').trim();
    const password = e.target.password.value || '';
    if (!/^[a-zA-Z0-9._-]{3,}$/.test(username)) return alert('Nome de usuário inválido.');

    if (state.localMode) {
      ensureLocalInit();
      const users = readLocalJSON(LOCAL_KEYS.users, {});
      const user = users[username];
      if (!user) return alert('Usuário não encontrado.');
      const hash = await sha256(password + '|BRÜXKOV_SALT_V1');
      if (user.passwordHash !== hash) return alert('Senha incorreta.');

      state.currentUser = { username, displayName: user.displayName || username };
      saveSession(state.currentUser);
      updateAuthUI();
      const p = await getProfile(username);
      els.profileAvatarPreview.src = p?.photoDataUrl || './assets/default-avatar.svg';
      els.displayNameInput.value = p?.displayName || username;
      closeModal();
      return;
    }

    if (!state.usersRef) return alert('Configure o Firebase para entrar.');
    try {
      const doc = await state.usersRef.doc(username).get();
      if (!doc.exists) return alert('Usuário não encontrado.');
      const user = doc.data();
      const hash = await sha256(password + '|BRÜXKOV_SALT_V1');
      if (user.passwordHash !== hash) return alert('Senha incorreta.');

      state.currentUser = { username, displayName: user.displayName || username };
      saveSession(state.currentUser);
      updateAuthUI();
     
      getProfile(username).then(p => {
        els.profileAvatarPreview.src = p?.photoDataUrl || './assets/default-avatar.svg';
        els.displayNameInput.value = p?.displayName || username;
      });
      closeModal();
    } catch (err) {
      console.error(err);
      alert('Falha ao entrar.');
    }
  });

  els.signupForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = (e.target.username.value || '').trim();
    const password = e.target.password.value || '';
    if (!/^[a-zA-Z0-9._-]{3,}$/.test(username)) return alert('Nome de usuário inválido.');
    if ((password || '').length < 6) return alert('Senha muito curta.');

    if (state.localMode) {
      ensureLocalInit();
      const users = readLocalJSON(LOCAL_KEYS.users, {});
      if (users[username]) return alert('Usuário já existe.');
      const hash = await sha256(password + '|BRÜXKOV_SALT_V1');
      const displayName = username;
      users[username] = { passwordHash: hash, displayName };
      writeLocalJSON(LOCAL_KEYS.users, users);

      const profiles = readLocalJSON(LOCAL_KEYS.profiles, {});
      profiles[username] = { displayName, photoDataUrl: '' };
      writeLocalJSON(LOCAL_KEYS.profiles, profiles);

      state.currentUser = { username, displayName };
      saveSession(state.currentUser);
      updateAuthUI();
      els.profileAvatarPreview.src = './assets/default-avatar.svg';
      els.displayNameInput.value = displayName;
      closeModal();
      alert('Conta criada com sucesso!');
      return;
    }

    if (!state.usersRef || !state.profilesRef) return alert('Configure o Firebase para criar conta.');
    try {
      const doc = await state.usersRef.doc(username).get();
      if (doc.exists) return alert('Usuário já existe.');
      const hash = await sha256(password + '|BRÜXKOV_SALT_V1');
      const displayName = username;

      await state.usersRef.doc(username).set({ passwordHash: hash, displayName, createdAt: firebase.firestore.FieldValue.serverTimestamp() });
      await state.profilesRef.doc(username).set({ displayName, photoDataUrl: '', updatedAt: firebase.firestore.FieldValue.serverTimestamp() });

      state.currentUser = { username, displayName };
      saveSession(state.currentUser);
      updateAuthUI();
     
      els.profileAvatarPreview.src = './assets/default-avatar.svg';
      els.displayNameInput.value = displayName;
      closeModal();
      alert('Conta criada com sucesso!');
    } catch (err) {
      console.error(err);
      alert('Não foi possível criar sua conta.');
    }
  });

  els.saveProfileBtn?.addEventListener('click', async () => {
    if (!state.currentUser) return alert('Entre para salvar seu perfil.');
    const username = state.currentUser.username;
    const displayName = clampStr(els.displayNameInput.value.trim() || username, 32);

    let photoDataUrl = null;
    const file = els.profileAvatarInput.files?.[0];
    if (file) {
      photoDataUrl = await fileToAvatarDataURL(file, 256);
    }

    const cur = await getProfile(username) || {};
    const newDataCommon = {
      displayName,
      photoDataUrl: photoDataUrl != null ? photoDataUrl : (cur.photoDataUrl || ''),
    };

    if (state.localMode) {
      ensureLocalInit();
      const profiles = readLocalJSON(LOCAL_KEYS.profiles, {});
      profiles[username] = { ...profiles[username], ...newDataCommon };
      writeLocalJSON(LOCAL_KEYS.profiles, profiles);
      state.profileCache.set(username, profiles[username]);
      els.userBadgeName.textContent = username;
      els.userBadgeAvatar.src = profiles[username].photoDataUrl || './assets/default-avatar.svg';
      els.profileAvatarPreview.src = profiles[username].photoDataUrl || './assets/default-avatar.svg';
      alert('Perfil atualizado!');
      return;
    }

    if (!state.profilesRef) return alert('Configure o Firebase.');
    const newData = { ...newDataCommon, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    try {
      await state.profilesRef.doc(username).set(newData, { merge: true });
      state.profileCache.set(username, newData);
      els.userBadgeName.textContent = username;
      els.userBadgeAvatar.src = newData.photoDataUrl || './assets/default-avatar.svg';
      els.profileAvatarPreview.src = newData.photoDataUrl || './assets/default-avatar.svg';
      alert('Perfil atualizado!');
    } catch (e) {
      console.error(e);
      alert('Não foi possível salvar o perfil.');
    }
  });

  els.messageForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.currentUser) return alert('Entre para enviar mensagens.');
    const text = (els.messageInput.value || '').trim();
    if (!text) return;

    const from = state.currentUser.username;

    if (state.localMode) {
      addLocalMessage(text, from);
      els.messageInput.value = '';
      return;
    }

    if (!state.messagesRef) return alert('Configure o Firebase.');
    const profile = await getProfile(from);
    try {
      await state.messagesRef.add({
        text: clampStr(text, 500),
        from,
        displayName: profile?.displayName || from,
        ts: firebase.firestore.FieldValue.serverTimestamp(),
      });
      els.messageInput.value = '';
      scrollMessagesToEnd();
    } catch (e2) {
      console.error(e2);
      alert('Falha ao enviar.');
    }
  });

  els.profileAvatarInput?.addEventListener('change', async () => {
    const file = els.profileAvatarInput.files?.[0];
    if (!file) return;
    els.profileAvatarPreview.src = URL.createObjectURL(file);
  });


  (async function start() {
    await loadSession();
    updateAuthUI();
    initFirebase();

    if (state.currentUser) {
 
      const p = await getProfile(state.currentUser.username);
      els.profileAvatarPreview.src = p?.photoDataUrl || './assets/default-avatar.svg';
      els.displayNameInput.value = p?.displayName || state.currentUser.username;
    }
  })();
})();
