// GBZ Chat — main entry: boot, live config, auth, app shell, settings, app lock, presence, deep links.
import {
  auth, db, doc, onSnapshot, updateDoc, runTransaction, serverTimestamp, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, sendPasswordResetEmail, sendEmailVerification, deleteUser, GoogleAuthProvider,
  signInWithPopup, onAuthStateChanged
} from "./fb.js";
import {
  S, DEFAULT_CFG, deepMerge, feat, h, icon, avatarEl, verifiedBadge, $, $$, ls, on, emit, toast, friendlyError, UserError,
  openSheet, actionSheet, confirmDlg, promptDlg, toggleRow, compressImage, pickImageFile, sha256, randCode, copyText,
  shareOrCopy, AVATAR_EMOJIS, getUser
} from "./utils.js";
import { startChats, stopChats, mountChats, totalUnread, openDirectByUsername, joinByCode, openStarred, toggleBlock } from "./chat.js";
import { mountStatus, mountChannels, stopSocial } from "./social.js";
import { openGate, probeOwner, sanitizeTheme } from "./owner.js";

const RESERVED = ['admin', 'administrator', 'owner', 'support', 'system', 'gbz', 'root', 'moderator'];
const TABS = [['chats', 'Chats', 'chat'], ['status', 'Status', 'status'], ['channels', 'Channels', 'channel'], ['settings', 'Settings', 'settings']];
const ACCENTS = ['#128c7e', '#0984e3', '#6c5ce7', '#e84393', '#e17055', '#d63031', '#00b894', '#636e72'];
const WALLS = [['doodle', 'Doodle'], ['dots', 'Dots'], ['mint', 'Mint'], ['dusk', 'Dusk'], ['ocean', 'Ocean'], ['none', 'None']];
let started = false, unsubMe = null, hb = null, lastSig = '', lastBeat = 0, hiddenAt = 0;

// ====================================================================== boot helpers
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('./sw.js').catch(() => {});
const offline = $('#offline');
const syncOnline = () => { offline.hidden = navigator.onLine; };
window.addEventListener('online', syncOnline); window.addEventListener('offline', syncOnline); syncOnline();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());
on('themePreview', (t) => applyTheme(t));

// ====================================================================== theme + live config
function applyTheme(preview) {
  const mode = ls.get('theme', 'auto');
  const dark = mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.body.dataset.wall = ls.get('wall', 'doodle');
  let t = {}; try { t = sanitizeTheme(preview || S.cfg.theme || {}); } catch { t = {}; }
  const st = document.documentElement.style;
  const set = (k, v) => { if (v == null) st.removeProperty(k); else st.setProperty(k, v); };
  const accent = t.primary || ls.get('accent', null);
  set('--accent', accent || null); set('--out', t.sent || null); set('--in', t.received || null);
  set('--surface', t.surface || null); set('--bg', t.background || null);
  set('--radius', t.radius != null ? t.radius + 'px' : null); set('--fs', t.fontScale != null ? String(t.fontScale) : null);
  const meta = $('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', accent || '#128c7e');
}

const cfgRef = doc(db, 'app_config', 'main');
onSnapshot(cfgRef, (snap) => {
  const prev = JSON.stringify([S.cfg.features, S.cfg.app]);
  S.cfg = deepMerge(DEFAULT_CFG, snap.exists() ? snap.data() : {});
  applyConfig(JSON.stringify([S.cfg.features, S.cfg.app]) !== prev);
}, () => applyConfig(false));

function applyConfig(rerender) {
  const a = S.cfg.app;
  document.title = a.name;
  $$('[data-app-name]').forEach((e) => { e.textContent = a.name; });
  $('#empty-tagline').textContent = a.tagline || 'Select a chat to start messaging.';
  const tag = $('#auth-tag'); if (tag) tag.textContent = a.tagline;
  const bn = S.cfg.banner, b = $('#banner');
  if (bn.enabled && bn.text) { b.hidden = false; b.textContent = bn.text; b.style.background = /^#[0-9a-fA-F]{3,8}$/.test(bn.color) ? bn.color : ''; } else b.hidden = true;
  applyTheme();
  const g = $('#g-btn'); if (g) g.hidden = !feat('google');
  renderBlocker();
  if (rerender && started && S.tab !== 'chats') renderTab();
  emit('cfg');
}
async function renderBlocker() {
  const el = $('#maint');
  const card = (title, msg, extra) => { el.replaceChildren(h('div', { class: 'auth-card maint-card' }, h('div', { class: 'auth-logo', text: '🛠️' }), h('h2', { text: title }), h('p', { class: 'muted', text: msg }), extra)); el.hidden = false; };
  if (S.me && S.me.banned) return card('Account suspended', 'Your account has been suspended. Contact the app owner if you think this is a mistake.', h('button', { class: 'btn ghost', onclick: () => signOut(auth) }, 'Sign out'));
  const m = S.cfg.maintenance;
  if (!m.enabled) { el.hidden = true; return; }
  if (S.user && S.user.emailVerified && S.ownerChecked !== S.user.uid) { S.ownerChecked = S.user.uid; S.isOwner = await probeOwner(); }
  if (S.isOwner) { el.hidden = true; return; }
  card(S.cfg.app.name, m.message, h('button', { class: 'btn ghost', onclick: () => location.reload() }, 'Try again'));
}

// ====================================================================== auth screens
const validUser = (u) => /^[a-z0-9_]{3,20}$/.test(u) && !RESERVED.includes(u);
function showAuth(mode = 'login') {
  const q = location.search; if (/[?&](chat|join)=/.test(q)) { try { sessionStorage.setItem('gbz_pending', q); } catch {} }
  $('#app').hidden = true; $('#auth').hidden = false; renderAuth(mode);
}
function renderAuth(mode) {
  const el = $('#auth'), a = S.cfg.app, err = h('div', { class: 'err', role: 'alert' });
  const card = h('div', { class: 'auth-card' }, h('div', { class: 'auth-logo', text: '💬' }), h('div', { class: 'auth-title', 'data-app-name': '', text: a.name }), h('p', { class: 'auth-tag', id: 'auth-tag', text: a.tagline }));
  const busy = (btn, fn) => async () => { err.textContent = ''; btn.disabled = true; try { await fn(); } catch (e) { err.textContent = friendlyError(e); } btn.disabled = false; };
  const mk = (label, o) => h('label', { class: 'field' }, h('span', { text: label }), h('input', { class: 'inp', ...o }));
  const val = (f) => f.querySelector('input').value;
  if (mode === 'login' || mode === 'signup') {
    card.append(h('div', { class: 'tabs2' }, h('button', { class: mode === 'login' ? 'on' : '', onclick: () => renderAuth('login') }, 'Log in'), h('button', { class: mode === 'signup' ? 'on' : '', onclick: () => renderAuth('signup') }, 'Sign up')));
  }
  if (mode === 'login') {
    const em = mk('Email', { type: 'email', autocomplete: 'username', inputmode: 'email' }), pw = mk('Password', { type: 'password', autocomplete: 'current-password' });
    const btn = h('button', { class: 'btn block' }, 'Log in');
    btn.onclick = busy(btn, async () => { await signInWithEmailAndPassword(auth, val(em).trim(), val(pw)); });
    pw.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
    card.append(em, pw, err, btn, h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: () => renderAuth('reset') }, 'Forgot password?')),
      h('div', { class: 'divider', text: 'or' }), h('button', { class: 'btn ghost block', id: 'g-btn', hidden: !feat('google'), onclick: busy(btn, googleLogin) }, 'Continue with Google'));
  } else if (mode === 'signup') {
    const open = feat('registrations');
    const nm = mk('Display name', { maxlength: 50, autocomplete: 'name' }), un = mk('Username (unique)', { maxlength: 20, autocapitalize: 'none', autocomplete: 'off', placeholder: 'e.g. ghassan_zia' });
    const em = mk('Email', { type: 'email', autocomplete: 'email' }), pw = mk('Password (6+ characters)', { type: 'password', autocomplete: 'new-password' });
    un.querySelector('input').addEventListener('input', (e) => { e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); });
    const btn = h('button', { class: 'btn block', disabled: !open }, 'Create account');
    btn.onclick = busy(btn, () => doSignup(val(nm).trim(), val(un).trim(), val(em).trim(), val(pw)));
    card.append(open ? null : h('p', { class: 'err', text: 'New registrations are currently closed.' }), nm, un, em, pw, err, btn);
  } else if (mode === 'reset') {
    const em = mk('Email', { type: 'email', autocomplete: 'username' });
    const btn = h('button', { class: 'btn block' }, 'Send reset email');
    btn.onclick = busy(btn, async () => { await sendPasswordResetEmail(auth, val(em).trim()); toast('If that email is registered, a reset link was sent.', 'ok'); renderAuth('login'); });
    card.append(h('h3', { class: 'center', text: 'Reset password' }), em, err, btn, h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: () => renderAuth('login') }, 'Back to log in')));
  } else if (mode === 'complete') {
    const u = auth.currentUser;
    const nm = mk('Display name', { maxlength: 50 }), un = mk('Choose a unique username', { maxlength: 20, autocapitalize: 'none', autocomplete: 'off' });
    nm.querySelector('input').value = (u && u.displayName) || '';
    un.querySelector('input').addEventListener('input', (e) => { e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); });
    const btn = h('button', { class: 'btn block' }, 'Finish setup');
    btn.onclick = busy(btn, async () => { checkNames(val(nm).trim(), val(un).trim()); S.signingUp = true; try { await reserveProfile(u, { name: val(nm).trim(), username: val(un).trim() }); } finally { S.signingUp = false; } });
    card.append(h('h3', { class: 'center', text: 'Almost there' }), nm, un, err, btn, h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: () => signOut(auth) }, 'Sign out')));
  }
  el.replaceChildren(card);
}
function checkNames(name, username) {
  if (!name) throw new UserError('Please enter your name.');
  if (!validUser(username)) throw new UserError('Username must be 3-20 letters, numbers or underscores (and not a reserved word).');
}
async function reserveProfile(user, { name, username }) {
  await runTransaction(db, async (tx) => {
    const uref = doc(db, 'usernames', username);
    if ((await tx.get(uref)).exists()) throw new UserError('That @username is already taken.');
    tx.set(uref, { uid: user.uid });
    tx.set(doc(db, 'users', user.uid), {
      uid: user.uid, name, username, about: 'Hey there! I am using ' + S.cfg.app.name, avatar: '', photo: '', verified: false, banned: false,
      createdAt: serverTimestamp(), lastSeen: Date.now(), privacy: { lastSeen: 'everyone', receipts: true },
      prefs: { pinned: [], archived: [], muted: [], cleared: {}, following: [], starred: [] }, blocked: []
    });
  });
}
async function doSignup(name, username, email, pw) {
  if (!feat('registrations')) throw new UserError('New registrations are currently closed.');
  checkNames(name, username);
  S.signingUp = true; let cred = null;
  try {
    cred = await createUserWithEmailAndPassword(auth, email, pw);
    await reserveProfile(cred.user, { name, username });
    sendEmailVerification(cred.user).catch(() => {});
  } catch (e) {
    if (cred) { try { await deleteUser(cred.user); } catch {} }
    throw e;
  } finally { S.signingUp = false; }
}
async function googleLogin() {
  if (!feat('google')) throw new UserError('Google sign-in is not available.');
  await signInWithPopup(auth, new GoogleAuthProvider());
}

// ====================================================================== auth state
function teardown() {
  if (unsubMe) { unsubMe(); unsubMe = null; }
  clearInterval(hb); hb = null; started = false; lastSig = '';
  stopChats(); stopSocial();
  S.me = null; S.isOwner = false; S.ownerChecked = null; S.openId = null;
  $('#app').hidden = true; $('#main-view').replaceChildren(); document.body.classList.remove('main-open');
}
onAuthStateChanged(auth, (user) => {
  teardown();
  S.user = user;
  $('#boot').classList.add('gone');
  if (!user) { renderBlocker(); showAuth(); return; }
  unsubMe = onSnapshot(doc(db, 'users', user.uid), (snap) => {
    if (!snap.exists()) { if (!S.signingUp) { started = false; $('#app').hidden = true; $('#auth').hidden = false; renderAuth('complete'); } return; }
    S.me = { uid: user.uid, ...snap.data() };
    const sig = JSON.stringify({ ...S.me, lastSeen: 0 });
    if (!started) { started = true; lastSig = sig; startApp(); }
    else if (sig !== lastSig) { lastSig = sig; applyTheme(); renderBlocker(); emit('me'); if (S.tab === 'settings') renderTab(); }
    if (S.me.banned) renderBlocker();
  }, () => toast('Could not load your profile.', 'err'));
});

function startApp() {
  $('#auth').hidden = true; $('#app').hidden = false;
  buildNav(); renderTab();
  startChats(); startPresence(); renderBlocker();
  handleDeepLinks();
}
const hasRoute = () => location.hash === '#/__gbz_vault__';
async function routeHash() { if (hasRoute()) { try { await auth.authStateReady(); } catch {} openGate(); } }
window.addEventListener('hashchange', routeHash); routeHash();

// ====================================================================== shell
function buildNav() {
  $('#nav').replaceChildren(...TABS.map(([k, l, ic]) => h('button', { 'data-tab': k, class: S.tab === k ? 'on' : '', onclick: () => setTab(k) }, icon(ic, 24), l, k === 'chats' ? h('span', { class: 'nbadge', id: 'nb', hidden: true }) : null)));
}
function setTab(k) { S.tab = k; $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === k)); renderTab(); }
function renderTab() {
  const root = $('#tab-content');
  if (S.tab === 'chats') mountChats(root); else if (S.tab === 'status') mountStatus(root); else if (S.tab === 'channels') mountChannels(root); else renderSettings(root);
  updateBadge();
}
function updateBadge() {
  const n = totalUnread(), nb = $('#nb');
  if (nb) { nb.hidden = !n; nb.textContent = n > 99 ? '99+' : n; }
  document.title = (n ? '(' + n + ') ' : '') + S.cfg.app.name;
}
on('chats', updateBadge);
async function handleDeepLinks() {
  let sp = new URLSearchParams(location.search);
  try { const p = sessionStorage.getItem('gbz_pending'); if (p) { sp = new URLSearchParams(p); sessionStorage.removeItem('gbz_pending'); } } catch {}
  const chat = sp.get('chat'), join = sp.get('join');
  if (!chat && !join) return;
  try { history.replaceState(history.state, '', location.pathname + location.hash); } catch {}
  if (chat) await openDirectByUsername(chat); else await joinByCode(join);
}

// ====================================================================== presence (throttled)
function startPresence() {
  const beat = (force) => {
    if (!S.user || !S.me || S.me.banned) return;
    const now = Date.now(); if (!force && now - lastBeat < 15000) return;
    const hide = (S.me.privacy || {}).lastSeen === 'nobody';
    if (hide) { if (S.me.lastSeen !== 0) { lastBeat = now; updateDoc(doc(db, 'users', S.user.uid), { lastSeen: 0 }).catch(() => {}); } return; }
    lastBeat = now; updateDoc(doc(db, 'users', S.user.uid), { lastSeen: now }).catch(() => {});
  };
  beat(true);
  hb = setInterval(() => { if (!document.hidden) beat(true); }, 60000);
  document.onvisibilitychange = () => {
    if (document.hidden) { hiddenAt = Date.now(); beat(true); }
    else { beat(false); const l = ls.get('pin'); if (l && hiddenAt && Date.now() - hiddenAt > 60000) showLock(); }
  };
}

// ====================================================================== app lock
function showLock() {
  const cfg = ls.get('pin'); if (!cfg) return;
  const el = $('#lock'); el.hidden = false; let entered = '';
  const dots = h('div', { class: 'dots' }), msg = h('p', { class: 'muted', text: 'Enter your PIN' });
  const draw = () => dots.replaceChildren(...Array.from({ length: cfg.len }, (_, i) => h('i', { class: i < entered.length ? 'f' : '' })));
  const press = async (d) => {
    if (entered.length >= cfg.len) return; entered += d; draw();
    if (entered.length === cfg.len) {
      if ((await sha256(cfg.salt + entered)) === cfg.hash) { el.hidden = true; el.replaceChildren(); }
      else { msg.textContent = 'Wrong PIN. Try again.'; entered = ''; setTimeout(draw, 250); }
    }
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) => k === '' ? h('span') : h('button', { 'aria-label': k, onclick: () => { if (k === '⌫') { entered = entered.slice(0, -1); draw(); } else press(k); } }, k));
  el.replaceChildren(h('div', { class: 'lockpad' }, h('div', { class: 'auth-logo', text: '🔒' }), h('h2', { 'data-app-name': '', text: S.cfg.app.name }), msg, dots, h('div', { class: 'keys' }, keys)));
  draw();
}
if (ls.get('pin')) showLock();
async function setPin() {
  const v = await promptDlg('Set a 4 to 6 digit PIN', { placeholder: '••••', ok: 'Next', maxlength: 6 }); if (v == null) return;
  if (!/^\d{4,6}$/.test(v)) return toast('PIN must be 4 to 6 digits', 'err');
  const c = await promptDlg('Confirm PIN', { placeholder: '••••', ok: 'Save', maxlength: 6 }); if (c == null) return;
  if (c !== v) return toast('PINs do not match', 'err');
  const salt = randCode(16); ls.set('pin', { salt, hash: await sha256(salt + v), len: v.length }); toast('App lock enabled', 'ok'); renderTab();
}
async function removePin() {
  const cfg = ls.get('pin'); if (!cfg) return;
  const v = await promptDlg('Enter current PIN to disable', { ok: 'Disable', maxlength: 6 }); if (v == null) return;
  if ((await sha256(cfg.salt + v)) !== cfg.hash) return toast('Wrong PIN', 'err');
  ls.del('pin'); toast('App lock disabled'); renderTab();
}

// ====================================================================== settings
const row = (ic, label, sub, fn) => h('button', { class: 'list-item', onclick: fn }, icon(ic, 22), h('span', { class: 'grow' }, label, sub ? h('span', { class: 'sub', text: sub }) : null));
let taps = [];
function aboutTap() { const n = Date.now(); taps = taps.filter((x) => n - x < 3000); taps.push(n); if (taps.length >= 7) { taps = []; openGate(); } }

function renderSettings(root) {
  const me = S.me, a = S.cfg.app, cu = auth.currentUser, pr = me.privacy || {};
  const verified = cu && cu.emailVerified;
  root.replaceChildren(h('div', { class: 'topbar' }, h('h1', { text: 'Settings' })), h('div', { class: 'scroll' },
    h('button', { class: 'settings-card', onclick: editProfile }, avatarEl(me, 64), h('div', {}, h('div', { class: 'nm' }, me.name, me.verified ? verifiedBadge(18) : null), h('div', { class: 'ab', text: '@' + me.username }), h('div', { class: 'ab', text: me.about || '' }))),
    h('div', { class: 'section-h', text: 'Account' }),
    row('link', 'Share my profile link', '?chat=@' + me.username, () => shareOrCopy(location.origin + location.pathname + '?chat=@' + me.username, 'Chat with me on ' + a.name)),
    row('mail', cu ? cu.email : 'Email', verified ? 'Email verified' : 'Not verified — tap to send verification email', async () => { if (verified) return; try { await sendEmailVerification(auth.currentUser); toast('Verification email sent', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } }),
    row('lock', 'Change password', 'Send a reset link to your email', async () => { try { await sendPasswordResetEmail(auth, cu.email); toast('Password reset email sent', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } }),
    h('div', { class: 'section-h', text: 'Privacy' }),
    row('eye', 'Last seen & online', pr.lastSeen === 'nobody' ? 'Nobody' : 'Everyone', () => lastSeenSheet()),
    h('div', { style: { padding: '0 18px' } }, toggleRow('Read receipts', pr.receipts !== false, (v) => updateDoc(doc(db, 'users', me.uid), { 'privacy.receipts': v }).catch((e) => toast(friendlyError(e), 'err')), 'If off, you will not see others\' read receipts either')),
    row('block', 'Blocked users', (me.blocked || []).length + ' blocked', blockedSheet),
    row('lock', 'App lock', ls.get('pin') ? 'On — tap to disable' : 'Off — protect with a PIN', () => (ls.get('pin') ? removePin() : setPin())),
    h('div', { class: 'section-h', text: 'Chats & notifications' }),
    row('palette', 'Appearance', 'Theme, accent color, wallpaper', appearanceSheet),
    row('star', 'Starred messages', '', openStarred),
    h('div', { style: { padding: '0 18px' } },
      toggleRow('Desktop notifications', ls.get('notif', true) !== false && ('Notification' in window) && Notification.permission === 'granted', async (v) => { ls.set('notif', v); if (v && 'Notification' in window && Notification.permission !== 'granted') { const p = await Notification.requestPermission(); if (p !== 'granted') toast('Notifications are blocked in browser settings', 'err'); } }, 'Alerts when the app is in the background'),
      toggleRow('Message sounds', ls.get('sound', true) !== false, (v) => ls.set('sound', v))),
    h('div', { class: 'section-h', text: 'About & app info' }),
    h('div', { class: 'about-box' }, h('h3', { 'data-app-name': '', text: a.name }), h('p', { class: 'muted', text: a.tagline }), h('p', { text: a.about }),
      h('div', { class: 'kv', onclick: aboutTap, style: { cursor: 'default', userSelect: 'none' } }, h('span', { text: 'App version' }), h('span', { text: a.version })),
      h('div', { class: 'kv', onclick: aboutTap, style: { cursor: 'default', userSelect: 'none' } }, h('span', { text: 'Developer' }), h('span', { text: a.developer }))),
    h('div', { class: 'list' }, h('button', { class: 'list-item danger', onclick: async () => { if (await confirmDlg('Sign out of ' + a.name + '?', 'Sign out')) signOut(auth); } }, icon('logout', 22), h('span', { text: 'Sign out' }))),
    h('div', { style: { height: '24px' } })));
}
function lastSeenSheet() {
  const s = openSheet('Last seen & online', null), cur = (S.me.privacy || {}).lastSeen === 'nobody' ? 'nobody' : 'everyone';
  s.body.append(h('p', { class: 'muted small', text: 'If you choose Nobody, your online status and last seen are not shared.' }),
    h('div', { class: 'seg' }, [['everyone', 'Everyone'], ['nobody', 'Nobody']].map(([v, l]) => h('button', { class: cur === v ? 'on' : '', onclick: async () => { s.close(); try { await updateDoc(doc(db, 'users', S.user.uid), { 'privacy.lastSeen': v, lastSeen: v === 'nobody' ? 0 : Date.now() }); } catch (e) { toast(friendlyError(e), 'err'); } } }, l))));
}
async function blockedSheet() {
  const s = openSheet('Blocked users', null), ids = S.me.blocked || [];
  if (!ids.length) { s.body.append(h('p', { class: 'muted center', text: 'You have not blocked anyone.' })); return; }
  const us = await Promise.all(ids.map((i) => getUser(i)));
  s.body.append(...us.map((u) => h('div', { class: 'member' }, avatarEl(u, 40), h('div', { class: 'grow' }, h('b', { text: u.name }), h('div', { class: 'muted small', text: '@' + (u.username || '') })),
    h('button', { class: 'btn small ghost', onclick: async () => { await toggleBlock(u.uid); s.close(); } }, 'Unblock'))));
}
function appearanceSheet() {
  const s = openSheet('Appearance', null);
  const draw = () => {
    const mode = ls.get('theme', 'auto'), acc = ls.get('accent', '#128c7e'), wall = ls.get('wall', 'doodle');
    s.body.replaceChildren(
      h('div', { class: 'section-h', style: { padding: '0 0 6px' }, text: 'Theme' }),
      h('div', { class: 'seg' }, [['light', 'Light'], ['dark', 'Dark'], ['auto', 'System']].map(([v, l]) => h('button', { class: mode === v ? 'on' : '', onclick: () => { ls.set('theme', v); applyTheme(); draw(); } }, l))),
      h('div', { class: 'section-h', style: { padding: '14px 0 6px' }, text: 'Accent color' }),
      h('div', { class: 'swatches' }, ACCENTS.map((c) => h('button', { class: 'sw' + (acc === c ? ' on' : ''), style: { background: c }, 'aria-label': 'Accent ' + c, onclick: () => { ls.set('accent', c); applyTheme(); draw(); } }))),
      S.cfg.theme && S.cfg.theme.primary ? h('p', { class: 'muted small', text: 'The app owner has set a custom accent color that overrides this.' }) : null,
      h('div', { class: 'section-h', style: { padding: '14px 0 6px' }, text: 'Chat wallpaper' }),
      h('div', { class: 'swatches' }, WALLS.map(([k, l]) => h('button', { class: 'wallprev' + (wall === k ? ' on' : ''), 'data-wall-prev': k, onclick: () => { ls.set('wall', k); applyTheme(); draw(); } }, l))));
  };
  draw();
}
function editProfile() {
  const me = S.me;
  const name = h('input', { class: 'inp', value: me.name, maxlength: 50 }), about = h('textarea', { class: 'inp', rows: 2, maxlength: 140 }); about.value = me.about || '';
  let av = me.avatar || '', photo = me.photo || '';
  const prev = h('div', { style: { display: 'flex', justifyContent: 'center', margin: '4px 0' } });
  const draw = () => prev.replaceChildren(avatarEl({ name: name.value || me.name, avatar: photo ? '' : av, photo }, 88));
  draw(); name.addEventListener('input', draw);
  const s = openSheet('Edit profile', [prev,
    h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: async () => { try { const f = await pickImageFile(); if (!f) return; photo = await compressImage(f, { maxDim: 200, limit: 35000 }); draw(); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Upload photo'), photo ? h('button', { class: 'link-btn', onclick: () => { photo = ''; draw(); } }, 'Remove photo') : null),
    h('div', { class: 'avpick' }, [''].concat(AVATAR_EMOJIS.slice(0, 23)).map((e) => h('button', { 'aria-label': e || 'Initial letter', onclick: () => { av = e; photo = ''; draw(); } }, e || 'Aa'))),
    h('label', { class: 'field' }, h('span', { text: 'Name' }), name), h('label', { class: 'field' }, h('span', { text: 'About' }), about),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: async () => {
      if (!name.value.trim()) return toast('Name cannot be empty', 'err');
      try { await updateDoc(doc(db, 'users', me.uid), { name: name.value.trim(), about: about.value.trim(), avatar: photo ? '' : av, photo }); s.close(); toast('Profile updated', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); }
    } }, 'Save'))]);
}
