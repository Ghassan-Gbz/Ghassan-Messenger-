// Shared helpers: DOM builder (XSS-safe), icons, sheets, rich-text parser, image compression, state & event bus.
import { db, doc, getDoc } from "./fb.js";

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ------------------------------------------------------------------ local storage
export const ls = {
  get(k, d = null) { try { const v = localStorage.getItem('gbz_' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gbz_' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('gbz_' + k); } catch {} }
};

// ------------------------------------------------------------------ event bus + global state
const handlers = {};
export const on = (e, f) => { (handlers[e] ||= []).push(f); };
export const emit = (e, d) => { (handlers[e] || []).slice().forEach((f) => { try { f(d); } catch (err) { console.warn(err); } }); };

export const DEFAULT_CFG = {
  app: {
    name: 'GBZ Chat',
    tagline: 'Simple. Fast. Real-time messaging.',
    welcome: 'Welcome! Start a chat by searching a friend\'s @username, or message yourself to save notes.',
    developer: 'Ghassan Bin Zia',
    about: 'A free, real-time messenger built on Firebase.',
    version: '1.0.0'
  },
  banner: { enabled: false, text: '', color: '#128c7e' },
  maintenance: { enabled: false, message: 'We are performing maintenance. Please check back soon.' },
  limits: { maxMessageLength: 2000, editWindowMin: 15 },
  theme: {},
  features: {
    registrations: true, google: false, groups: true, status: true, images: true, channels: true,
    publicChannels: false, polls: true, disappearing: true, reactions: true, readReceipts: true
  },
  officialChannelId: ''
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function deepMerge(base, over) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  if (!isObj(over)) return out;
  for (const k of Object.keys(over)) {
    out[k] = isObj(over[k]) && isObj(base[k]) ? deepMerge(base[k], over[k]) : over[k];
  }
  return out;
}

export const S = {
  user: null, me: null, cfg: deepMerge(DEFAULT_CFG, {}), isOwner: false,
  chats: new Map(), openId: null, tab: 'chats', mainClose: null, signingUp: false
};
export const feat = (k) => (k === 'google' || k === 'publicChannels') ? S.cfg.features[k] === true : S.cfg.features[k] !== false;

// ------------------------------------------------------------------ errors
export class UserError extends Error {}
export function friendlyError(e) {
  if (e instanceof UserError) return e.message;
  const c = (e && e.code) || '';
  const m = {
    'auth/invalid-credential': 'Incorrect email or password.',
    'auth/wrong-password': 'Incorrect email or password.',
    'auth/user-not-found': 'Incorrect email or password.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/email-already-in-use': 'That email is already registered.',
    'auth/weak-password': 'Password should be at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Please try again later.',
    'auth/network-request-failed': 'Network problem. Check your connection.',
    'auth/operation-not-allowed': 'This sign-in method is not available right now.',
    'auth/popup-closed-by-user': 'Sign-in was cancelled.',
    'auth/popup-blocked': 'Pop-up was blocked by your browser.',
    'auth/unauthorized-domain': 'Sign-in is not available on this domain.',
    'auth/user-disabled': 'This account has been disabled.',
    'permission-denied': 'You are not allowed to do that.',
    'unavailable': 'You appear to be offline. It will sync when you reconnect.',
    'resource-exhausted': 'The service is busy right now. Try again later.',
    'failed-precondition': 'This action is not available right now.'
  };
  return m[c] || 'Something went wrong. Please try again.';
}

// ------------------------------------------------------------------ DOM builder (never uses innerHTML for data)
const PROPS = ['value', 'checked', 'disabled', 'selected', 'hidden', 'readOnly'];
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  const props = [];
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false && !PROPS.includes(k)) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (PROPS.includes(k)) props.push([k, v]);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, kids);
  for (const [k, v] of props) el[k] = v;
  return el;
}
export function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k.nodeType ? k : String(k));
  }
  return el;
}

// ------------------------------------------------------------------ icons (static trusted markup only)
const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  back: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  status: '<circle cx="12" cy="12" r="9" stroke-dasharray="4 3"/><circle cx="12" cy="12" r="3"/>',
  channel: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',
  settings: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  dcheck: '<path d="M1.5 12.5l5 5L16 7"/><path d="M11 16.5l1 1L22 7"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  reply: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  forward: '<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  info: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
  bellOff: '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  poll: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>',
  block: '<circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/>',
  down: '<polyline points="6 9 12 15 18 9"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1"/><circle cx="17.5" cy="10.5" r="1"/><circle cx="8.5" cy="7.5" r="1"/><circle cx="6.5" cy="12.5" r="1"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.75 1.5-1.5 0-.4-.16-.75-.4-1.03-.23-.28-.35-.6-.35-.97 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.97-4.5-9-10-9z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  mail: '<path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><polyline points="22,6 12,13 2,6"/>'
};
export function icon(name, size = 22, cls = '') {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = ICONS[name] || '';
  return s;
}
export function verifiedBadge(size = 16) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('class', 'vbadge'); s.setAttribute('aria-label', 'Verified');
  s.innerHTML = '<path fill="#1d9bf0" d="M12 1l2.6 2 3.2-.3 1.2 3 2.8 1.6-.9 3.1.9 3.1-2.8 1.6-1.2 3-3.2-.3L12 23l-2.6-2-3.2.3-1.2-3L2.2 16.7l.9-3.1-.9-3.1 2.8-1.6 1.2-3 3.200.3z"/><path fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M7.800 12.300l3 3 5.400-6"/>';
  return s;
}

// ------------------------------------------------------------------ avatars
const AV_BG = ['#25d366', '#128c7e', '#6c5ce7', '#e17055', '#0984e3', '#e84393', '#e1a100', '#00b894', '#d63031', '#636e72'];
export const hashStr = (s) => { let x = 0; for (const c of String(s || '')) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
export const colorFor = (s) => AV_BG[hashStr(s) % AV_BG.length];
export const AVATAR_EMOJIS = ['😀', '😎', '🤓', '😇', '🥳', '🤩', '😺', '🐼', '🦊', '🐯', '🦁', '🐨', '🐸', '🐙', '🦄', '🐧', '🌸', '🌵', '🍀', '🔥', '⚡', '🌙', '⭐', '🚀', '🎧', '🎮', '⚽', '🎨', '📚', '☕', '🍕', '🍉'];
export function avatarEl(o, size = 48) {
  const w = h('div', { class: 'avatar', style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.5) + 'px' } });
  if (o && o.photo && isValidImg(o.photo)) {
    w.append(h('img', { src: o.photo, alt: '', draggable: 'false' }));
  } else {
    const label = (o && o.avatar) || ((o && o.name) || '?').trim().charAt(0).toUpperCase() || '?';
    w.style.background = colorFor((o && (o.name || o.uid)) || '');
    w.textContent = label;
  }
  return w;
}

// ------------------------------------------------------------------ users cache
const ucache = new Map();
export const userSync = (uid) => (ucache.get(uid) || {}).d || null;
export async function getUser(uid, force = false) {
  if (S.user && uid === S.user.uid && S.me) return S.me;
  const c = ucache.get(uid);
  if (c && !force && Date.now() - c.t < 600000) return c.d;
  try {
    const s = await getDoc(doc(db, 'users', uid));
    const d = s.exists() ? { uid, ...s.data() } : { uid, name: 'Deleted user', deleted: true };
    ucache.set(uid, { d, t: Date.now() });
    return d;
  } catch {
    const fb = (c && c.d) || { uid, name: 'User' };
    ucache.set(uid, { d: fb, t: Date.now() - 570000 }); // retry in ~30s instead of looping
    return fb;
  }
}
export const cacheUser = (d) => ucache.set(d.uid, { d, t: Date.now() });

// ------------------------------------------------------------------ time
export const tsMs = (t) => !t ? Date.now() : typeof t === 'number' ? t : t.toMillis ? t.toMillis() : t.seconds ? t.seconds * 1000 : Date.now();
export const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
export function fmtDay(ms) {
  const now = Date.now();
  if (sameDay(ms, now)) return 'Today';
  if (sameDay(ms, now - 86400000)) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
}
export function fmtListTime(ms) {
  const now = Date.now();
  if (sameDay(ms, now)) return fmtTime(ms);
  if (sameDay(ms, now - 86400000)) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { day: '2-digit', month: '2-digit', year: '2-digit' });
}
export function lastSeenText(ms) {
  if (!ms) return '';
  const now = Date.now();
  if (now - ms < 90000) return 'online';
  if (sameDay(ms, now)) return 'last seen today at ' + fmtTime(ms);
  if (sameDay(ms, now - 86400000)) return 'last seen yesterday at ' + fmtTime(ms);
  return 'last seen ' + new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
export const snippet = (t, n = 80) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
export function randCode(n = 10) {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const r = new Uint32Array(n); crypto.getRandomValues(r);
  return [...r].map((x) => a[x % a.length]).join('');
}
export const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };

// ------------------------------------------------------------------ toast
export function toast(msg, kind = '') {
  const t = h('div', { class: 'toast ' + kind, text: msg });
  $('#toasts').append(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 3200);
}

// ------------------------------------------------------------------ sheets & dialogs
export function openSheet(title, body, { full = false, onClose } = {}) {
  const back = h('div', { class: 'overlay-back' });
  const box = h('div', { class: 'sheet' + (full ? ' full' : ''), role: 'dialog', 'aria-label': title });
  let closed = false;
  const close = () => { if (closed) return; closed = true; back.remove(); if (onClose) onClose(); };
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  box.append(
    h('div', { class: 'sheet-head' }, h('div', { class: 'sheet-title', text: title }),
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('x'))),
    h('div', { class: 'sheet-body' }, body)
  );
  back.append(box);
  $('#overlays').append(back);
  return { close, box, back, body: box.lastChild };
}
export function actionSheet(title, items) {
  const s = openSheet(title, h('div', { class: 'list' }, items.filter(Boolean).map((it) =>
    h('button', {
      class: 'list-item' + (it.danger ? ' danger' : ''),
      onclick: () => { s.close(); if (it.onclick) it.onclick(); }
    }, it.icon ? icon(it.icon, 20) : null, h('span', { text: it.label })))));
  return s;
}
export function confirmDlg(msg, ok = 'OK', danger = false) {
  return new Promise((res) => {
    let done = false;
    const fin = (v) => { if (done) return; done = true; s.close(); res(v); };
    const s = openSheet('Confirm', [
      h('p', { class: 'dlg-msg', text: msg }),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => fin(false) }, 'Cancel'),
        h('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: () => fin(true) }, ok))
    ], { onClose: () => { if (!done) { done = true; res(false); } } });
  });
}
export function promptDlg(title, { value = '', placeholder = '', multiline = false, ok = 'OK', maxlength = 500 } = {}) {
  return new Promise((res) => {
    const inp = multiline ? h('textarea', { class: 'inp', rows: 4, placeholder, maxlength }) : h('input', { class: 'inp', type: 'text', placeholder, maxlength });
    inp.value = value;
    let done = false;
    const fin = (v) => { if (done) return; done = true; s.close(); res(v); };
    const s = openSheet(title, [inp, h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => fin(null) }, 'Cancel'),
      h('button', { class: 'btn', onclick: () => fin(inp.value) }, ok))], { onClose: () => { if (!done) { done = true; res(null); } } });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !multiline) fin(inp.value); });
    setTimeout(() => inp.focus(), 60);
  });
}

// ------------------------------------------------------------------ main pane routing (mobile slide-over + history)
export function showMain(node, onClose) {
  if (S.mainClose) { const f = S.mainClose; S.mainClose = null; f(); }
  S.mainClose = onClose || null;
  $('#main-view').replaceChildren(node);
  $('#main-view').hidden = false; $('#main-empty').hidden = true;
  document.body.classList.add('main-open');
  if (!(history.state && history.state.main)) { try { history.pushState({ main: 1 }, ''); } catch {} }
}
function hideMainNow() {
  if (S.mainClose) { const f = S.mainClose; S.mainClose = null; f(); }
  $('#main-view').replaceChildren(); $('#main-view').hidden = true; $('#main-empty').hidden = false;
  document.body.classList.remove('main-open');
}
export function backMain() {
  if (history.state && history.state.main) history.back(); else hideMainNow();
}
window.addEventListener('popstate', () => hideMainNow());

// ------------------------------------------------------------------ images
export const isValidImg = (s) => typeof s === 'string' && s.length <= 50000 && /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(s);
export async function compressImage(file, { maxDim = 640, limit = 35000 } = {}) {
  if (!file || !/^image\//.test(file.type)) throw new UserError('Please choose an image file.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new UserError('Could not read that image.')); i.src = url; });
    const w0 = img.naturalWidth, h0 = img.naturalHeight;
    for (const f of [1, 0.8, 0.62, 0.48, 0.36, 0.28, 0.2]) {
      const sc = Math.min(1, (maxDim * f) / Math.max(w0, h0));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w0 * sc)); c.height = Math.max(1, Math.round(h0 * sc));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.72, 0.55, 0.4, 0.28]) {
        let d = c.toDataURL('image/webp', q);
        if (!d.startsWith('data:image/webp')) d = c.toDataURL('image/jpeg', q);
        if (d.length <= limit && isValidImg(d)) return d;
      }
    }
    throw new UserError('That image is too large even after compression. Try a simpler picture.');
  } finally { URL.revokeObjectURL(url); }
}
export function pickImageFile() {
  return new Promise((res) => {
    const inp = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    inp.addEventListener('change', () => { res(inp.files[0] || null); inp.remove(); });
    inp.addEventListener('cancel', () => { res(null); inp.remove(); });
    document.body.append(inp); inp.click();
  });
}

// ------------------------------------------------------------------ rich text (XSS-safe: DOM nodes only)
function safeUrl(u) { try { const x = new URL(u); return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : null; } catch { return null; } }
function inline(str, depth = 0) {
  const frag = document.createDocumentFragment();
  const re = /(`[^`\n]+`)|(https?:\/\/[^\s<>"']+)|(\*[^*\n]+\*)|(_[^_\n]+_)|(~[^~\n]+~)|(@[a-z0-9_]{3,20})/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    let t = m[0]; const idx = m.index;
    if (m[6] && idx > 0 && /[a-z0-9_]/i.test(str[idx - 1])) { continue; }
    if (idx > last) frag.append(str.slice(last, idx));
    if (m[1]) frag.append(h('code', { class: 'ic' }, t.slice(1, -1)));
    else if (m[2]) {
      let trail = ''; while (/[.,;:!?)\]]$/.test(t)) { trail = t.slice(-1) + trail; t = t.slice(0, -1); }
      const u = safeUrl(t);
      if (u) frag.append(h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', class: 'lnk' }, t)); else frag.append(t);
      if (trail) frag.append(trail);
      re.lastIndex = idx + m[0].length;
    }
    else if (m[3] && depth < 3) frag.append(h('b', {}, inline(t.slice(1, -1), depth + 1)));
    else if (m[4] && depth < 3) frag.append(h('i', {}, inline(t.slice(1, -1), depth + 1)));
    else if (m[5] && depth < 3) frag.append(h('s', {}, inline(t.slice(1, -1), depth + 1)));
    else if (m[6]) frag.append(h('span', { class: 'mention' }, t));
    else frag.append(t);
    last = idx + m[0].length;
  }
  if (last < str.length) frag.append(str.slice(last));
  return frag;
}
export function renderRich(text) {
  const frag = document.createDocumentFragment();
  const parts = String(text || '').split(/```([\s\S]*?)```/);
  parts.forEach((p, i) => {
    if (i % 2 === 1) frag.append(h('pre', { class: 'code-block' }, h('code', {}, p.replace(/^\n/, ''))));
    else if (p) frag.append(inline(p));
  });
  return frag;
}

// ------------------------------------------------------------------ crypto / files / audio
export async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export async function downloadFile(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  try {
    const file = new File([blob], name, { type: mime });
    if (window.Capacitor && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch {}
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}
export async function copyText(t, okMsg = 'Copied') {
  try { await navigator.clipboard.writeText(t); toast(okMsg); }
  catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }); ta.value = t; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); toast(okMsg); } catch { toast('Copy failed'); } ta.remove();
  }
}
export async function shareOrCopy(text, title = '') {
  if (navigator.share) { try { await navigator.share({ title, text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  copyText(text, 'Copied to clipboard');
}
let actx;
export function chime() {
  if (ls.get('sound', true) === false) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(1175, t + 0.09);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.32);
  } catch {}
}
export function notify(title, body) {
  try { if ('Notification' in window && Notification.permission === 'granted' && ls.get('notif', true) !== false && document.hidden) new Notification(title, { body: snippet(body, 120), tag: 'gbz' }); } catch {}
}
export function toggleRow(label, checked, onchange, sub) {
  const inp = h('input', { type: 'checkbox', checked: !!checked, onchange: () => onchange(inp.checked) });
  return h('label', { class: 'toggle-row' }, h('span', { class: 'tr-text' }, h('span', { text: label }), sub ? h('small', { class: 'muted', text: sub }) : null), h('span', { class: 'switch' }, inp, h('i')));
}
