// Chats: list, 1-on-1 + group threads, messages, reactions, polls, forwards, stars, pins, reports, export.
import {
  db, doc, collection, query, where, orderBy, limit, startAfter, onSnapshot, getDoc, getDocs, setDoc, addDoc,
  updateDoc, deleteDoc, writeBatch, serverTimestamp, increment, arrayUnion, arrayRemove, deleteField
} from "./fb.js";
import {
  S, h, icon, avatarEl, verifiedBadge, feat, on, emit, ls, toast, friendlyError, UserError, openSheet, actionSheet,
  confirmDlg, promptDlg, showMain, backMain, tsMs, fmtTime, fmtDay, fmtListTime, lastSeenText, snippet, randCode,
  renderRich, compressImage, pickImageFile, getUser, userSync, cacheUser, copyText, shareOrCopy, downloadFile,
  chime, notify, colorFor, toggleRow, AVATAR_EMOJIS, $
} from "./utils.js";
import { pickEmoji } from "./emoji.js";

const PAGE = 30;
const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
const sessionStart = Date.now();
let unsubChats = null, initialDone = false;
let listEl = null, listFilter = 'all', listQ = '';
let T = null;            // open thread state
let infoRefresh = null;  // live-refresh callback for open info sheets
const deliveredSet = new Set();
const fetching = new Set();
const msgIndex = new Map();

export const dmId = (a, b) => [a, b].sort().join('_');
const baseUrl = () => location.origin + location.pathname;
const meRef = () => doc(db, 'users', S.user.uid);
const chatRef = (id) => doc(db, 'chats', id);
const msgRef = (cid, mid) => doc(db, 'chats', cid, 'messages', mid);
const prefs = () => (S.me && S.me.prefs) || {};
const isSelf = (c) => c.id.startsWith('self_');
const iAmAdmin = (c) => c.type === 'group' && (c.admins || []).includes(S.user.uid);

// ====================================================================== chat list listener
export function startChats() {
  stopChats();
  initialDone = false;
  const q = query(collection(db, 'chats'), where('members', 'array-contains', S.user.uid), orderBy('lastMessageAt', 'desc'), limit(100));
  unsubChats = onSnapshot(q, (snap) => {
    snap.docChanges().forEach((ch) => {
      const id = ch.doc.id;
      if (ch.type === 'removed') { verifyRemoved(id); return; }
      const c = { id, ...ch.doc.data({ serverTimestamps: 'estimate' }) };
      const prev = S.chats.get(id);
      S.chats.set(id, c);
      onChatChange(prev, c);
    });
    initialDone = true;
    renderChatList(); emit('chats');
    if (T) threadChatUpdated();
    if (infoRefresh) infoRefresh();
  }, (err) => {
    if (err.code === 'failed-precondition') toast('Chat index is still building. Please wait a moment.', 'err');
    else if (err.code === 'permission-denied') toast('Chats are unavailable for this account.', 'err');
  });
}
export function stopChats() {
  if (unsubChats) { unsubChats(); unsubChats = null; }
  if (T) backMainSafe();
  S.chats.clear(); deliveredSet.clear(); msgIndex.clear(); listEl = null;
}
function backMainSafe() { try { backMain(); } catch {} }
async function verifyRemoved(id) {
  try { const s = await getDoc(chatRef(id)); if (s.exists()) return; } catch (e) { if (e.code !== 'permission-denied') return; }
  S.chats.delete(id);
  if (T && T.chat.id === id) { toast('This chat is no longer available'); backMain(); }
  renderChatList(); emit('chats');
}
function onChatChange(prev, c) {
  const me = S.user.uid, lm = c.lastMessage;
  if (!lm || lm.sender === me) return;
  if (prev && prev.lastMessage && prev.lastMessage.id === lm.id) return;
  if (c.type === 'direct' && ((c.unread || {})[me] || 0) > 0 && !deliveredSet.has(lm.id)) {
    deliveredSet.add(lm.id);
    updateDoc(msgRef(c.id, lm.id), { ['delivered.' + me]: Date.now() }).catch(() => {});
  }
  if (initialDone && (lm.ts || 0) > sessionStart - 2000) {
    const muted = (prefs().muted || []).includes(c.id);
    const viewing = S.openId === c.id && !document.hidden;
    if (!muted && !viewing && !(S.me.blocked || []).includes(lm.sender)) { chime(); notify(chatMeta(c).name, (c.type === 'group' && lm.name ? lm.name + ': ' : '') + lm.text); }
  }
}
export function totalUnread() {
  const me = S.user.uid, p = prefs();
  let n = 0;
  S.chats.forEach((c) => { if (!(p.archived || []).includes(c.id) && !(p.muted || []).includes(c.id)) n += (c.unread || {})[me] || 0; });
  return n;
}

// ====================================================================== meta helpers
export function chatMeta(c) {
  const me = S.user.uid;
  if (c.type === 'group') return { name: c.name || 'Group', av: { name: c.name, avatar: c.icon, photo: c.photo, uid: c.id }, group: true };
  if (isSelf(c)) return { name: (S.me ? S.me.name : 'You') + ' (You)', av: S.me || {}, self: true, peerId: me };
  const pid = c.members.find((m) => m !== me) || me;
  let u = userSync(pid);
  if (!u) {
    if (!fetching.has(pid)) { fetching.add(pid); getUser(pid).then(() => { renderChatList(); if (T && T.chat.id === c.id) updateHeader(T); }).finally(() => fetching.delete(pid)); }
    u = { name: '…', uid: pid };
  }
  return { name: u.name || 'User', av: u, verified: u.verified, peerId: pid, user: u };
}
function togglePref(key, id) {
  const arr = [...(prefs()[key] || [])]; const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1); else arr.push(id);
  return updateDoc(meRef(), { ['prefs.' + key]: arr });
}

// ====================================================================== chat list UI
export function mountChats(root) {
  listEl = h('div', { class: 'scroll' });
  const search = h('input', { class: 'inp', type: 'search', placeholder: 'Search chats and messages', 'aria-label': 'Search', value: listQ, oninput: (e) => { listQ = e.target.value.trim().toLowerCase(); renderChatList(); } });
  const chips = h('div', { class: 'chips' }, [['all', 'All'], ['unread', 'Unread'], ['groups', 'Groups'], ['archived', 'Archived']].map(([k, l]) =>
    h('button', { class: 'chip' + (listFilter === k ? ' on' : ''), onclick: (e) => { listFilter = k; [...chips.children].forEach((x) => x.classList.remove('on')); e.currentTarget.classList.add('on'); renderChatList(); } }, l)));
  root.replaceChildren(
    h('div', { class: 'topbar' }, h('h1', { 'data-app-name': '', text: S.cfg.app.name }),
      h('button', { class: 'icon-btn', 'aria-label': 'Starred messages', onclick: openStarred }, icon('star')),
      h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: () => actionSheet('Chats', [
        { label: 'New chat', icon: 'chat', onclick: newChatSheet },
        feat('groups') && { label: 'New group', icon: 'users', onclick: createGroupSheet },
        { label: 'Join group with link or code', icon: 'link', onclick: joinPrompt },
        { label: 'Starred messages', icon: 'star', onclick: openStarred }
      ]) }, icon('more'))),
    h('div', { class: 'searchbox' }, icon('search', 18), search), chips, listEl,
    h('button', { class: 'fab', 'aria-label': 'New chat', onclick: newChatSheet }, icon('plus', 26))
  );
  renderChatList();
}

export function renderChatList() {
  if (!listEl || !listEl.isConnected) return;
  const me = S.user.uid, p = prefs();
  let items = [...S.chats.values()].filter((c) => c.lastMessage || c.type === 'group');
  items = items.filter((c) => { const cl = (p.cleared || {})[c.id]; return !(cl && tsMs(c.lastMessageAt) <= cl); });
  const arch = (c) => (p.archived || []).includes(c.id);
  if (listFilter === 'archived') items = items.filter(arch); else items = items.filter((c) => !arch(c));
  if (listFilter === 'unread') items = items.filter((c) => ((c.unread || {})[me] || 0) > 0);
  if (listFilter === 'groups') items = items.filter((c) => c.type === 'group');
  if (listQ) items = items.filter((c) => chatMeta(c).name.toLowerCase().includes(listQ) || (c.lastMessage && c.lastMessage.text.toLowerCase().includes(listQ)));
  const pins = p.pinned || [];
  items.sort((a, b) => {
    const pa = pins.indexOf(a.id), pb = pins.indexOf(b.id);
    if ((pa >= 0) !== (pb >= 0)) return pa >= 0 ? -1 : 1;
    return tsMs(b.lastMessageAt) - tsMs(a.lastMessageAt);
  });
  const frag = document.createDocumentFragment();
  items.forEach((c) => frag.append(chatItem(c)));
  if (listQ.length >= 2) {
    const hits = [];
    msgIndex.forEach((arr, cid) => arr.forEach((m) => { if (m.text.toLowerCase().includes(listQ)) hits.push({ cid, ...m }); }));
    if (hits.length) {
      frag.append(h('div', { class: 'section-h', text: 'Messages on this device' }));
      hits.sort((a, b) => b.ts - a.ts).slice(0, 30).forEach((m) => {
        const c = S.chats.get(m.cid); if (!c) return; const mt = chatMeta(c);
        frag.append(h('button', { class: 'citem', onclick: () => openChat(m.cid, { msgId: m.id }) }, avatarEl(mt.av, 44),
          h('div', { class: 'cmain' }, h('div', { class: 'crow' }, h('div', { class: 'cname', text: mt.name }), h('span', { class: 'ctime', text: fmtListTime(m.ts) })),
            h('div', { class: 'cprev', text: snippet(m.text, 90) }))));
      });
    }
  }
  if (!frag.childNodes.length) {
    frag.append(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: listFilter === 'archived' ? '🗄️' : '💬' }),
      h('p', { text: listQ ? 'No results found.' : listFilter === 'all' ? 'No conversations yet.' : 'Nothing here.' }),
      listFilter === 'all' && !listQ ? [h('p', { class: 'small', text: S.cfg.app.welcome }), h('button', { class: 'btn', onclick: newChatSheet }, icon('plus', 18), 'Start a chat')] : null));
  }
  listEl.replaceChildren(frag);
}

function chatItem(c) {
  const me = S.user.uid, m = chatMeta(c), p = prefs();
  const unread = (c.unread || {})[me] || 0, pinned = (p.pinned || []).includes(c.id), muted = (p.muted || []).includes(c.id);
  const lm = c.lastMessage, draft = ls.get('draft_' + c.id, '');
  let prev;
  if (draft && S.openId !== c.id) prev = [h('span', { class: 'draft', text: 'Draft:' }), ' ' + snippet(draft, 60)];
  else if (lm) prev = [(lm.sender === me && lm.type !== 'system' ? 'You: ' : (c.type === 'group' && lm.name && lm.type !== 'system' ? lm.name.split(' ')[0] + ': ' : '')) + lm.text];
  else prev = ['Group created'];
  const el = h('button', { class: 'citem' + (S.openId === c.id ? ' sel' : ''), onclick: () => openChat(c.id) },
    avatarEl(m.av, 50),
    h('div', { class: 'cmain' },
      h('div', { class: 'crow' }, h('div', { class: 'cname' }, h('span', { text: m.name, style: { overflow: 'hidden', textOverflow: 'ellipsis' } }), m.verified ? verifiedBadge(15) : null),
        h('span', { class: 'ctime' + (unread ? ' unread' : ''), text: lm ? fmtListTime(lm.ts || tsMs(c.lastMessageAt)) : '' })),
      h('div', { class: 'crow' }, h('div', { class: 'cprev' }, prev),
        muted ? h('span', { class: 'mini' }, icon('bellOff', 15)) : null, pinned ? h('span', { class: 'mini' }, icon('pin', 15)) : null,
        unread ? h('span', { class: 'ubadge', text: unread > 99 ? '99+' : unread }) : null)));
  let timer = null, longed = false;
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); chatActions(c); });
  el.addEventListener('touchstart', () => { longed = false; timer = setTimeout(() => { longed = true; chatActions(c); }, 550); }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach((ev) => el.addEventListener(ev, () => clearTimeout(timer), { passive: true }));
  el.addEventListener('click', (e) => { if (longed) { e.stopImmediatePropagation(); longed = false; } }, true);
  return el;
}

function chatActions(c) {
  const p = prefs(), m = chatMeta(c);
  actionSheet(m.name, [
    { label: (p.pinned || []).includes(c.id) ? 'Unpin chat' : 'Pin chat', icon: 'pin', onclick: () => { if (!(p.pinned || []).includes(c.id) && (p.pinned || []).length >= 5) return toast('You can pin up to 5 chats', 'err'); togglePref('pinned', c.id); } },
    { label: (p.archived || []).includes(c.id) ? 'Unarchive' : 'Archive', icon: 'archive', onclick: () => togglePref('archived', c.id) },
    { label: (p.muted || []).includes(c.id) ? 'Unmute notifications' : 'Mute notifications', icon: 'bellOff', onclick: () => togglePref('muted', c.id) },
    c.type === 'direct' && !m.self && { label: (S.me.blocked || []).includes(m.peerId) ? 'Unblock' : 'Block', icon: 'block', onclick: () => toggleBlock(m.peerId) },
    { label: 'Delete chat (for me)', icon: 'trash', danger: true, onclick: async () => { if (await confirmDlg('Delete this chat from your device list? Older messages will stay hidden for you.', 'Delete', true)) { await updateDoc(meRef(), { ['prefs.cleared.' + c.id]: Date.now() }); if (S.openId === c.id) backMain(); } } }
  ]);
}

// ====================================================================== user lookup & direct chats
export async function findUserByUsername(u) {
  u = String(u || '').trim().toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,20}$/.test(u)) return null;
  const s = await getDoc(doc(db, 'usernames', u));
  if (!s.exists()) return null;
  return getUser(s.data().uid, true);
}
export async function ensureDirect(peerUid) {
  const me = S.user.uid, self = peerUid === me, id = self ? 'self_' + me : dmId(me, peerUid);
  let c = S.chats.get(id); if (c) return c;
  let s = null; try { s = await getDoc(chatRef(id)); } catch {}
  if (s && s.exists()) { c = { id, ...s.data() }; S.chats.set(id, c); return c; }
  if (!self) {
    const p = await getUser(peerUid, true);
    if (p.deleted) throw new UserError('That user no longer exists.');
    if ((p.blocked || []).includes(me)) throw new UserError('You cannot message this user.');
  }
  const members = self ? [me] : [me, peerUid].sort();
  const data = { type: 'direct', members, createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null, unread: {}, typing: {}, pinnedMsgs: [], disappear: 0, blockedBy: [] };
  await setDoc(chatRef(id), data);
  c = { id, ...data, createdAt: Date.now(), lastMessageAt: Date.now() };
  S.chats.set(id, c); return c;
}
export async function openDirectWith(uid) {
  try { const c = await ensureDirect(uid); openChat(c.id); } catch (e) { toast(friendlyError(e), 'err'); }
}
export async function openDirectByUsername(u) {
  try {
    const p = await findUserByUsername(u);
    if (!p || p.deleted) return toast('No user found with that @username', 'err');
    openDirectWith(p.uid);
  } catch (e) { toast(friendlyError(e), 'err'); }
}

export function newChatSheet() {
  const inp = h('input', { class: 'inp', placeholder: '@username', autocapitalize: 'none', autocomplete: 'off', maxlength: 21 });
  const res = h('div');
  const s = openSheet('New chat', null);
  const go = async () => {
    res.replaceChildren(h('p', { class: 'muted center', text: 'Searching…' }));
    try {
      const u = await findUserByUsername(inp.value);
      if (!u || u.deleted) { res.replaceChildren(h('p', { class: 'muted center', text: 'No user found with that exact @username.' })); return; }
      if (u.uid === S.user.uid) { res.replaceChildren(h('p', { class: 'muted center', text: 'That is you! Use “Message yourself” below.' })); return; }
      res.replaceChildren(h('button', { class: 'member', onclick: () => { s.close(); openDirectWith(u.uid); } }, avatarEl(u, 48),
        h('div', { class: 'grow' }, h('b', { text: u.name }), u.verified ? verifiedBadge(15) : null, h('div', { class: 'muted small', text: '@' + u.username + ' · ' + (u.about || '') }))));
    } catch (e) { res.replaceChildren(h('p', { class: 'err', text: friendlyError(e) })); }
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  s.body.append(h('div', { style: { display: 'flex', gap: '8px' } }, inp, h('button', { class: 'btn', onclick: go }, 'Find')), res,
    h('div', { class: 'list', style: { marginTop: '10px' } },
      h('button', { class: 'list-item', onclick: () => { s.close(); openDirectWith(S.user.uid); } }, icon('user', 20), h('span', { text: 'Message yourself (Saved notes)' })),
      feat('groups') ? h('button', { class: 'list-item', onclick: () => { s.close(); createGroupSheet(); } }, icon('users', 20), h('span', { text: 'New group' })) : null,
      h('button', { class: 'list-item', onclick: () => { s.close(); joinPrompt(); } }, icon('link', 20), h('span', { text: 'Join a group with link or code' }))));
  setTimeout(() => inp.focus(), 80);
}

// ====================================================================== thread
export async function openChat(id, { msgId } = {}) {
  let c = S.chats.get(id);
  if (!c) {
    try { const s = await getDoc(chatRef(id)); if (!s.exists()) return toast('Chat not found', 'err'); c = { id, ...s.data() }; S.chats.set(id, c); }
    catch (e) { return toast(friendlyError(e), 'err'); }
  }
  buildThread(c, msgId);
}

function buildThread(c, jumpTo) {
  const t = { chat: c, live: new Map(), older: new Map(), cursor: null, cursorFinal: false, hasMore: false, unsubs: [], timers: [], handled: new Set(), replyTo: null, editing: null, search: '', pinIdx: 0, peer: null, jumpTo, stick: true, els: {}, typingAt: 0, typingClear: null, lastReset: 0 };
  T = t; S.openId = c.id;
  const e = t.els;
  e.av = h('div'); e.name = h('div', { class: 'hname' }); e.sub = h('div', { class: 'hsub' });
  e.pin = h('div', { class: 'pinbar', hidden: true, onclick: () => cyclePin(t) });
  e.searchIn = h('input', { class: 'inp', type: 'search', placeholder: 'Search in chat', oninput: () => { t.search = e.searchIn.value.trim().toLowerCase(); renderMessages(t); } });
  e.searchBar = h('div', { class: 'tsearch', hidden: true }, e.searchIn, h('button', { class: 'icon-btn', onclick: () => toggleSearch(t) }, icon('x')));
  e.msgs = h('div', { class: 'msgs' });
  e.down = h('button', { class: 'scrolldown', hidden: true, 'aria-label': 'Scroll to latest', onclick: () => { e.msgs.scrollTop = e.msgs.scrollHeight; } }, icon('down'));
  e.msgs.addEventListener('scroll', () => { e.down.hidden = e.msgs.scrollHeight - e.msgs.scrollTop - e.msgs.clientHeight < 240; }, { passive: true });
  e.ctx = h('div', { class: 'ctx-bar', hidden: true });
  e.notice = h('div', { class: 'notice', hidden: true });
  buildComposer(t);
  const head = h('div', { class: 'thead' },
    h('button', { class: 'icon-btn back-btn', 'aria-label': 'Back', onclick: backMain }, icon('back')),
    h('button', { class: 'hinfo', onclick: () => openInfo(t) }, e.av, h('div', { style: { minWidth: 0 } }, e.name, e.sub)),
    h('button', { class: 'icon-btn', 'aria-label': 'Search in chat', onclick: () => toggleSearch(t) }, icon('search')),
    h('button', { class: 'icon-btn', 'aria-label': 'Chat menu', onclick: () => threadMenu(t) }, icon('more')));
  const root = h('div', { class: 'thread' }, head, e.pin, e.searchBar, e.msgs, e.down, e.ctx, e.notice, e.composer);
  showMain(root, () => closeThread(t));
  updateHeader(t); updatePin(t); updateComposerState(t);
  renderChatList();

  // live thread listener (latest PAGE messages)
  const q = query(collection(db, 'chats', c.id, 'messages'), orderBy('ts', 'desc'), limit(PAGE));
  t.unsubs.push(onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
    if (T !== t) return;
    if (!t.cursorFinal) { t.cursor = snap.docs[snap.docs.length - 1] || null; t.hasMore = snap.size >= PAGE; if (!snap.metadata.fromCache) t.cursorFinal = true; }
    snap.docChanges({ includeMetadataChanges: true }).forEach((ch) => { if (ch.type !== 'removed') t.live.set(ch.doc.id, mapMsg(ch.doc)); });
    indexMsgs(t); renderMessages(t); markRead(t);
  }, () => toast('Could not load messages.', 'err')));
  if (c.type === 'direct' && !isSelf(c)) {
    const pid = chatMeta(c).peerId;
    t.unsubs.push(onSnapshot(doc(db, 'users', pid), (s) => { if (s.exists()) { t.peer = { uid: pid, ...s.data() }; cacheUser(t.peer); if (T === t) updateHeader(t); } }, () => {}));
  }
  t.timers.push(setInterval(() => { if (T === t) updateHeader(t); }, 20000));
  setTimeout(() => { if (T === t && !matchMedia('(pointer:coarse)').matches) e.ta.focus(); }, 300);
}

function closeThread(t) {
  t.unsubs.forEach((f) => { try { f(); } catch {} });
  t.timers.forEach((x) => clearInterval(x));
  clearTimeout(t.typingClear);
  if (t.typingAt) updateDoc(chatRef(t.chat.id), { ['typing.' + S.user.uid]: 0 }).catch(() => {});
  if (t.els.ta) { const v = t.els.ta.value.trim(); if (v && !t.editing) ls.set('draft_' + t.chat.id, v); }
  if (T === t) { T = null; S.openId = null; }
  renderChatList();
}
function mapMsg(d) { return { id: d.id, ...d.data({ serverTimestamps: 'estimate' }), _pending: d.metadata.hasPendingWrites }; }
function indexMsgs(t) {
  msgIndex.set(t.chat.id, [...t.older.values(), ...t.live.values()].filter((m) => m.type !== 'system' && !m.deletedAll && m.text).slice(-150).map((m) => ({ id: m.id, text: m.text, ts: tsMs(m.ts) })));
}
function threadChatUpdated() {
  const c = S.chats.get(T.chat.id);
  if (c) T.chat = c;
  updateHeader(T); updatePin(T); updateComposerState(T);
}

function updateHeader(t) {
  const m = chatMeta(t.chat), e = t.els;
  e.av.replaceChildren(avatarEl(t.peer && !m.group && !m.self ? t.peer : m.av, 40));
  e.name.replaceChildren(h('span', { text: m.name, style: { overflow: 'hidden', textOverflow: 'ellipsis' } }), (t.peer ? t.peer.verified : m.verified) ? verifiedBadge(15) : null);
  const c = t.chat, me = S.user.uid, now = Date.now();
  const typers = Object.entries(c.typing || {}).filter(([u, ts]) => u !== me && ts && now - ts < 6000).map(([u]) => u);
  let txt = '', live = false;
  if (typers.length) { txt = c.type === 'group' ? ((userSync(typers[0]) || {}).name || 'Someone').split(' ')[0] + ' is typing...' : 'typing...'; live = true; setTimeout(() => { if (T === t) updateHeader(t); }, 6200); }
  else if (c.type === 'group') txt = (c.members || []).length + ' members';
  else if (isSelf(c)) txt = 'Message yourself';
  else if (t.peer && t.peer.lastSeen) { txt = lastSeenText(t.peer.lastSeen); live = txt === 'online'; }
  e.sub.textContent = txt; e.sub.className = 'hsub' + (live ? ' live' : '');
}

function updatePin(t) {
  const pins = t.chat.pinnedMsgs || [], e = t.els;
  if (!pins.length) { e.pin.hidden = true; return; }
  if (t.pinIdx >= pins.length) t.pinIdx = 0;
  e.pin.hidden = false;
  e.pin.replaceChildren(icon('pin', 16), h('span', { class: 'pn', text: 'Pinned ' + (t.pinIdx + 1) + '/' + pins.length }), h('span', { class: 'pt', text: pins[t.pinIdx].text }));
}
function cyclePin(t) {
  const pins = t.chat.pinnedMsgs || []; if (!pins.length) return;
  scrollToMsg(t, pins[t.pinIdx].id); t.pinIdx = (t.pinIdx + 1) % pins.length; updatePin(t);
}
function toggleSearch(t) {
  const e = t.els; e.searchBar.hidden = !e.searchBar.hidden;
  if (e.searchBar.hidden) { e.searchIn.value = ''; t.search = ''; renderMessages(t); } else e.searchIn.focus();
}

// ---------------------------------------------------------------------- composer
function buildComposer(t) {
  const e = t.els, c = t.chat;
  e.ta = h('textarea', { class: 'compose-ta', rows: 1, placeholder: 'Message', maxlength: S.cfg.limits.maxMessageLength, 'aria-label': 'Message' });
  e.ta.value = ls.get('draft_' + c.id, '');
  const grow = () => { e.ta.style.height = 'auto'; e.ta.style.height = Math.min(e.ta.scrollHeight, 120) + 'px'; };
  e.ta.addEventListener('input', () => { grow(); const v = e.ta.value.trim(); if (v) ls.set('draft_' + c.id, v); else ls.del('draft_' + c.id); onTyping(t); });
  e.ta.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && matchMedia('(pointer:fine)').matches) { ev.preventDefault(); submit(t); } });
  e.attach = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Attach', onclick: () => attachMenu(t) }, icon('plus'));
  e.box = h('div', { class: 'composer-wrap' },
    h('div', { class: 'composer' },
      h('div', { class: 'cbox' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Emoji', onclick: () => pickEmoji((em) => { const p = e.ta.selectionStart ?? e.ta.value.length; e.ta.setRangeText(em, p, e.ta.selectionEnd ?? p, 'end'); e.ta.dispatchEvent(new Event('input')); }, true) }, icon('smile')),
        e.ta, e.attach),
      h('button', { class: 'sendbtn', type: 'button', 'aria-label': 'Send', onclick: () => submit(t) }, icon('send', 22))));
  e.composer = h('div', {}, e.box);
  setTimeout(grow, 0);
}
function updateComposerState(t) {
  const c = t.chat, e = t.els, me = S.user.uid;
  let msg = null, action = null;
  if (c.type === 'group' && c.onlyAdmins && !iAmAdmin(c)) msg = 'Only admins can send messages in this group.';
  else if (c.type === 'direct' && !isSelf(c) && (S.me.blocked || []).includes(chatMeta(c).peerId)) { msg = 'You blocked this contact.'; action = ['Unblock', () => toggleBlock(chatMeta(c).peerId)]; }
  else if (c.type === 'group' && !(c.members || []).includes(me)) msg = 'You are no longer a member of this group.';
  e.notice.hidden = !msg; e.composer.hidden = !!msg;
  if (msg) e.notice.replaceChildren(msg, action ? h('div', {}, h('button', { class: 'btn small', onclick: action[1] }, action[0])) : null);
  e.attach.hidden = !(feat('images') || (feat('polls') && true));
  e.ta.maxLength = S.cfg.limits.maxMessageLength;
}
function attachMenu(t) {
  actionSheet('Attach', [
    feat('images') && { label: 'Photo', icon: 'image', onclick: () => sendPhoto(t) },
    feat('polls') && { label: 'Poll', icon: 'poll', onclick: () => pollSheet(t) }
  ]);
}
function onTyping(t) {
  const c = t.chat; if (isSelf(c)) return;
  const now = Date.now();
  if (now - t.typingAt > 2500) { t.typingAt = now; updateDoc(chatRef(c.id), { ['typing.' + S.user.uid]: now }).catch(() => {}); }
  clearTimeout(t.typingClear);
  t.typingClear = setTimeout(() => { t.typingAt = 0; updateDoc(chatRef(c.id), { ['typing.' + S.user.uid]: 0 }).catch(() => {}); }, 4000);
}

export async function sendTo(c, { text = '', image = null, poll = null, reply = null, forwarded = false, system = false } = {}) {
  const me = S.user.uid;
  const ref = doc(collection(db, 'chats', c.id, 'messages'));
  const exp = c.disappear > 0 && feat('disappearing') ? Date.now() + c.disappear * 1000 : null;
  const type = system ? 'system' : poll ? 'poll' : image ? 'image' : 'text';
  const data = { sender: me, senderName: S.me.name, type, text, reactions: {}, votes: {}, delivered: {}, read: {}, deletedFor: [], deletedAll: false, edited: false, ts: serverTimestamp(), expiresAt: exp };
  if (image) data.image = image; if (poll) data.poll = poll; if (reply) data.replyTo = reply; if (forwarded) data.forwarded = true;
  const prev = system ? text : poll ? '📊 ' + poll.q : image ? '📷 ' + (text || 'Photo') : text;
  const upd = { lastMessage: { id: ref.id, text: snippet(prev, 100), sender: me, name: S.me.name, type, ts: Date.now() }, lastMessageAt: serverTimestamp(), ['typing.' + me]: 0 };
  if (!system) (c.members || []).forEach((u) => { if (u !== me) upd['unread.' + u] = increment(1); });
  const b = writeBatch(db); b.set(ref, data); b.update(chatRef(c.id), upd);
  await b.commit();
  return ref.id;
}
const sendSystem = (c, text) => sendTo(c, { text, system: true }).catch(() => {});
function sendFail(e) { toast(e && e.code === 'permission-denied' ? 'Message could not be delivered.' : friendlyError(e), 'err'); }

async function submit(t) {
  const e = t.els, text = e.ta.value.trim();
  if (!text) return;
  if (text.length > S.cfg.limits.maxMessageLength) return toast('Message is too long (max ' + S.cfg.limits.maxMessageLength + ' characters).', 'err');
  if (t.editing) {
    const m = t.editing; t.editing = null; setCtx(t);
    e.ta.value = ''; e.ta.style.height = 'auto';
    if (text !== m.text) updateDoc(msgRef(t.chat.id, m.id), { text, edited: true, editedAt: Date.now() }).catch(sendFail);
    return;
  }
  const reply = t.replyTo; t.replyTo = null; setCtx(t);
  e.ta.value = ''; e.ta.style.height = 'auto'; ls.del('draft_' + t.chat.id);
  clearTimeout(t.typingClear); t.typingAt = 0;
  t.stick = true;
  sendTo(t.chat, { text, reply }).catch(sendFail);
}
function setCtx(t) {
  const e = t.els;
  if (t.editing) { e.ctx.hidden = false; e.ctx.replaceChildren(icon('edit', 18), h('div', { class: 'ct' }, h('b', { text: 'Edit message' }), h('span', { text: snippet(t.editing.text, 80) })), h('button', { class: 'icon-btn', onclick: () => { t.editing = null; e.ta.value = ''; setCtx(t); } }, icon('x', 18))); }
  else if (t.replyTo) { const r = t.replyTo; e.ctx.hidden = false; e.ctx.replaceChildren(icon('reply', 18), h('div', { class: 'ct' }, h('b', { text: r.sender === S.user.uid ? 'You' : r.name || 'User' }), h('span', { text: r.text })), h('button', { class: 'icon-btn', onclick: () => { t.replyTo = null; setCtx(t); } }, icon('x', 18))); }
  else { e.ctx.hidden = true; e.ctx.replaceChildren(); }
}

async function sendPhoto(t) {
  try {
    const f = await pickImageFile(); if (!f) return;
    const img = await compressImage(f, { maxDim: 640, limit: 35000 });
    const cap = h('input', { class: 'inp', placeholder: 'Add a caption…', maxlength: 300 });
    const s = openSheet('Send photo', [h('img', { src: img, alt: 'Preview', style: { maxWidth: '100%', maxHeight: '45dvh', display: 'block', margin: '0 auto 10px', borderRadius: '10px' } }), cap,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => { s.close(); const reply = t.replyTo; t.replyTo = null; setCtx(t); t.stick = true; sendTo(t.chat, { text: cap.value.trim(), image: img, reply }).catch(sendFail); } }, icon('send', 18), 'Send'))]);
  } catch (e) { toast(friendlyError(e), 'err'); }
}
function pollSheet(t) {
  const q = h('input', { class: 'inp', placeholder: 'Ask a question', maxlength: 200 });
  const opts = [h('input', { class: 'inp', placeholder: 'Option 1', maxlength: 80 }), h('input', { class: 'inp', placeholder: 'Option 2', maxlength: 80 })];
  const list = h('div'); const redraw = () => list.replaceChildren(...opts.map((o) => h('div', { class: 'opt-input' }, o)));
  redraw();
  let multi = false;
  const s = openSheet('Create poll', [q, h('div', { class: 'section-h', style: { padding: '10px 0 2px' }, text: 'Options' }), list,
    h('button', { class: 'link-btn', onclick: () => { if (opts.length >= 8) return toast('Maximum 8 options', 'err'); opts.push(h('input', { class: 'inp', placeholder: 'Option ' + (opts.length + 1), maxlength: 80 })); redraw(); } }, '+ Add option'),
    toggleRow('Allow multiple answers', false, (v) => { multi = v; }),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => {
      const question = q.value.trim(), options = opts.map((o) => o.value.trim()).filter(Boolean);
      if (!question || options.length < 2) return toast('Add a question and at least 2 options', 'err');
      s.close(); t.stick = true; sendTo(t.chat, { text: '', poll: { q: question, options, multi } }).catch(sendFail);
    } }, 'Send poll'))]);
}

// ---------------------------------------------------------------------- rendering messages
function visibleMsgs(t) {
  const me = S.user.uid, cl = (prefs().cleared || {})[t.chat.id] || 0, now = Date.now();
  const all = new Map([...t.older, ...t.live]);
  return [...all.values()].filter((m) => !(m.deletedFor || []).includes(me) && tsMs(m.ts) > cl && !(m.expiresAt && m.expiresAt < now) && !(t.chat.type === 'group' && (S.me.blocked || []).includes(m.sender) && m.sender !== me))
    .sort((a, b) => tsMs(a.ts) - tsMs(b.ts) || (a.id < b.id ? -1 : 1));
}
function renderMessages(t) {
  if (T !== t) return;
  const box = t.els.msgs;
  const nearBottom = t.stick || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const prevH = box.scrollHeight, prevTop = box.scrollTop;
  let list = visibleMsgs(t);
  if (t.search) list = list.filter((m) => (m.text || '').toLowerCase().includes(t.search));
  const frag = document.createDocumentFragment();
  if (t.hasMore && !t.search) frag.append(h('button', { class: 'loadmore', onclick: () => loadOlder(t) }, 'Load older messages'));
  if (!list.length) frag.append(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: t.search ? '🔍' : '👋' }), h('p', { text: t.search ? 'No matching messages.' : isSelf(t.chat) ? 'Save notes, links and photos here.' : 'No messages yet. Say hello!' })));
  let lastDay = '';
  list.forEach((m) => {
    const ms = tsMs(m.ts), d = new Date(ms).toDateString();
    if (d !== lastDay) { lastDay = d; frag.append(h('div', { class: 'dsep' }, h('span', { text: fmtDay(ms) }))); }
    frag.append(bubble(t, m, ms));
  });
  box.replaceChildren(frag);
  if (t.keepAnchor) { box.scrollTop = box.scrollHeight - prevH + prevTop; t.keepAnchor = false; }
  else if (nearBottom) { box.scrollTop = box.scrollHeight; t.stick = false; }
  else box.scrollTop = prevTop;
  if (t.jumpTo) { const id = t.jumpTo; t.jumpTo = null; setTimeout(() => scrollToMsg(t, id), 80); }
}
async function loadOlder(t) {
  if (!t.cursor) return;
  try {
    const s = await getDocs(query(collection(db, 'chats', t.chat.id, 'messages'), orderBy('ts', 'desc'), startAfter(t.cursor), limit(PAGE)));
    s.docs.forEach((d) => t.older.set(d.id, mapMsg(d)));
    t.cursor = s.docs[s.docs.length - 1] || t.cursor; t.hasMore = s.size >= PAGE;
    t.keepAnchor = true; indexMsgs(t); renderMessages(t);
  } catch (e) { toast(friendlyError(e), 'err'); }
}
function scrollToMsg(t, id) {
  const el = t.els.msgs.querySelector('[data-id="' + CSS.escape(id) + '"]');
  if (!el) return toast('That message is older. Load earlier messages first.');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 1500);
}
function ticks(t, m) {
  if (m._pending) return icon('clock', 13, 'tk');
  const c = t.chat, me = S.user.uid, others = (c.members || []).filter((x) => x !== me);
  let st = 'sent';
  if (others.length) {
    const rc = S.me.privacy?.receipts !== false && feat('readReceipts');
    const rd = others.filter((o) => (m.read || {})[o]).length, dl = others.filter((o) => (m.delivered || {})[o] || (m.read || {})[o]).length;
    if (c.type === 'direct') st = rd && rc ? 'read' : dl ? 'delivered' : 'sent';
    else st = rd === others.length && rc ? 'read' : rd > 0 ? 'delivered' : 'sent';
  }
  return icon(st === 'sent' ? 'check' : 'dcheck', 15, 'tk' + (st === 'read' ? ' read' : ''));
}
function isStarred(t, m) { return (prefs().starred || []).some((x) => x.k === t.chat.id + '/' + m.id); }
function bubble(t, m, ms) {
  if (m.type === 'system') return h('div', { class: 'sys', 'data-id': m.id, text: m.text });
  const me = S.user.uid, mine = m.sender === me, grp = t.chat.type === 'group';
  const b = h('div', { class: 'bubble' });
  if (grp && !mine) b.append(h('div', { class: 'sender', style: { color: colorFor(m.sender) }, text: m.senderName || 'User' }));
  if (m.forwarded && !m.deletedAll) b.append(h('div', { class: 'fwd' }, icon('forward', 12), 'Forwarded'));
  if (m.replyTo && !m.deletedAll) {
    b.append(h('div', { class: 'quote', onclick: (ev) => { ev.stopPropagation(); if (!m.replyTo.status) scrollToMsg(t, m.replyTo.id); } },
      h('b', { text: m.replyTo.sender === me ? 'You' : (m.replyTo.name || 'User') }), h('span', { text: m.replyTo.text })));
  }
  if (m.deletedAll) b.append(h('div', { class: 'deleted' }, icon('block', 15), 'This message was deleted'));
  else {
    if (m.image) b.append(h('img', { class: 'mimg', src: m.image, alt: 'Photo', onclick: (ev) => { ev.stopPropagation(); openSheet('Photo', h('img', { src: m.image, alt: 'Photo', style: { width: '100%', borderRadius: '8px' } })); } }));
    if (m.type === 'poll' && m.poll) b.append(pollEl(t, m));
    if (m.text) b.append(h('div', { class: 'txt' }, renderRich(m.text)));
  }
  const meta = h('span', { class: 'meta' }, isStarred(t, m) ? h('span', { class: 'star' }, icon('star', 11)) : null, m.edited && !m.deletedAll ? h('span', { text: 'edited' }) : null, h('span', { text: fmtTime(ms) }), mine ? ticks(t, m) : null);
  b.append(meta, h('div', { class: 'clear' }));
  const rc = {};
  Object.entries(m.reactions || {}).forEach(([u, em]) => { (rc[em] ||= []).push(u); });
  if (Object.keys(rc).length && feat('reactions')) {
    b.append(h('div', { class: 'reacts' }, Object.entries(rc).map(([em, us]) => h('button', { class: 'rpill' + (us.includes(me) ? ' mine' : ''), onclick: (ev) => { ev.stopPropagation(); react(t, m, em); } }, em, us.length > 1 ? h('small', { text: us.length }) : null))));
  }
  b.addEventListener('click', (ev) => { if (ev.target.closest('a')) return; msgMenu(t, m); });
  return h('div', { class: 'row ' + (mine ? 'out' : 'in'), 'data-id': m.id }, b);
}
function pollEl(t, m) {
  const p = m.poll, votes = m.votes || {}, me = S.user.uid;
  const total = Object.values(votes).filter((a) => a && a.length).length, mv = votes[me] || [];
  return h('div', { class: 'poll' }, h('div', { class: 'pq', text: '📊 ' + p.q }), h('small', { text: p.multi ? 'Select one or more' : 'Select one' }),
    p.options.map((o, i) => {
      const n = Object.values(votes).filter((a) => a && a.includes(i)).length, pct = total ? Math.round((n / total) * 100) : 0;
      return h('button', { class: 'popt' + (mv.includes(i) ? ' me' : ''), onclick: (ev) => { ev.stopPropagation(); vote(t, m, i); } },
        h('div', { class: 'bar', style: { width: pct + '%' } }), h('div', { class: 'pl' }, h('span', { text: o }), h('b', { text: n })));
    }), h('small', { text: total + ' vote' + (total === 1 ? '' : 's') }));
}
function vote(t, m, i) {
  const me = S.user.uid, mv = (m.votes || {})[me] || [];
  const next = m.poll.multi ? (mv.includes(i) ? mv.filter((x) => x !== i) : [...mv, i]) : (mv.includes(i) ? [] : [i]);
  updateDoc(msgRef(t.chat.id, m.id), { ['votes.' + me]: next }).catch(sendFail);
}
function react(t, m, em) {
  if (!feat('reactions')) return;
  const me = S.user.uid, cur = (m.reactions || {})[me];
  updateDoc(msgRef(t.chat.id, m.id), { ['reactions.' + me]: cur === em ? deleteField() : em }).catch(sendFail);
}

function markRead(t) {
  if (document.hidden || T !== t) return;
  const me = S.user.uid, c = t.chat, b = writeBatch(db);
  const wantRead = S.me.privacy?.receipts !== false && feat('readReceipts');
  let n = 0;
  for (const m of t.live.values()) {
    if (m.sender === me || m._pending || t.handled.has(m.id) || m.type === 'system') continue;
    const upd = {};
    if (c.type === 'direct' && !(m.delivered || {})[me]) upd['delivered.' + me] = Date.now();
    if (wantRead && !(m.read || {})[me]) upd['read.' + me] = Date.now();
    t.handled.add(m.id);
    if (Object.keys(upd).length) { b.update(msgRef(c.id, m.id), upd); if (++n >= 30) break; }
  }
  if (n) b.commit().catch(() => {});
  if (((c.unread || {})[me] || 0) > 0 && Date.now() - t.lastReset > 3000) { t.lastReset = Date.now(); updateDoc(chatRef(c.id), { ['unread.' + me]: 0 }).catch(() => {}); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && T) markRead(T); });
on('me', () => { if (T) { renderMessages(T); updateComposerState(T); } renderChatList(); });
on('cfg', () => { if (T) updateComposerState(T); });

// ---------------------------------------------------------------------- message menu / actions
function msgMenu(t, m) {
  const me = S.user.uid, c = t.chat, mine = m.sender === me, del = m.deletedAll;
  const s = openSheet('Message', null);
  const items = [];
  if (!del && feat('reactions')) {
    const cur = (m.reactions || {})[me];
    s.body.append(h('div', { class: 'react-row' }, QUICK.map((em) => h('button', { class: cur === em ? 'on' : '', 'aria-label': 'React ' + em, onclick: () => { s.close(); react(t, m, em); } }, em)),
      h('button', { 'aria-label': 'More emoji', onclick: () => { s.close(); pickEmoji((em) => react(t, m, em)); } }, '➕')));
  }
  const act = (label, ic, fn, danger) => items.push(h('button', { class: 'list-item' + (danger ? ' danger' : ''), onclick: () => { s.close(); fn(); } }, icon(ic, 20), h('span', { text: label })));
  const canEdit = mine && !del && m.type === 'text' && Date.now() - tsMs(m.ts) <= S.cfg.limits.editWindowMin * 60000;
  if (!del) {
    act('Reply', 'reply', () => { t.replyTo = { id: m.id, sender: m.sender, name: m.senderName || 'User', text: snippet(m.image && !m.text ? '📷 Photo' : m.type === 'poll' ? '📊 ' + m.poll.q : m.text, 100) }; setCtx(t); t.els.ta.focus(); });
    if (m.text) act('Copy', 'copy', () => copyText(m.text));
    if (m.type !== 'poll') act('Forward', 'forward', () => forwardDlg(m));
    act(isStarred(t, m) ? 'Unstar' : 'Star', 'star', () => toggleStar(t, m));
    act((c.pinnedMsgs || []).some((p) => p.id === m.id) ? 'Unpin' : 'Pin', 'pin', () => togglePin(t, m));
    if (canEdit) act('Edit', 'edit', () => { t.editing = m; t.replyTo = null; t.els.ta.value = m.text; t.els.ta.dispatchEvent(new Event('input')); setCtx(t); t.els.ta.focus(); });
    if (mine) act('Message info', 'info', () => msgInfo(t, m));
    if (m.text) act('Share', 'share', () => shareOrCopy(m.text, chatMeta(c).name));
    if (!mine) act('Report', 'flag', () => reportDialog({ type: 'message', targetId: m.id, chatId: c.id, msgId: m.id, targetUid: m.sender, text: snippet(m.text || '[image]', 300) }));
  }
  act('Delete for me', 'trash', () => updateDoc(msgRef(c.id, m.id), { deletedFor: arrayUnion(me) }).catch(sendFail), true);
  if (mine && !del) act('Delete for everyone', 'trash', async () => { if (await confirmDlg('Delete this message for everyone?', 'Delete', true)) updateDoc(msgRef(c.id, m.id), { deletedAll: true, text: '', image: deleteField() }).catch(sendFail); }, true);
  s.body.append(h('div', { class: 'list' }, items));
}
async function toggleStar(t, m) {
  const key = t.chat.id + '/' + m.id, arr = [...(prefs().starred || [])], i = arr.findIndex((x) => x.k === key);
  if (i >= 0) arr.splice(i, 1);
  else {
    if (arr.length >= 200) return toast('Starred limit reached (200)', 'err');
    arr.push({ k: key, chatId: t.chat.id, msgId: m.id, text: snippet(m.image && !m.text ? '📷 Photo' : m.type === 'poll' ? '📊 ' + m.poll.q : m.text, 200), name: m.senderName || '', ts: tsMs(m.ts), chat: chatMeta(t.chat).name });
  }
  updateDoc(meRef(), { 'prefs.starred': arr }).catch(sendFail);
}
function togglePin(t, m) {
  const pins = [...(t.chat.pinnedMsgs || [])], i = pins.findIndex((p) => p.id === m.id);
  if (i >= 0) pins.splice(i, 1);
  else { if (pins.length >= 3) return toast('You can pin up to 3 messages', 'err'); pins.push({ id: m.id, text: snippet(m.image && !m.text ? '📷 Photo' : m.type === 'poll' ? '📊 ' + m.poll.q : m.text, 80) }); }
  updateDoc(chatRef(t.chat.id), { pinnedMsgs: pins }).catch(sendFail);
}
async function msgInfo(t, m) {
  const c = t.chat, me = S.user.uid, others = (c.members || []).filter((x) => x !== me);
  const rows = [h('div', { class: 'kv' }, h('span', { text: 'Sent' }), h('span', { text: new Date(tsMs(m.ts)).toLocaleString() }))];
  if (!others.length) rows.push(h('p', { class: 'muted', text: 'Saved to your notes.' }));
  await Promise.all(others.map((o) => getUser(o)));
  others.forEach((o) => {
    const u = userSync(o) || { name: 'User' }, d = (m.delivered || {})[o], r = (m.read || {})[o];
    rows.push(h('div', { class: 'member' }, avatarEl(u, 36), h('div', { class: 'grow' }, h('b', { text: u.name }),
      h('div', { class: 'muted small', text: 'Delivered: ' + (d || r ? new Date(d || r).toLocaleString() : '—') }), h('div', { class: 'muted small', text: 'Read: ' + (r ? new Date(r).toLocaleString() : '—') }))));
  });
  openSheet('Message info', rows);
}
function forwardDlg(m) {
  const q = h('input', { class: 'inp', type: 'search', placeholder: 'Search chats' }); const list = h('div', { class: 'list' });
  const s = openSheet('Forward to…', [q, list]);
  const draw = () => {
    const t = q.value.trim().toLowerCase(), me = S.user.uid;
    const cs = [...S.chats.values()].filter((c) => c.lastMessage || c.type === 'group' || isSelf(c))
      .filter((c) => !(c.type === 'group' && c.onlyAdmins && !iAmAdmin(c)) && chatMeta(c).name.toLowerCase().includes(t))
      .filter((c) => c.type !== 'direct' || isSelf(c) || !(S.me.blocked || []).includes(chatMeta(c).peerId));
    list.replaceChildren(...cs.map((c) => { const mt = chatMeta(c); return h('button', { class: 'list-item', onclick: () => { s.close(); sendTo(c, { text: m.text || '', image: m.image || null, forwarded: true }).then(() => toast('Forwarded', 'ok')).catch(sendFail); } }, avatarEl(mt.av, 38), h('span', { text: mt.name })); }));
    if (!cs.length) list.append(h('p', { class: 'muted center', text: 'No chats found.' }));
    void me;
  };
  q.addEventListener('input', draw); draw();
}

// ---------------------------------------------------------------------- thread menu & info
function threadMenu(t) {
  const c = t.chat, m = chatMeta(c), p = prefs();
  actionSheet(m.name, [
    { label: 'Search in chat', icon: 'search', onclick: () => toggleSearch(t) },
    { label: c.type === 'group' ? 'Group info' : 'Contact info', icon: 'info', onclick: () => openInfo(t) },
    { label: (p.muted || []).includes(c.id) ? 'Unmute notifications' : 'Mute notifications', icon: 'bellOff', onclick: () => togglePref('muted', c.id) },
    feat('disappearing') && { label: 'Disappearing messages', icon: 'clock', onclick: () => disappearSheet(t) },
    { label: 'Export chat', icon: 'download', onclick: () => exportChat(c) },
    c.type === 'direct' && !m.self && { label: (S.me.blocked || []).includes(m.peerId) ? 'Unblock' : 'Block', icon: 'block', onclick: () => toggleBlock(m.peerId) },
    c.type === 'direct' && !m.self && { label: 'Report', icon: 'flag', onclick: () => reportDialog({ type: 'user', targetId: m.peerId, chatId: c.id, targetUid: m.peerId, text: m.name }) },
    { label: 'Clear chat (for me)', icon: 'trash', danger: true, onclick: async () => { if (await confirmDlg('Clear all messages in this chat for you?', 'Clear', true)) { await updateDoc(meRef(), { ['prefs.cleared.' + c.id]: Date.now() }); toast('Chat cleared'); renderMessages(t); } } }
  ]);
}
function disappearSheet(t) {
  const c = t.chat;
  const s = openSheet('Disappearing messages', null);
  const set = async (sec) => {
    s.close();
    try { await updateDoc(chatRef(c.id), { disappear: sec }); sendSystem(c, S.me.name + (sec ? ' turned on disappearing messages (' + (sec === 86400 ? '24 hours' : '7 days') + ')' : ' turned off disappearing messages')); } catch (e) { sendFail(e); }
  };
  s.body.append(h('p', { class: 'muted small', text: 'New messages will be hidden for everyone after the chosen time.' }),
    h('div', { class: 'seg' }, [['Off', 0], ['24 hours', 86400], ['7 days', 604800]].map(([l, v]) => h('button', { class: (c.disappear || 0) === v ? 'on' : '', onclick: () => set(v) }, l))));
}
function openInfo(t) { const c = t.chat; if (c.type === 'group') groupInfo(c.id); else contactInfo(t); }

async function contactInfo(t) {
  const c = t.chat, m = chatMeta(c);
  const u = isSelf(c) ? S.me : await getUser(m.peerId, true);
  const blocked = !m.self && (S.me.blocked || []).includes(m.peerId);
  const s = openSheet(m.self ? 'Your notes' : 'Contact info', null);
  s.body.append(h('div', { class: 'profile-hero' }, avatarEl(u, 96), h('h2', {}, u.name, u.verified ? verifiedBadge(20) : null), h('p', { text: '@' + (u.username || '') }), h('p', { text: u.about || '' })),
    h('div', { class: 'list' },
      feat('disappearing') && h('button', { class: 'list-item', onclick: () => { s.close(); disappearSheet(t); } }, icon('clock', 20), h('span', { class: 'grow' }, 'Disappearing messages', h('span', { class: 'sub', text: c.disappear ? (c.disappear === 86400 ? '24 hours' : '7 days') : 'Off' }))),
      h('button', { class: 'list-item', onclick: () => { s.close(); exportChat(c); } }, icon('download', 20), h('span', { text: 'Export chat' })),
      !m.self && h('button', { class: 'list-item', onclick: () => { s.close(); toggleBlock(m.peerId); } }, icon('block', 20), h('span', { text: blocked ? 'Unblock' : 'Block' })),
      !m.self && h('button', { class: 'list-item danger', onclick: () => { s.close(); reportDialog({ type: 'user', targetId: m.peerId, chatId: c.id, targetUid: m.peerId, text: u.name }); } }, icon('flag', 20), h('span', { text: 'Report' }))));
}
export async function toggleBlock(uid) {
  const me = S.user.uid, isB = (S.me.blocked || []).includes(uid);
  if (!isB && !(await confirmDlg('Block this contact? They will not be able to send you messages.', 'Block', true))) return;
  try {
    await updateDoc(meRef(), { blocked: isB ? arrayRemove(uid) : arrayUnion(uid) });
    const id = dmId(me, uid);
    if (S.chats.has(id)) await updateDoc(chatRef(id), { blockedBy: isB ? arrayRemove(me) : arrayUnion(me) });
    toast(isB ? 'Contact unblocked' : 'Contact blocked', 'ok');
  } catch (e) { toast(friendlyError(e), 'err'); }
}

// ====================================================================== groups
export function createGroupSheet() {
  if (!feat('groups')) return toast('Group creation is currently disabled.', 'err');
  const name = h('input', { class: 'inp', placeholder: 'Group name', maxlength: 60 });
  const desc = h('textarea', { class: 'inp', rows: 2, placeholder: 'Description (optional)', maxlength: 300 });
  let icon_ = '👥', photo = '';
  const prev = h('div', { style: { display: 'flex', justifyContent: 'center', margin: '4px 0' } });
  const drawAv = () => prev.replaceChildren(avatarEl({ name: name.value || 'G', avatar: photo ? '' : icon_, photo }, 72));
  drawAv();
  const picker = h('div', { class: 'avpick' }, AVATAR_EMOJIS.slice(0, 16).map((e) => h('button', { type: 'button', onclick: () => { icon_ = e; photo = ''; drawAv(); } }, e)));
  const members = new Map();
  const chips = h('div', { class: 'chipbox' });
  const drawChips = () => chips.replaceChildren(...[...members.values()].map((u) => h('span', { class: 'pill' }, u.name, h('button', { 'aria-label': 'Remove', onclick: () => { members.delete(u.uid); drawChips(); } }, icon('x', 14)))));
  const un = h('input', { class: 'inp', placeholder: 'Add member by @username', autocapitalize: 'none', maxlength: 21 });
  const add = async () => {
    try {
      const u = await findUserByUsername(un.value);
      if (!u || u.deleted) return toast('No user found with that @username', 'err');
      if (u.uid === S.user.uid || members.has(u.uid)) return toast('Already added');
      if ((u.blocked || []).includes(S.user.uid)) return toast('You cannot add this user', 'err');
      members.set(u.uid, u); un.value = ''; drawChips();
    } catch (e) { toast(friendlyError(e), 'err'); }
  };
  un.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  const s = openSheet('New group', [prev, h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: async () => { try { const f = await pickImageFile(); if (!f) return; photo = await compressImage(f, { maxDim: 200 }); drawAv(); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Upload photo')), picker, name, h('div', { style: { height: '8px' } }), desc,
    h('div', { class: 'section-h', style: { padding: '12px 0 4px' }, text: 'Members' }), chips, h('div', { style: { display: 'flex', gap: '8px' } }, un, h('button', { class: 'btn', onclick: add }, 'Add')),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: async () => {
      const nm = name.value.trim(); if (!nm) return toast('Enter a group name', 'err');
      try {
        const me = S.user.uid, ref = doc(collection(db, 'chats')), code = randCode(12);
        const data = { type: 'group', name: nm, desc: desc.value.trim(), icon: photo ? '' : icon_, photo, members: [me, ...members.keys()], admins: [me], createdBy: me, createdAt: serverTimestamp(), lastMessageAt: serverTimestamp(), lastMessage: null, unread: {}, typing: {}, pinnedMsgs: [], disappear: 0, blockedBy: [], onlyAdmins: false, inviteCode: code };
        const b = writeBatch(db); b.set(ref, data); b.set(doc(db, 'invites', code), { chatId: ref.id, createdBy: me }); await b.commit();
        const c = { id: ref.id, ...data, createdAt: Date.now(), lastMessageAt: Date.now() }; S.chats.set(c.id, c);
        s.close(); await sendSystem(c, S.me.name + ' created group “' + nm + '”'); openChat(c.id);
      } catch (e) { toast(friendlyError(e), 'err'); }
    } }, 'Create group'))]);
  name.addEventListener('input', drawAv);
}

async function groupInfo(id) {
  const s = openSheet('Group info', null, { onClose: () => { infoRefresh = null; } });
  const render = async () => {
    const c = S.chats.get(id); if (!c) { s.close(); return; }
    const me = S.user.uid, admin = iAmAdmin(c), mems = (c.members || []).slice(0, 100);
    await Promise.all(mems.map((u) => getUser(u)));
    const link = c.inviteCode ? baseUrl() + '?join=' + c.inviteCode : '';
    const body = [
      h('div', { class: 'profile-hero' }, avatarEl({ name: c.name, avatar: c.icon, photo: c.photo }, 96), h('h2', { text: c.name }), h('p', { text: (c.members || []).length + ' members' }), c.desc ? h('p', { text: c.desc }) : null),
      admin ? h('div', { class: 'list' }, h('button', { class: 'list-item', onclick: () => editGroup(c) }, icon('edit', 20), h('span', { text: 'Edit group info' }))) : null,
      admin ? toggleRow('Only admins can send messages', !!c.onlyAdmins, (v) => updateDoc(chatRef(id), { onlyAdmins: v }).catch(sendFail)) : (c.onlyAdmins ? h('p', { class: 'muted small', text: 'Only admins can send messages.' }) : null),
      feat('disappearing') ? h('div', { class: 'list' }, h('button', { class: 'list-item', onclick: () => { if (T && T.chat.id === id) disappearSheet(T); } }, icon('clock', 20), h('span', { class: 'grow' }, 'Disappearing messages', h('span', { class: 'sub', text: c.disappear ? (c.disappear === 86400 ? '24 hours' : '7 days') : 'Off' })))) : null,
      h('div', { class: 'section-h', style: { padding: '12px 0 4px' }, text: 'Invite link' }),
      link ? h('div', {}, h('div', { class: 'muted small', style: { wordBreak: 'break-all' }, text: link }), h('div', { class: 'btn-row', style: { justifyContent: 'flex-start' } },
        h('button', { class: 'btn small', onclick: () => copyText(link, 'Invite link copied') }, 'Copy'), h('button', { class: 'btn small ghost', onclick: () => shareOrCopy(link, c.name) }, 'Share'),
        admin ? h('button', { class: 'btn small ghost', onclick: () => newInvite(c) }, 'Regenerate') : null, admin ? h('button', { class: 'btn small danger', onclick: () => revokeInvite(c) }, 'Revoke') : null))
        : h('div', {}, h('p', { class: 'muted small', text: 'Invite link is disabled.' }), admin ? h('button', { class: 'btn small', onclick: () => newInvite(c) }, 'Create link') : null),
      h('div', { class: 'section-h', style: { padding: '14px 0 4px' }, text: (c.members || []).length + ' members' }),
      admin ? h('button', { class: 'link-btn', onclick: () => addMember(c) }, '+ Add member by @username') : null,
      ...mems.map((uid) => {
        const u = userSync(uid) || { name: 'User', uid };
        return h('button', { class: 'member', onclick: () => memberMenu(c, u) }, avatarEl(u, 42), h('div', { class: 'grow' }, h('b', { text: uid === me ? 'You' : u.name }), u.verified ? verifiedBadge(14) : null, h('div', { class: 'muted small', text: '@' + (u.username || '') })), (c.admins || []).includes(uid) ? h('span', { class: 'tag', text: 'Admin' }) : null);
      }),
      h('div', { class: 'list', style: { marginTop: '10px' } },
        h('button', { class: 'list-item', onclick: () => { s.close(); exportChat(c); } }, icon('download', 20), h('span', { text: 'Export chat' })),
        h('button', { class: 'list-item danger', onclick: () => { s.close(); reportDialog({ type: 'group', targetId: id, chatId: id, text: c.name }); } }, icon('flag', 20), h('span', { text: 'Report group' })),
        h('button', { class: 'list-item danger', onclick: () => leaveGroup(c, s) }, icon('logout', 20), h('span', { text: 'Leave group' })),
        admin ? h('button', { class: 'list-item danger', onclick: () => deleteGroup(c, s) }, icon('trash', 20), h('span', { text: 'Delete group' })) : null)
    ];
    s.body.replaceChildren(...body.filter(Boolean));
  };
  infoRefresh = () => render();
  render();
}
async function memberMenu(c, u) {
  const me = S.user.uid, admin = iAmAdmin(c), isAdm = (c.admins || []).includes(u.uid);
  actionSheet(u.name, [
    u.uid !== me && { label: 'Message', icon: 'chat', onclick: () => openDirectWith(u.uid) },
    admin && u.uid !== me && { label: isAdm ? 'Dismiss as admin' : 'Make group admin', icon: 'shield', onclick: () => updateDoc(chatRef(c.id), { admins: isAdm ? arrayRemove(u.uid) : arrayUnion(u.uid) }).then(() => sendSystem(c, S.me.name + (isAdm ? ' dismissed ' : ' made ') + u.name + (isAdm ? ' as admin' : ' an admin'))).catch(sendFail) },
    admin && u.uid !== me && { label: 'Remove from group', icon: 'trash', danger: true, onclick: async () => { if (!(await confirmDlg('Remove ' + u.name + ' from this group?', 'Remove', true))) return; try { await sendTo(c, { text: S.me.name + ' removed ' + u.name, system: true }); await updateDoc(chatRef(c.id), { members: arrayRemove(u.uid), admins: arrayRemove(u.uid) }); } catch (e) { sendFail(e); } } },
    u.uid !== me && { label: 'Report', icon: 'flag', danger: true, onclick: () => reportDialog({ type: 'user', targetId: u.uid, chatId: c.id, targetUid: u.uid, text: u.name }) }
  ]);
}
async function addMember(c) {
  const v = await promptDlg('Add member', { placeholder: '@username', ok: 'Add', maxlength: 21 }); if (!v) return;
  try {
    const u = await findUserByUsername(v);
    if (!u || u.deleted) return toast('No user found with that @username', 'err');
    if ((c.members || []).includes(u.uid)) return toast('Already a member');
    if ((u.blocked || []).includes(S.user.uid)) return toast('You cannot add this user', 'err');
    if ((c.members || []).length >= 256) return toast('Group is full', 'err');
    await updateDoc(chatRef(c.id), { members: arrayUnion(u.uid) });
    sendSystem(c, S.me.name + ' added ' + u.name); toast('Member added', 'ok');
  } catch (e) { toast(friendlyError(e), 'err'); }
}
function editGroup(c) {
  const name = h('input', { class: 'inp', value: c.name, maxlength: 60 }); const desc = h('textarea', { class: 'inp', rows: 3, maxlength: 300 }); desc.value = c.desc || '';
  let ic = c.icon || '👥', photo = c.photo || '';
  const prev = h('div', { style: { display: 'flex', justifyContent: 'center' } }); const draw = () => prev.replaceChildren(avatarEl({ name: name.value, avatar: photo ? '' : ic, photo }, 72)); draw();
  const s = openSheet('Edit group', [prev, h('div', { class: 'center' }, h('button', { class: 'link-btn', onclick: async () => { try { const f = await pickImageFile(); if (!f) return; photo = await compressImage(f, { maxDim: 200 }); draw(); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Upload photo'), photo ? h('button', { class: 'link-btn', onclick: () => { photo = ''; draw(); } }, 'Remove photo') : null),
    h('div', { class: 'avpick' }, AVATAR_EMOJIS.slice(0, 16).map((e) => h('button', { onclick: () => { ic = e; photo = ''; draw(); } }, e))), name, h('div', { style: { height: '8px' } }), desc,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: async () => { if (!name.value.trim()) return toast('Name required', 'err'); try { await updateDoc(chatRef(c.id), { name: name.value.trim(), desc: desc.value.trim(), icon: photo ? '' : ic, photo }); s.close(); toast('Group updated', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Save'))]);
}
async function newInvite(c) {
  try {
    const code = randCode(12), b = writeBatch(db);
    if (c.inviteCode) b.delete(doc(db, 'invites', c.inviteCode));
    b.set(doc(db, 'invites', code), { chatId: c.id, createdBy: S.user.uid }); b.update(chatRef(c.id), { inviteCode: code });
    await b.commit(); toast('New invite link created', 'ok');
  } catch (e) { toast(friendlyError(e), 'err'); }
}
async function revokeInvite(c) {
  if (!(await confirmDlg('Revoke the invite link? Anyone with the old link will no longer be able to join.', 'Revoke', true))) return;
  try { const b = writeBatch(db); b.delete(doc(db, 'invites', c.inviteCode)); b.update(chatRef(c.id), { inviteCode: '' }); await b.commit(); toast('Invite link revoked', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); }
}
async function leaveGroup(c, sheet) {
  if (!(await confirmDlg('Leave this group?', 'Leave', true))) return;
  const me = S.user.uid;
  try {
    const others = (c.members || []).filter((x) => x !== me);
    if (iAmAdmin(c) && (c.admins || []).length === 1 && others.length) await updateDoc(chatRef(c.id), { admins: arrayUnion(others[0]) });
    await sendTo(c, { text: S.me.name + ' left', system: true }).catch(() => {});
    await updateDoc(chatRef(c.id), { members: arrayRemove(me), admins: arrayRemove(me) });
    sheet.close(); S.chats.delete(c.id); if (T && T.chat.id === c.id) backMain(); renderChatList(); toast('You left the group');
  } catch (e) { toast(friendlyError(e), 'err'); }
}
async function deleteGroup(c, sheet) {
  if (!(await confirmDlg('Delete this group for all members? This cannot be undone.', 'Delete group', true))) return;
  try {
    for (let i = 0; i < 50; i++) {
      const s = await getDocs(query(collection(db, 'chats', c.id, 'messages'), limit(400)));
      if (s.empty) break; const b = writeBatch(db); s.docs.forEach((d) => b.delete(d.ref)); await b.commit();
    }
    if (c.inviteCode) await deleteDoc(doc(db, 'invites', c.inviteCode)).catch(() => {});
    await deleteDoc(chatRef(c.id));
    sheet.close(); S.chats.delete(c.id); if (T && T.chat.id === c.id) backMain(); renderChatList(); toast('Group deleted');
  } catch (e) { toast(friendlyError(e), 'err'); }
}

function joinPrompt() {
  promptDlg('Join group', { placeholder: 'Paste invite link or code', ok: 'Join', maxlength: 300 }).then((v) => {
    if (!v) return; let code = v.trim();
    try { const u = new URL(code); code = u.searchParams.get('join') || code; } catch {}
    joinByCode(code);
  });
}
export async function joinByCode(code) {
  code = String(code || '').trim();
  if (!/^[A-Za-z0-9]{8,32}$/.test(code)) return toast('Invalid invite code', 'err');
  try {
    const s = await getDoc(doc(db, 'invites', code));
    if (!s.exists()) return toast('This invite link is invalid or was revoked.', 'err');
    const id = s.data().chatId;
    if (S.chats.has(id)) { toast('You are already in this group'); return openChat(id); }
    if (!(await confirmDlg('Join this group chat?', 'Join'))) return;
    await updateDoc(chatRef(id), { members: arrayUnion(S.user.uid), ['joinCodes.' + S.user.uid]: code });
    const cs = await getDoc(chatRef(id)); const c = { id, ...cs.data() }; S.chats.set(id, c);
    sendSystem(c, S.me.name + ' joined using the invite link'); openChat(id);
  } catch (e) { toast(friendlyError(e), 'err'); }
}

// ====================================================================== starred / report / export
export function openStarred() {
  const arr = [...(prefs().starred || [])].sort((a, b) => b.ts - a.ts);
  const s = openSheet('Starred messages', null, { full: true });
  if (!arr.length) { s.body.append(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '⭐' }), h('p', { text: 'No starred messages yet. Tap a message and choose Star.' }))); return; }
  s.body.append(h('div', { class: 'list' }, arr.map((x) => h('button', { class: 'list-item', onclick: () => { s.close(); openChat(x.chatId, { msgId: x.msgId }); } },
    h('span', { class: 'grow' }, h('b', { text: (x.name ? x.name + ' · ' : '') + x.chat }), h('span', { class: 'sub', text: x.text }), h('span', { class: 'sub', text: new Date(x.ts).toLocaleString() })),
    h('button', { class: 'icon-btn', 'aria-label': 'Unstar', onclick: (ev) => { ev.stopPropagation(); updateDoc(meRef(), { 'prefs.starred': arr.filter((y) => y.k !== x.k) }).then(() => { s.close(); openStarred(); }); } }, icon('trash', 18))))));
}
export function reportDialog({ type, targetId, chatId = null, msgId = null, targetUid = null, text = '' }) {
  const reasons = ['Spam', 'Harassment or bullying', 'Hate speech', 'Violence or threats', 'Scam or fraud', 'Inappropriate content', 'Other'];
  let sel = reasons[0];
  const det = h('textarea', { class: 'inp', rows: 3, placeholder: 'Add details (optional)', maxlength: 500 });
  const s = openSheet('Report ' + type, [h('div', { class: 'list' }, reasons.map((r) => h('label', { class: 'list-item' }, h('input', { type: 'radio', name: 'rr', checked: r === sel, onchange: () => { sel = r; } }), h('span', { text: r })))), det,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => s.close() }, 'Cancel'), h('button', { class: 'btn danger', onclick: async () => {
      try { await addDoc(collection(db, 'reports'), { type, targetId, chatId, msgId, targetUid, text: snippet(text, 300), reason: sel, details: det.value.trim(), reporter: S.user.uid, createdAt: serverTimestamp(), resolved: false }); s.close(); toast('Report sent. Thank you.', 'ok'); }
      catch (e) { toast(friendlyError(e), 'err'); }
    } }, 'Submit report'))]);
}
async function exportChat(c) {
  if (!(await confirmDlg('Export reads the full history of this chat (counts toward your daily read quota). Continue?', 'Export'))) return;
  const s = openSheet('Export chat', h('p', { class: 'muted', text: 'Choose a format:' }));
  const run = async (fmt) => {
    s.close(); toast('Preparing export…');
    try {
      const me = S.user.uid, all = []; let cursor = null;
      while (all.length < 5000) {
        const q = query(collection(db, 'chats', c.id, 'messages'), orderBy('ts', 'asc'), ...(cursor ? [startAfter(cursor)] : []), limit(300));
        const r = await getDocs(q); r.docs.forEach((d) => all.push({ id: d.id, ...d.data() }));
        if (r.size < 300) break; cursor = r.docs[r.docs.length - 1];
      }
      const cl = (prefs().cleared || {})[c.id] || 0;
      const msgs = all.filter((m) => !(m.deletedFor || []).includes(me) && tsMs(m.ts) > cl);
      const name = chatMeta(c).name.replace(/[^\w\-]+/g, '_');
      if (fmt === 'json') await downloadFile('chat-' + name + '.json', JSON.stringify(msgs.map((m) => ({ id: m.id, sender: m.sender, senderName: m.senderName, type: m.type, text: m.deletedAll ? '[deleted]' : m.text, hasImage: !!m.image, time: new Date(tsMs(m.ts)).toISOString(), edited: !!m.edited })), null, 2), 'application/json');
      else await downloadFile('chat-' + name + '.txt', msgs.map((m) => '[' + new Date(tsMs(m.ts)).toLocaleString() + '] ' + (m.senderName || 'User') + ': ' + (m.deletedAll ? '[deleted]' : (m.image ? '[photo] ' : '') + (m.poll ? '[poll] ' + m.poll.q : m.text))).join('\n'), 'text/plain');
      toast('Export ready', 'ok');
    } catch (e) { toast(friendlyError(e), 'err'); }
  };
  s.body.append(h('div', { class: 'btn-row', style: { justifyContent: 'flex-start' } }, h('button', { class: 'btn', onclick: () => run('txt') }, '.txt'), h('button', { class: 'btn ghost', onclick: () => run('json') }, '.json')));
}
