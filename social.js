// Status (24h stories) and Official Channels (one-way broadcasts).
import {
  db, doc, collection, query, where, orderBy, limit, getDocs, addDoc, updateDoc, deleteDoc, serverTimestamp,
  deleteField, arrayUnion, arrayRemove, Timestamp
} from "./fb.js";
import {
  S, h, icon, avatarEl, verifiedBadge, feat, toast, friendlyError, openSheet, actionSheet, confirmDlg, showMain, backMain,
  tsMs, fmtTime, fmtListTime, snippet, renderRich, compressImage, pickImageFile, getUser, userSync, $, AVATAR_EMOJIS, on
} from "./utils.js";
import { pickEmoji } from "./emoji.js";
import { ensureDirect, sendTo, reportDialog } from "./chat.js";

const DAY = 86400000;
const BGS = ['linear-gradient(135deg,#25d366,#128c7e)', 'linear-gradient(135deg,#6c5ce7,#a29bfe)', 'linear-gradient(135deg,#e17055,#fdcb6e)', 'linear-gradient(135deg,#0984e3,#74b9ff)', 'linear-gradient(135deg,#e84393,#fd79a8)', 'linear-gradient(135deg,#2d3436,#636e72)', 'linear-gradient(135deg,#00b894,#55efc4)', 'linear-gradient(135deg,#d63031,#ff7675)'];
let stCache = { items: [], t: 0 };
let chCache = { list: [], t: 0 };
let stRoot = null, chRoot = null;

export function stopSocial() {
  stCache = { items: [], t: 0 }; chCache = { list: [], t: 0 }; stRoot = chRoot = null;
  const v = $('#viewer'); if (v) { v.hidden = true; v.replaceChildren(); }
}
const meRef = () => doc(db, 'users', S.user.uid);

// ====================================================================== STATUS
async function loadStatuses(force) {
  if (!force && Date.now() - stCache.t < 60000) return stCache.items;
  const q = query(collection(db, 'statuses'), where('audience', 'array-contains', S.user.uid), where('createdAt', '>', Timestamp.fromMillis(Date.now() - DAY)), orderBy('createdAt', 'desc'), limit(100));
  const s = await getDocs(q);
  stCache = { items: s.docs.map((d) => ({ id: d.id, ...d.data() })).filter((x) => tsMs(x.createdAt) + DAY > Date.now()), t: Date.now() };
  return stCache.items;
}

export async function mountStatus(root) {
  stRoot = root;
  root.replaceChildren(h('div', { class: 'topbar' }, h('h1', { text: 'Status' }),
    h('button', { class: 'icon-btn', 'aria-label': 'Refresh', onclick: () => drawStatus(true) }, icon('refresh'))), h('div', { class: 'scroll', id: 'st-list' }));
  drawStatus(false);
}
async function drawStatus(force) {
  const list = $('#st-list'); if (!list || stRoot === null) return;
  if (!feat('status')) { list.replaceChildren(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '🚫' }), h('p', { text: 'Status updates are turned off right now.' }))); return; }
  let items = [];
  try { items = await loadStatuses(force); } catch (e) { toast(e.code === 'failed-precondition' ? 'Status index is still building. Please wait a moment.' : friendlyError(e), 'err'); }
  const me = S.user.uid, mine = items.filter((x) => x.uid === me).sort((a, b) => tsMs(a.createdAt) - tsMs(b.createdAt));
  const others = new Map(); items.filter((x) => x.uid !== me && !(S.me.blocked || []).includes(x.uid)).forEach((x) => { if (!others.has(x.uid)) others.set(x.uid, []); others.get(x.uid).push(x); });
  const frag = document.createDocumentFragment();
  const ring = (av, cls) => h('span', { class: 'ring ' + cls }, av);
  frag.append(h('div', { style: { display: 'flex', alignItems: 'center' } },
    h('button', { class: 'stbtn', onclick: () => (mine.length ? openViewer(mine, true) : statusComposer()) },
      h('span', { style: { position: 'relative' } }, ring(avatarEl(S.me, 48), mine.length ? '' : 'none'), mine.length ? null : h('span', { class: 'addbadge' }, icon('plus', 14))),
      h('div', {}, h('b', { text: 'My status' }), h('div', { class: 'muted small', text: mine.length ? mine.length + ' update' + (mine.length > 1 ? 's' : '') + ' · ' + fmtListTime(tsMs(mine[mine.length - 1].createdAt)) : 'Tap to add a status update' }))),
    h('button', { class: 'icon-btn acc', 'aria-label': 'Add status', style: { marginRight: '8px' }, onclick: statusComposer }, icon('plus'))));
  frag.append(h('div', { class: 'section-h', text: 'Recent updates' }));
  if (!others.size) frag.append(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '🌅' }), h('p', { text: 'No recent updates from your contacts.' }), h('p', { class: 'small', text: 'Statuses disappear after 24 hours. You will see updates from people you have chatted with.' })));
  const users = await Promise.all([...others.keys()].map((u) => getUser(u)));
  users.sort((a, b) => tsMs(others.get(b.uid).slice(-1)[0].createdAt) - tsMs(others.get(a.uid).slice(-1)[0].createdAt));
  users.forEach((u) => {
    const arr = others.get(u.uid).sort((a, b) => tsMs(a.createdAt) - tsMs(b.createdAt)), seen = arr.every((x) => (x.viewers || {})[me]);
    frag.append(h('button', { class: 'stbtn', onclick: () => openViewer(arr, false, arr.findIndex((x) => !(x.viewers || {})[me])) }, ring(avatarEl(u, 48), seen ? 'seen' : ''),
      h('div', {}, h('b', { text: u.name }), u.verified ? verifiedBadge(14) : null, h('div', { class: 'muted small', text: fmtListTime(tsMs(arr[arr.length - 1].createdAt)) }))));
  });
  list.replaceChildren(frag);
}

function statusComposer() {
  if (!feat('status')) return toast('Status posting is currently disabled.', 'err');
  let mode = 'text', bg = 0, font = 0, photo = '';
  const ta = h('textarea', { placeholder: 'Type a status', maxlength: 300, rows: 4 });
  const box = h('div', { class: 'st-compose fam-0', style: { background: BGS[0] } }, ta);
  const cap = h('input', { class: 'inp', placeholder: 'Add a caption…', maxlength: 250 });
  const photoBox = h('div', { class: 'center' });
  const tools = h('div');
  const applyStyle = () => { box.style.background = BGS[bg]; box.className = 'st-compose fam-' + font; };
  const draw = () => {
    box.hidden = mode !== 'text'; photoBox.hidden = mode !== 'image'; cap.hidden = mode !== 'image';
    tools.replaceChildren(mode === 'text' ? h('div', {}, h('div', { class: 'swatches' }, BGS.map((g, i) => h('button', { class: 'sw' + (i === bg ? ' on' : ''), style: { background: g }, 'aria-label': 'Background ' + (i + 1), onclick: () => { bg = i; applyStyle(); draw(); } }))),
      h('div', { class: 'seg' }, ['Sans', 'Serif', 'Mono', 'Fun'].map((f, i) => h('button', { class: i === font ? 'on' : '', onclick: () => { font = i; applyStyle(); draw(); } }, f)))) : null);
  };
  const pickPhoto = async () => {
    if (!feat('images')) return toast('Image uploads are currently disabled.', 'err');
    try { const f = await pickImageFile(); if (!f) return; photo = await compressImage(f, { maxDim: 720, limit: 35000 }); photoBox.replaceChildren(h('img', { src: photo, alt: 'Preview', style: { maxWidth: '100%', maxHeight: '42dvh', borderRadius: '12px' } })); }
    catch (e) { toast(friendlyError(e), 'err'); }
  };
  const s = openSheet('New status', [
    h('div', { class: 'seg' }, h('button', { class: 'on', onclick: (e) => { mode = 'text'; sw(e); } }, 'Text'), h('button', { onclick: (e) => { mode = 'image'; sw(e); if (!photo) pickPhoto(); } }, 'Photo')),
    box, photoBox, cap, tools,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', id: 'st-post', onclick: async (e) => {
      const text = ta.value.trim();
      if (mode === 'text' && !text) return toast('Write something first', 'err');
      if (mode === 'image' && !photo) return toast('Choose a photo first', 'err');
      e.currentTarget.disabled = true;
      try {
        const me = S.user.uid, aud = new Set([me]);
        S.chats.forEach((c) => { if (c.type === 'direct' && c.members.length === 2 && c.lastMessage) { const o = c.members.find((x) => x !== me); if (!(S.me.blocked || []).includes(o) && !(c.blockedBy || []).length) aud.add(o); } });
        const data = { uid: me, name: S.me.name, kind: mode, text: mode === 'text' ? text : '', caption: mode === 'image' ? cap.value.trim() : '', bg, font, audience: [...aud], viewers: {}, createdAt: serverTimestamp(), expiresAt: Date.now() + DAY };
        if (mode === 'image') data.image = photo;
        await addDoc(collection(db, 'statuses'), data);
        s.close(); toast('Status posted', 'ok'); drawStatus(true);
      } catch (er) { toast(friendlyError(er), 'err'); e.currentTarget.disabled = false; }
    } }, 'Post status'))]);
  const sw = (e) => { [...e.currentTarget.parentNode.children].forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); draw(); };
  draw();
}

function openViewer(items, mine, start = 0) {
  const v = $('#viewer'), me = S.user.uid; if (start < 0) start = 0;
  let i = start, timer = null, token = 0;
  v.hidden = false;
  const close = () => { clearTimeout(timer); token++; v.hidden = true; v.replaceChildren(); document.removeEventListener('keydown', key); drawStatus(false); };
  const key = (e) => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft') prev(); };
  document.addEventListener('keydown', key);
  const next = () => { if (i < items.length - 1) { i++; show(); } else close(); };
  const prev = () => { if (i > 0) { i--; show(); } };
  const startTimer = () => {
    clearTimeout(timer);
    const b = v.querySelector('.vbars i:nth-child(' + (i + 1) + ') b');
    if (b) { b.style.transition = 'none'; b.style.width = '0'; void b.offsetWidth; b.style.transition = 'width 5s linear'; b.style.width = '100%'; }
    timer = setTimeout(next, 5000);
  };
  async function show() {
    clearTimeout(timer); const my = ++token, it = items[i];
    const u = mine ? S.me : await getUser(it.uid);
    if (my !== token) return;
    if (!mine && !(it.viewers || {})[me]) { it.viewers = { ...(it.viewers || {}), [me]: Date.now() }; updateDoc(doc(db, 'statuses', it.id), { ['viewers.' + me]: Date.now() }).catch(() => {}); }
    const body = it.kind === 'image' && it.image
      ? h('div', { class: 'vbody' }, h('img', { src: it.image, alt: 'Status' }), it.caption ? h('div', { class: 'vcap', text: it.caption }) : null)
      : h('div', { class: 'vbody' }, h('div', { class: 'vtext fam-' + (it.font || 0), style: { background: BGS[it.bg] || BGS[0] }, text: it.text }));
    let foot;
    if (mine) {
      const n = Object.keys(it.viewers || {}).length;
      foot = h('div', { class: 'vfoot' }, h('button', { class: 'btn ghost', style: { color: '#fff', borderColor: 'rgba(255,255,255,.3)' }, onclick: () => viewersList(it) }, icon('eye', 18), n + ' view' + (n === 1 ? '' : 's')), h('span', { style: { flex: 1 } }),
        h('button', { class: 'icon-btn', style: { color: '#fff' }, 'aria-label': 'Delete status', onclick: async () => { clearTimeout(timer); if (await confirmDlg('Delete this status?', 'Delete', true)) { try { await deleteDoc(doc(db, 'statuses', it.id)); stCache.items = stCache.items.filter((x) => x.id !== it.id); items.splice(i, 1); toast('Status deleted'); if (!items.length) return close(); if (i >= items.length) i = items.length - 1; show(); } catch (e) { toast(friendlyError(e), 'err'); startTimer(); } } else startTimer(); } }, icon('trash')));
    } else {
      const inp = h('input', { class: 'inp', placeholder: 'Reply…', maxlength: 500 });
      inp.addEventListener('focus', () => clearTimeout(timer)); inp.addEventListener('blur', () => { if (my === token) startTimer(); });
      const send = async () => {
        const text = inp.value.trim(); if (!text) return; inp.value = '';
        try { const c = await ensureDirect(it.uid); await sendTo(c, { text, reply: { id: it.id, sender: it.uid, name: u.name, text: 'Status: ' + snippet(it.kind === 'image' ? '📷 ' + (it.caption || 'Photo') : it.text, 80), status: true } }); toast('Reply sent', 'ok'); }
        catch (e) { toast(friendlyError(e), 'err'); }
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
      foot = h('div', { class: 'vfoot' }, inp, h('button', { class: 'icon-btn', style: { color: '#fff' }, 'aria-label': 'Send reply', onclick: send }, icon('send')));
    }
    v.replaceChildren(h('div', { class: 'vwrap' },
      h('div', { class: 'vbars' }, items.map((_, k) => h('i', {}, h('b', { style: { width: k < i ? '100%' : '0' } })))),
      h('div', { class: 'vhead' }, h('button', { class: 'icon-btn', style: { color: '#fff' }, 'aria-label': 'Close', onclick: close }, icon('x')), avatarEl(u, 38), h('div', { style: { flex: 1 } }, h('b', { text: mine ? 'My status' : u.name }), h('div', { class: 'small', style: { opacity: '.8' }, text: fmtTime(tsMs(it.createdAt)) }))),
      body, h('div', { class: 'vtap l', onclick: prev }), h('div', { class: 'vtap r', onclick: next }), foot));
    startTimer();
  }
  show();
}
async function viewersList(it) {
  const entries = Object.entries(it.viewers || {}).sort((a, b) => b[1] - a[1]);
  const s = openSheet('Viewed by ' + entries.length, entries.length ? null : h('p', { class: 'muted center', text: 'No views yet.' }));
  const users = await Promise.all(entries.map(([u]) => getUser(u)));
  s.body.append(...users.map((u, k) => h('div', { class: 'member' }, avatarEl(u, 40), h('div', { class: 'grow' }, h('b', { text: u.name }), h('div', { class: 'muted small', text: new Date(entries[k][1]).toLocaleString() })))));
}

// ====================================================================== CHANNELS
async function loadChannels(force) {
  if (!force && Date.now() - chCache.t < 60000) return chCache.list;
  const s = await getDocs(query(collection(db, 'channels'), orderBy('lastPostAt', 'desc'), limit(50)));
  chCache = { list: s.docs.map((d) => ({ id: d.id, ...d.data() })), t: Date.now() };
  return chCache.list;
}
export function mountChannels(root) {
  chRoot = root;
  root.replaceChildren(h('div', { class: 'topbar' }, h('h1', { text: 'Channels' }),
    feat('channels') && feat('publicChannels') ? h('button', { class: 'icon-btn acc', 'aria-label': 'Create channel', onclick: createChannel }, icon('plus')) : null,
    h('button', { class: 'icon-btn', 'aria-label': 'Refresh', onclick: () => drawChannels(true) }, icon('refresh'))), h('div', { class: 'scroll', id: 'ch-list' }));
  drawChannels(false);
}
on('me', () => { if (chRoot && chRoot.isConnected && S.tab === 'channels') drawChannels(false); });
async function drawChannels() {
  const force = arguments[0], list = $('#ch-list'); if (!list) return;
  if (!feat('channels')) { list.replaceChildren(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '🚫' }), h('p', { text: 'Channels are turned off right now.' }))); return; }
  let all = [];
  try { all = await loadChannels(force); } catch (e) { toast(friendlyError(e), 'err'); }
  const fol = (S.me.prefs || {}).following || [];
  const row = (c) => h('div', { class: 'stbtn' }, h('button', { style: { display: 'flex', gap: '12px', alignItems: 'center', flex: 1, minWidth: 0, textAlign: 'left' }, onclick: () => openChannel(c) },
    avatarEl({ name: c.name, avatar: c.icon }, 48), h('div', { style: { minWidth: 0 } }, h('div', { style: { display: 'flex', alignItems: 'center' } }, h('b', { text: c.name }), c.verified ? verifiedBadge(15) : null),
      h('div', { class: 'muted small', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, text: c.lastPost || c.desc || 'No posts yet' }))),
    h('button', { class: 'btn small' + (fol.includes(c.id) ? ' ghost' : ''), onclick: () => toggleFollow(c) }, fol.includes(c.id) ? 'Following' : 'Follow'));
  const frag = document.createDocumentFragment();
  const mine = all.filter((c) => fol.includes(c.id)), rest = all.filter((c) => !fol.includes(c.id));
  if (mine.length) { frag.append(h('div', { class: 'section-h', text: 'Following' })); mine.forEach((c) => frag.append(row(c))); }
  frag.append(h('div', { class: 'section-h', text: 'Find channels' }));
  if (!rest.length) frag.append(h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '📢' }), h('p', { text: all.length ? 'You follow every channel.' : 'No channels yet.' })));
  rest.forEach((c) => frag.append(row(c)));
  list.replaceChildren(frag);
}
async function toggleFollow(c) {
  const fol = ((S.me.prefs || {}).following || []).includes(c.id);
  try { await updateDoc(meRef(), { 'prefs.following': fol ? arrayRemove(c.id) : arrayUnion(c.id) }); } catch (e) { toast(friendlyError(e), 'err'); }
}
function createChannel() {
  if (!feat('publicChannels')) return toast('Channel creation is not available.', 'err');
  const name = h('input', { class: 'inp', placeholder: 'Channel name', maxlength: 60 }), desc = h('textarea', { class: 'inp', rows: 3, placeholder: 'What is this channel about?', maxlength: 300 });
  let ic = '📢';
  const s = openSheet('New channel', [h('div', { class: 'avpick' }, AVATAR_EMOJIS.slice(0, 16).map((e) => h('button', { onclick: () => { ic = e; } }, e))), name, h('div', { style: { height: '8px' } }), desc,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: async () => {
      if (!name.value.trim()) return toast('Name required', 'err');
      try { await addDoc(collection(db, 'channels'), { name: name.value.trim(), desc: desc.value.trim(), icon: ic, ownerUid: S.user.uid, verified: false, createdAt: serverTimestamp(), lastPostAt: serverTimestamp(), lastPost: '' }); s.close(); toast('Channel created', 'ok'); drawChannels(true); }
      catch (e) { toast(friendlyError(e), 'err'); }
    } }, 'Create'))]);
}

async function openChannel(ch) {
  const me = S.user.uid, canPost = ch.ownerUid === me || S.isOwner;
  const posts = h('div', { class: 'msgs', style: { padding: '6px 0' } });
  const followBtn = h('button', { class: 'btn small' });
  const drawFollow = () => { const f = ((S.me.prefs || {}).following || []).includes(ch.id); followBtn.textContent = f ? 'Following' : 'Follow'; followBtn.className = 'btn small' + (f ? ' ghost' : ''); };
  drawFollow(); followBtn.onclick = async () => { await toggleFollow(ch); setTimeout(drawFollow, 400); };
  const ta = h('textarea', { class: 'compose-ta', rows: 1, placeholder: 'Broadcast an update', maxlength: 2000 }); let img = '';
  const composer = canPost ? h('div', { class: 'composer-wrap' }, h('div', { class: 'composer' }, h('div', { class: 'cbox' }, ta,
    h('button', { class: 'icon-btn', 'aria-label': 'Attach photo', onclick: async () => { if (!feat('images')) return toast('Image uploads are disabled.', 'err'); try { const f = await pickImageFile(); if (!f) return; img = await compressImage(f, { maxDim: 640 }); toast('Photo attached', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } } }, icon('image'))),
    h('button', { class: 'sendbtn', 'aria-label': 'Post', onclick: async () => {
      const text = ta.value.trim(); if (!text && !img) return;
      try {
        const data = { author: me, text, ts: serverTimestamp(), reactions: {} }; if (img) data.image = img;
        await addDoc(collection(db, 'channels', ch.id, 'posts'), data);
        await updateDoc(doc(db, 'channels', ch.id), { lastPost: snippet(text || '📷 Photo', 80), lastPostAt: serverTimestamp() });
        ta.value = ''; img = ''; load();
      } catch (e) { toast(friendlyError(e), 'err'); }
    } }, icon('send', 22)))) : h('div', { class: 'notice', text: 'Only the channel owner can post here. You can react to updates.' });
  const root = h('div', { class: 'thread' }, h('div', { class: 'thead' }, h('button', { class: 'icon-btn back-btn', onclick: backMain, 'aria-label': 'Back' }, icon('back')),
    h('div', { class: 'hinfo' }, avatarEl({ name: ch.name, avatar: ch.icon }, 40), h('div', { style: { minWidth: 0 } }, h('div', { class: 'hname' }, ch.name, ch.verified ? verifiedBadge(15) : null), h('div', { class: 'hsub', text: ch.desc || 'Channel' }))),
    followBtn, h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: () => actionSheet(ch.name, [{ label: 'Report channel', icon: 'flag', danger: true, onclick: () => reportDialog({ type: 'channel', targetId: ch.id, text: ch.name }) }]) }, icon('more'))), posts, composer);
  showMain(root, null);
  async function load() {
    try {
      const s = await getDocs(query(collection(db, 'channels', ch.id, 'posts'), orderBy('ts', 'desc'), limit(30)));
      const arr = s.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse();
      posts.replaceChildren(...(arr.length ? arr.map((p) => postCard(ch, p)) : [h('div', { class: 'empty-state' }, h('div', { class: 'big', text: '📣' }), h('p', { text: 'No updates yet.' }))]));
      posts.scrollTop = posts.scrollHeight;
    } catch (e) { toast(friendlyError(e), 'err'); }
  }
  load();
}
function postCard(ch, p) {
  const me = S.user.uid, card = h('div', { class: 'post' });
  const draw = () => {
    const rc = {}; Object.entries(p.reactions || {}).forEach(([u, e]) => { (rc[e] ||= []).push(u); });
    card.replaceChildren(
      p.image ? h('img', { class: 'mimg', src: p.image, alt: 'Photo' }) : null, p.text ? h('div', { class: 'pt' }, renderRich(p.text)) : null,
      feat('reactions') ? h('div', { class: 'reacts' }, Object.entries(rc).map(([e, us]) => h('button', { class: 'rpill' + (us.includes(me) ? ' mine' : ''), onclick: () => react(e) }, e, h('small', { text: us.length }))),
        h('button', { class: 'rpill', 'aria-label': 'Add reaction', onclick: () => pickEmoji(react) }, '➕')) : null,
      h('div', { class: 'pm' }, new Date(tsMs(p.ts)).toLocaleString()),
      S.isOwner ? h('button', { class: 'link-btn', onclick: async () => { if (await confirmDlg('Delete this post?', 'Delete', true)) { await deleteDoc(doc(db, 'channels', ch.id, 'posts', p.id)).catch(() => {}); card.remove(); } } }, 'Delete post') : null);
  };
  const react = async (em) => {
    const cur = (p.reactions || {})[me];
    try { await updateDoc(doc(db, 'channels', ch.id, 'posts', p.id), { ['reactions.' + me]: cur === em ? deleteField() : em }); p.reactions = { ...(p.reactions || {}) }; if (cur === em) delete p.reactions[me]; else p.reactions[me] = em; draw(); }
    catch (e) { toast(friendlyError(e), 'err'); }
  };
  draw(); return card;
}
