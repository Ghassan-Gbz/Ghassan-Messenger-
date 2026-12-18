// Stealth Owner Console. Nothing here is reachable from regular UI; every write is also locked server-side in firestore.rules.
import {
  db, auth, doc, collection, collectionGroup, query, orderBy, limit, where, getDoc, getDocs, setDoc, addDoc, updateDoc,
  deleteDoc, writeBatch, serverTimestamp, getCountFromServer, Timestamp, signInWithEmailAndPassword, sendEmailVerification
} from "./fb.js";
import {
  S, DEFAULT_CFG, h, icon, avatarEl, verifiedBadge, toast, friendlyError, confirmDlg, promptDlg, tsMs, snippet, copyText,
  downloadFile, $, deepMerge, openSheet, toggleRow, emit
} from "./utils.js";

const cfgRef = doc(db, 'app_config', 'main');
const HEX = /^#[0-9a-fA-F]{3,8}$/;

// ---- validated design tokens (applied with style.setProperty only; never raw CSS / scripts) ----
export function sanitizeTheme(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('Theme must be a JSON object.');
  const out = {}, colors = ['primary', 'sent', 'received', 'surface', 'background'];
  for (const [k, v] of Object.entries(o)) {
    if (colors.includes(k)) { if (typeof v !== 'string' || !HEX.test(v)) throw new Error(k + ' must be a hex color like #128c7e'); out[k] = v; }
    else if (k === 'radius') { if (typeof v !== 'number' || v < 0 || v > 30) throw new Error('radius must be a number from 0 to 30'); out[k] = v; }
    else if (k === 'fontScale') { if (typeof v !== 'number' || v < 0.8 || v > 1.4) throw new Error('fontScale must be between 0.8 and 1.4'); out[k] = v; }
    else throw new Error('Unknown token: ' + k);
  }
  return out;
}

export async function probeOwner() {
  try { await auth.currentUser.getIdToken(true); await getDoc(doc(db, 'owner_check', 'probe')); return true; } catch { return false; }
}
export function closeGate() {
  const g = $('#gate'); g.hidden = true; g.replaceChildren();
  if (location.hash.includes('__gbz_vault__')) history.replaceState(null, '', location.pathname + location.search);
}

export async function openGate() {
  const g = $('#gate'); g.hidden = false;
  g.replaceChildren(h('p', { class: 'muted', style: { margin: 'auto' }, text: 'Loading…' }));
  const user = auth.currentUser;
  if (user) {
    try { await user.reload(); } catch {}
    if (user.emailVerified) { if (await probeOwner()) { S.isOwner = true; return panel(); } return notFound(); }
  }
  loginView(user);
}
function notFound() {
  $('#gate').replaceChildren(h('div', { class: 'auth-card center' }, h('div', { class: 'auth-logo', text: '🔍' }), h('h2', { text: 'Page not found' }), h('p', { class: 'muted', text: 'The page you are looking for does not exist.' }),
    h('button', { class: 'btn', onclick: closeGate }, 'Go back')));
}
function loginView(user) {
  const em = h('input', { class: 'inp', type: 'email', placeholder: 'Email', autocomplete: 'username', value: user && user.email || '' });
  const pw = h('input', { class: 'inp', type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const err = h('div', { class: 'err' });
  const go = async () => {
    err.textContent = '';
    try { await signInWithEmailAndPassword(auth, em.value.trim(), pw.value); openGate(); } catch (e) { err.textContent = friendlyError(e); }
  };
  pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  $('#gate').replaceChildren(h('div', { class: 'auth-card' }, h('h2', { class: 'center', text: 'Sign in' }), h('label', { class: 'field' }, h('span', { text: 'Email' }), em), h('label', { class: 'field' }, h('span', { text: 'Password' }), pw), err,
    h('button', { class: 'btn block', onclick: go }, 'Continue'),
    user && !user.emailVerified ? h('div', { style: { marginTop: '12px' } }, h('p', { class: 'muted small', text: 'This account\'s email is not verified yet.' }),
      h('button', { class: 'btn ghost block', onclick: async () => { try { await sendEmailVerification(auth.currentUser); toast('Verification email sent', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Resend verification email'),
      h('button', { class: 'link-btn', onclick: openGate }, 'I verified, refresh')) : null,
    h('button', { class: 'link-btn', onclick: closeGate }, 'Cancel')));
}

// ====================================================================== panel
const saveCfg = async (patch) => { await updateDoc(cfgRef, patch); };
async function panel() {
  const g = $('#gate');
  try { if (!(await getDoc(cfgRef)).exists()) await setDoc(cfgRef, DEFAULT_CFG); } catch (e) { return toast(friendlyError(e), 'err'); }
  const tabs = { Overview, Branding, Theme, Switches, Users, Moderation, Quota, Backup };
  const body = h('div');
  const bar = h('div', { class: 'ow-tabs' });
  const show = (name) => { [...bar.children].forEach((b) => b.classList.toggle('on', b.textContent === name)); body.replaceChildren(h('p', { class: 'muted', text: 'Loading…' })); Promise.resolve(tabs[name](body)).catch((e) => toast(friendlyError(e), 'err')); };
  Object.keys(tabs).forEach((n) => bar.append(h('button', { class: 'chip', onclick: () => show(n) }, n)));
  g.replaceChildren(h('div', { class: 'ow' }, h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, h('h2', { style: { flex: 1 }, text: 'Owner Console' }), h('button', { class: 'btn ghost small', onclick: closeGate }, 'Close')), bar, body));
  show('Overview');
}
const C = () => S.cfg;
const field = (label, input) => h('label', { class: 'field' }, h('span', { text: label }), input);
const inp = (v, o = {}) => h('input', { class: 'inp', value: v ?? '', ...o });
const ta = (v, rows = 3) => { const t = h('textarea', { class: 'inp', rows }); t.value = v ?? ''; return t; };

async function Overview(b) {
  const cnt = async (q) => { try { return (await getCountFromServer(q)).data().count; } catch { return '—'; } };
  const [u, c, r, s] = await Promise.all([cnt(collection(db, 'users')), cnt(collection(db, 'chats')), cnt(query(collection(db, 'reports'), where('resolved', '==', false))), cnt(collection(db, 'statuses'))]);
  b.replaceChildren(h('div', { class: 'grid2' }, [['Users', u], ['Chats', c], ['Open reports', r], ['Statuses', s]].map(([l, v]) => h('div', { class: 'stat' }, h('b', { text: v }), h('span', { class: 'muted', text: l })))),
    h('p', { class: 'muted small', text: 'Counters use server-side aggregation (1 read per 1000 entries).' }));
}
async function Branding(b) {
  const a = C().app, bn = C().banner, m = C().maintenance, l = C().limits;
  const f = { name: inp(a.name, { maxlength: 40 }), tagline: inp(a.tagline), welcome: ta(a.welcome), developer: inp(a.developer), about: ta(a.about), version: inp(a.version),
    bOn: toggleRow('Announcement banner enabled', bn.enabled, () => {}), bText: inp(bn.text), bColor: inp(bn.color || '#128c7e', { type: 'color' }),
    mOn: toggleRow('Maintenance mode (owner bypasses)', m.enabled, () => {}), mMsg: ta(m.message, 2), maxLen: inp(l.maxMessageLength, { type: 'number', min: 100, max: 4000 }), editWin: inp(l.editWindowMin, { type: 'number', min: 0, max: 1440 }) };
  const bOnI = f.bOn.querySelector('input'), mOnI = f.mOn.querySelector('input');
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Branding & text' }), field('App name', f.name), field('Tagline', f.tagline), field('Welcome message', f.welcome), field('Developer credit', f.developer), field('About notes', f.about), field('Version label', f.version)),
    h('div', { class: 'card' }, h('h3', { text: 'Announcement banner' }), f.bOn, field('Text', f.bText), field('Color', f.bColor)),
    h('div', { class: 'card' }, h('h3', { text: 'Maintenance' }), f.mOn, field('Message', f.mMsg)),
    h('div', { class: 'card' }, h('h3', { text: 'Limits' }), field('Max message length', f.maxLen), field('Edit window (minutes)', f.editWin)),
    h('button', { class: 'btn block', onclick: async () => {
      try {
        await saveCfg({
          app: { name: f.name.value.trim() || 'GBZ Chat', tagline: f.tagline.value.trim(), welcome: f.welcome.value.trim(), developer: f.developer.value.trim(), about: f.about.value.trim(), version: f.version.value.trim() },
          banner: { enabled: bOnI.checked, text: f.bText.value.trim(), color: f.bColor.value }, maintenance: { enabled: mOnI.checked, message: f.mMsg.value.trim() },
          limits: { maxMessageLength: Math.min(4000, Math.max(100, +f.maxLen.value || 2000)), editWindowMin: Math.min(1440, Math.max(0, +f.editWin.value || 0)) }
        });
        toast('Saved. All online users updated live.', 'ok');
      } catch (e) { toast(friendlyError(e), 'err'); }
    } }, 'Save changes'));
}
async function Theme(b) {
  const sample = { primary: '#128c7e', sent: '#d9fdd3', received: '#ffffff', surface: '#ffffff', background: '#f0f2f5', radius: 12, fontScale: 1 };
  const t = ta(JSON.stringify(Object.keys(C().theme || {}).length ? C().theme : sample, null, 2), 10); t.classList.add('code');
  const parse = () => sanitizeTheme(JSON.parse(t.value));
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Live CSS design tokens' }), h('p', { class: 'muted small', text: 'Allowed: primary, sent, received, surface, background (hex colors), radius (0-30), fontScale (0.8-1.4).' }), t,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => { try { emit('themePreview', parse()); toast('Previewing locally'); } catch (e) { toast(e.message, 'err'); } } }, 'Preview'),
      h('button', { class: 'btn danger', onclick: async () => { try { await saveCfg({ theme: {} }); t.value = JSON.stringify(sample, null, 2); toast('Theme reset to default', 'ok'); } catch (e) { toast(friendlyError(e), 'err'); } } }, 'Reset to default'),
      h('button', { class: 'btn', onclick: async () => { try { await saveCfg({ theme: parse() }); toast('Theme published live', 'ok'); } catch (e) { toast(e.message && !e.code ? e.message : friendlyError(e), 'err'); } } }, 'Apply & publish'))));
}
async function Switches(b) {
  const labels = { registrations: 'New registrations', google: 'Google Sign-In', groups: 'Group creation', status: 'Status posting', images: 'Image uploads', channels: 'Channels', publicChannels: 'Public channel creation', polls: 'Polls', disappearing: 'Disappearing messages', reactions: 'Reactions', readReceipts: 'Global read receipts' };
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Feature kill-switches (real-time)' }), ...Object.entries(labels).map(([k, l]) =>
    toggleRow(l, (k === 'google' || k === 'publicChannels') ? C().features[k] === true : C().features[k] !== false, async (v) => { try { await saveCfg({ ['features.' + k]: v }); } catch (e) { toast(friendlyError(e), 'err'); } }, k === 'google' ? 'Enable Google in Firebase Console first' : null))));
}
async function Users(b) {
  const q = inp('', { type: 'search', placeholder: 'Search name, @username or uid' }), list = h('div');
  const snap = await getDocs(query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200)));
  const users = snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  const draw = () => {
    const t = q.value.trim().toLowerCase().replace(/^@/, '');
    list.replaceChildren(...users.filter((u) => !t || (u.name || '').toLowerCase().includes(t) || (u.username || '').includes(t) || u.uid === q.value.trim()).map((u) => h('div', { class: 'urow' }, avatarEl(u, 40),
      h('div', { class: 'grow' }, h('b', { text: u.name }), u.verified ? verifiedBadge(14) : null, u.banned ? h('span', { class: 'tag', style: { marginLeft: '6px', background: '#e5393533', color: '#e53935' }, text: 'BANNED' }) : null, h('div', { class: 'muted small', text: '@' + u.username + ' · ' + u.uid })),
      h('button', { class: 'btn small ghost', onclick: async () => { await updateDoc(doc(db, 'users', u.uid), { verified: !u.verified }); u.verified = !u.verified; draw(); } }, u.verified ? 'Unverify' : 'Verify'),
      h('button', { class: 'btn small ' + (u.banned ? '' : 'danger'), onclick: async () => { if (!u.banned && !(await confirmDlg('Suspend @' + u.username + '?', 'Suspend', true))) return; await updateDoc(doc(db, 'users', u.uid), { banned: !u.banned }); u.banned = !u.banned; draw(); } }, u.banned ? 'Unban' : 'Ban'),
      h('button', { class: 'btn small ghost', onclick: async () => { await updateDoc(doc(db, 'users', u.uid), { about: '', avatar: '', photo: '' }); u.about = ''; u.avatar = ''; u.photo = ''; toast('Bio and avatar cleared', 'ok'); draw(); } }, 'Clear bio/avatar'),
      h('button', { class: 'btn small danger', onclick: async () => { if (!(await confirmDlg('Delete profile of @' + u.username + '? The username becomes free.', 'Delete', true))) return; const bt = writeBatch(db); bt.delete(doc(db, 'users', u.uid)); bt.delete(doc(db, 'usernames', u.username)); await bt.commit(); users.splice(users.indexOf(u), 1); draw(); } }, 'Delete'))));
    if (!list.childNodes.length) list.append(h('p', { class: 'muted', text: 'No users found.' }));
  };
  q.addEventListener('input', draw); draw();
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'User directory (latest 200)' }), q, list));
}
async function Moderation(b) {
  const reportsBox = h('div'), stBox = h('div'), chBox = h('div');
  const rs = await getDocs(query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(50)));
  const drawR = () => {
    reportsBox.replaceChildren(...(rs.docs.length ? rs.docs.map((d) => {
      const r = d.data();
      return h('div', { class: 'urow' }, h('div', { class: 'grow' }, h('b', { text: r.type.toUpperCase() + ' · ' + r.reason }), r.resolved ? h('span', { class: 'tag', text: 'resolved', style: { marginLeft: '6px' } }) : null,
        h('div', { class: 'small', text: snippet(r.text || '', 160) }), r.details ? h('div', { class: 'muted small', text: r.details }) : null, h('div', { class: 'muted small', text: 'by ' + r.reporter + ' · ' + new Date(tsMs(r.createdAt)).toLocaleString() })),
        r.type === 'message' && r.chatId && r.msgId ? h('button', { class: 'btn small danger', onclick: async () => { await deleteDoc(doc(db, 'chats', r.chatId, 'messages', r.msgId)).catch((e) => toast(friendlyError(e), 'err')); toast('Message deleted'); } }, 'Delete message') : null,
        r.targetUid ? h('button', { class: 'btn small ghost', onclick: async () => { if (await confirmDlg('Ban this user?', 'Ban', true)) { await updateDoc(doc(db, 'users', r.targetUid), { banned: true }); toast('User banned', 'ok'); } } }, 'Ban user') : null,
        r.type === 'channel' ? h('button', { class: 'btn small danger', onclick: async () => { await deleteDoc(doc(db, 'channels', r.targetId)); toast('Channel deleted'); } }, 'Delete channel') : null,
        h('button', { class: 'btn small', onclick: async () => { await updateDoc(d.ref, { resolved: true }); toast('Resolved', 'ok'); } }, 'Resolve'),
        h('button', { class: 'btn small ghost', onclick: async (e) => { await deleteDoc(d.ref); e.target.closest('.urow').remove(); } }, 'Delete'));
    }) : [h('p', { class: 'muted', text: 'No reports.' })]));
  };
  drawR();
  const ss = await getDocs(query(collection(db, 'statuses'), orderBy('createdAt', 'desc'), limit(30)));
  stBox.replaceChildren(...(ss.docs.length ? ss.docs.map((d) => { const s = d.data(); return h('div', { class: 'urow' }, h('div', { class: 'grow' }, h('b', { text: s.name }), h('div', { class: 'small', text: s.kind === 'image' ? '📷 ' + (s.caption || 'Photo') : snippet(s.text, 100) })), h('button', { class: 'btn small danger', onclick: async (e) => { await deleteDoc(d.ref); e.target.closest('.urow').remove(); } }, 'Delete')); }) : [h('p', { class: 'muted', text: 'No statuses.' })]));
  const cs = await getDocs(query(collection(db, 'channels'), orderBy('lastPostAt', 'desc'), limit(50)));
  chBox.replaceChildren(...(cs.docs.length ? cs.docs.map((d) => { const c = d.data(); return h('div', { class: 'urow' }, h('div', { class: 'grow' }, h('b', { text: c.name }), c.verified ? verifiedBadge(14) : null, h('div', { class: 'muted small', text: d.id })),
    h('button', { class: 'btn small ghost', onclick: () => channelPosts(d.id, c.name) }, 'Posts'), h('button', { class: 'btn small danger', onclick: async (e) => { if (await confirmDlg('Delete channel "' + c.name + '"?', 'Delete', true)) { await deleteDoc(d.ref); e.target.closest('.urow').remove(); } } }, 'Delete')); }) : [h('p', { class: 'muted', text: 'No channels.' })]));
  // broadcasts
  const msg = ta('', 3), bc = ta(C().banner.text, 2), bcol = inp(C().banner.color || '#128c7e', { type: 'color' });
  const broadcast = h('div', { class: 'card' }, h('h3', { text: 'Official broadcast' }),
    h('p', { class: 'muted small', text: S.cfg.officialChannelId ? 'Pinned official channel: ' + S.cfg.officialChannelId : 'No official channel yet.' }),
    !S.cfg.officialChannelId ? h('button', { class: 'btn small', onclick: async () => {
      const name = await promptDlg('Official channel name', { value: S.cfg.app.name + ' Official', ok: 'Create', maxlength: 60 }); if (!name) return;
      const ref = await addDoc(collection(db, 'channels'), { name: name.trim(), desc: 'Official announcements', icon: '📣', ownerUid: S.user.uid, verified: true, createdAt: serverTimestamp(), lastPostAt: serverTimestamp(), lastPost: '' });
      await saveCfg({ officialChannelId: ref.id }); toast('Official channel created', 'ok'); Moderation(b);
    } }, 'Create verified official channel') : [field('Message', msg), h('button', { class: 'btn small', onclick: async () => {
      const t = msg.value.trim(); if (!t) return; const id = S.cfg.officialChannelId;
      await addDoc(collection(db, 'channels', id, 'posts'), { author: S.user.uid, text: t, ts: serverTimestamp(), reactions: {} });
      await updateDoc(doc(db, 'channels', id), { lastPost: snippet(t, 80), lastPostAt: serverTimestamp() }); msg.value = ''; toast('Broadcast posted', 'ok');
    } }, 'Post to official channel')],
    h('div', { class: 'section-h', style: { padding: '14px 0 4px' }, text: 'Global announcement banner' }), bc, bcol,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small ghost', onclick: async () => { await saveCfg({ banner: { enabled: false, text: bc.value.trim(), color: bcol.value } }); toast('Banner hidden'); } }, 'Hide'),
      h('button', { class: 'btn small', onclick: async () => { await saveCfg({ banner: { enabled: true, text: bc.value.trim(), color: bcol.value } }); toast('Banner live', 'ok'); } }, 'Publish banner')));
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Reports' }), reportsBox), broadcast, h('div', { class: 'card' }, h('h3', { text: 'Latest statuses' }), stBox), h('div', { class: 'card' }, h('h3', { text: 'Channels' }), chBox));
}
async function channelPosts(id, name) {
  const s = openSheet('Posts · ' + name, h('p', { class: 'muted', text: 'Loading…' }));
  const ps = await getDocs(query(collection(db, 'channels', id, 'posts'), orderBy('ts', 'desc'), limit(20)));
  s.body.replaceChildren(...(ps.docs.length ? ps.docs.map((d) => h('div', { class: 'urow' }, h('div', { class: 'grow small', text: snippet(d.data().text || '📷 Photo', 140) }), h('button', { class: 'btn small danger', onclick: async (e) => { await deleteDoc(d.ref); e.target.closest('.urow').remove(); } }, 'Delete'))) : [h('p', { class: 'muted', text: 'No posts.' })]));
}
async function purge(label, makeQuery) {
  let total = 0;
  for (let i = 0; i < 25; i++) {
    const s = await getDocs(makeQuery()); if (s.empty) break;
    const bt = writeBatch(db); s.docs.forEach((d) => bt.delete(d.ref)); await bt.commit(); total += s.size; if (s.size < 400) break;
  }
  toast(label + ': ' + total + ' removed', 'ok');
}
async function Quota(b) {
  const run = (label, fn) => async (e) => { e.currentTarget.disabled = true; try { await fn(); } catch (er) { toast(friendlyError(er), 'err'); } e.currentTarget.disabled = false; };
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'Quota & cleanup' }), h('p', { class: 'muted small', text: 'Cleanup uses reads + deletes from the free daily quota. Run when needed.' }),
    h('div', { class: 'grid2' },
      h('button', { class: 'btn', onclick: run('s', () => purge('Expired statuses', () => query(collection(db, 'statuses'), where('createdAt', '<', Timestamp.fromMillis(Date.now() - 86400000)), limit(400)))) }, 'Purge expired statuses (>24h)'),
      h('button', { class: 'btn', onclick: run('m', () => purge('Expired disappearing messages', () => query(collectionGroup(db, 'messages'), where('expiresAt', '<', Date.now()), limit(400)))) }, 'Purge expired disappearing messages'),
      h('button', { class: 'btn ghost', onclick: run('t', async () => {
        const s = await getDocs(query(collection(db, 'chats'), orderBy('lastMessageAt', 'desc'), limit(200))); let n = 0; const bt = writeBatch(db);
        s.docs.forEach((d) => { const ty = d.data().typing || {}; if (Object.values(ty).some((x) => x)) { bt.update(d.ref, { typing: {} }); n++; } }); if (n) await bt.commit(); toast('Typing locks reset: ' + n, 'ok');
      }) }, 'Reset typing locks'))));
}
async function Backup(b) {
  const snap = await getDoc(cfgRef), cur = snap.exists() ? snap.data() : DEFAULT_CFG;
  const t = ta(JSON.stringify(cur, null, 2), 14); t.classList.add('code');
  b.replaceChildren(h('div', { class: 'card' }, h('h3', { text: 'app_config JSON' }), t,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn ghost', onclick: () => downloadFile('app_config.json', JSON.stringify(cur, null, 2), 'application/json') }, 'Export'),
      h('button', { class: 'btn ghost', onclick: () => copyText(JSON.stringify(DEFAULT_CFG, null, 2), 'Static defaults copied') }, 'Copy static defaults JSON'),
      h('button', { class: 'btn', onclick: async () => {
        try {
          const o = JSON.parse(t.value); if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('Config must be a JSON object.');
          const clean = {}; for (const k of Object.keys(DEFAULT_CFG)) if (k in o) clean[k] = o[k];
          clean.theme = sanitizeTheme(clean.theme || {});
          if (!(await confirmDlg('Replace the live configuration with this JSON?', 'Import'))) return;
          await setDoc(cfgRef, deepMerge(DEFAULT_CFG, clean)); toast('Configuration imported', 'ok');
        } catch (e) { toast(e instanceof SyntaxError ? 'Invalid JSON' : (e.message && !e.code ? e.message : friendlyError(e)), 'err'); }
      } }, 'Import & publish'))));
}
