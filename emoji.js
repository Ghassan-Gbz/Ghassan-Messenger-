// Local Unicode emoji picker (zero external requests).
import { h, openSheet, icon } from "./utils.js";

const CATS = [
  ['😀', 'Smileys', '😀 😃 😄 😁 😆 😅 😂 🤣 🥲 ☺️ 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 ☹️ 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👹 👺 🤡 💩 👻 💀 ☠️ 👽 🤖 🎃'],
  ['👍', 'People', '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🦵 🦶 👂 👃 🧠 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👨 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🙇 🤦 🤷 💃 🕺 🚶 🏃'],
  ['❤️', 'Hearts', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💋 💯 💢 💥 💫 💦 💨 🕳️ 💬 💭 💤 ✨ ⭐ 🌟 🔥 🎉 🎊 🎈 🎁'],
  ['🐶', 'Animals', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🐛 🦋 🐌 🐞 🐜 🕷️ 🐢 🐍 🦎 🐙 🦑 🦀 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐘 🦒 🦓 🐪 🐄 🐑 🐐 🦌 🐕 🐈 🌵 🌲 🌳 🌴 🌱 🌿 ☘️ 🍀 🌸 🌹 🌻 🌼 🌷 🍁 🍂 🍃 🌍 🌙 ☀️ ⛅ ☁️ ⛈️ ❄️ 🌈'],
  ['🍔', 'Food', '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🍆 🥔 🥕 🌽 🌶️ 🥒 🥦 🍄 🥜 🍞 🥐 🥖 🥨 🧀 🍳 🥞 🧇 🥓 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🍤 🍙 🍚 🍦 🍧 🍨 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍭 🍿 ☕ 🍵 🥤 🍺 🍻 🥂 🍷 🥃 🍸 🍹'],
  ['⚽', 'Activity', '⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🎱 🏓 🏸 🥅 🏒 🏏 ⛳ 🏹 🎣 🥊 🥋 🎽 🛹 ⛸️ 🎿 🏂 🏋️ 🤸 🤺 🏇 🧘 🏄 🏊 🚴 🏆 🥇 🥈 🥉 🏅 🎖️ 🎪 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 🧩 🎯 🎳 🎮 🎰'],
  ['🚗', 'Travel', '🚗 🚕 🚙 🚌 🏎️ 🚓 🚑 🚒 🚚 🚜 🏍️ 🚲 🛵 ✈️ 🛫 🛬 🚀 🛸 🚁 ⛵ 🚤 🚢 ⚓ 🚂 🚆 🚇 🗼 🗽 🗿 🏰 🏯 🏟️ 🎡 🎢 🏖️ 🏝️ 🏜️ 🌋 🗻 🏕️ 🏠 🏡 🏢 🏥 🏦 🏨 🏫 ⛪ 🕌 🕍 ⛩️ 🌅 🌄 🌃 🌉'],
  ['💡', 'Objects', '⌚ 📱 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💽 💾 📷 📹 🎥 📞 ☎️ 📺 📻 🎙️ ⏰ ⏳ 📡 🔋 🔌 💡 🔦 🕯️ 💸 💵 💰 💳 💎 🔧 🔨 ⚙️ 🔫 💣 🔪 🛡️ 🔮 💊 💉 🔬 🔭 🧹 🧺 🔑 🚪 🛏️ 🛁 🚿 🎀 📦 📫 ✏️ 📝 📁 📅 📌 📎 📏 ✂️ 🔒 🔓 📖 📚'],
  ['✅', 'Symbols', '✅ ❌ ❎ ⭕ ❗ ❓ ❕ ❔ ‼️ ⁉️ ⚠️ 🚫 ⛔ 🔞 ♻️ ➕ ➖ ➗ ✖️ ♾️ 💲 ©️ ®️ ™️ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 ▶️ ⏸️ ⏹️ ⏺️ ⏭️ ⏮️ 🔀 🔁 🔂 ⬆️ ⬇️ ⬅️ ➡️ ↗️ ↘️ ↙️ ↖️ 🔔 🔕 🆗 🆕 🆒 🆓 🔝 🔜']
];
const KEYWORDS = {
  love: '❤️ 😍 🥰 😘 💕 💖 💘 💝', heart: '❤️ 🧡 💛 💚 💙 💜 🖤 💔 💕', happy: '😀 😃 😄 😁 😊 🥳', sad: '😢 😭 😞 😔 🥺', laugh: '😂 🤣 😆', cry: '😢 😭 🥲',
  angry: '😠 😡 🤬', cool: '😎 🆒', fire: '🔥', party: '🎉 🥳 🎊 🎈', thumbs: '👍 👎', like: '👍 ❤️', clap: '👏', pray: '🙏', ok: '👌 🆗', yes: '✅ 👍', no: '❌ 👎 🚫',
  cat: '🐱 😺 🐈', dog: '🐶 🐕', food: '🍕 🍔 🍟 🍣', pizza: '🍕', coffee: '☕', tea: '🍵', car: '🚗 🚕', plane: '✈️', star: '⭐ 🌟 ✨', sun: '☀️ 🌞', moon: '🌙', rain: '🌧️ ☔',
  money: '💰 💵 💸', phone: '📱', game: '🎮', music: '🎵 🎧 🎸', book: '📚 📖', birthday: '🎂 🎉 🎁', gift: '🎁', eyes: '👀', think: '🤔', sleep: '😴 💤', sick: '🤒 🤢 🤧', wow: '😮 😲 🤩', smile: '🙂 😊 😄', kiss: '😘 💋', hello: '👋', wave: '👋', strong: '💪', time: '⏰ ⌛', home: '🏠', flower: '🌸 🌹 🌻', ball: '⚽ 🏀'
};

export function emojiGrid(onPick) {
  const grid = h('div', { class: 'emoji-grid' });
  const tabs = h('div', { class: 'emoji-tabs' });
  const q = h('input', { class: 'inp', type: 'search', placeholder: 'Search emoji (e.g. love, fire)' });
  const recent = () => { try { return JSON.parse(localStorage.getItem('gbz_recent_emoji') || '[]'); } catch { return []; } };
  const fill = (list) => {
    grid.replaceChildren(...list.map((e) => h('button', {
      class: 'emo', type: 'button', onclick: () => {
        const r = [e, ...recent().filter((x) => x !== e)].slice(0, 24);
        try { localStorage.setItem('gbz_recent_emoji', JSON.stringify(r)); } catch {}
        onPick(e);
      }
    }, e)));
    if (!list.length) grid.append(h('div', { class: 'muted pad', text: 'No emoji found' }));
  };
  const select = (i) => { [...tabs.children].forEach((t, j) => t.classList.toggle('on', i === j)); fill(i === 0 && recent().length ? recent() : CATS[i === 0 ? 0 : i - 0][2].split(' ')); };
  CATS.forEach((c, i) => tabs.append(h('button', { class: 'emo-tab' + (i === 0 ? ' on' : ''), type: 'button', title: c[1], onclick: () => { q.value = ''; [...tabs.children].forEach((t, j) => t.classList.toggle('on', i === j)); fill(c[2].split(' ')); } }, c[0])));
  q.addEventListener('input', () => {
    const t = q.value.trim().toLowerCase();
    if (!t) { fill(CATS[0][2].split(' ')); return; }
    const hits = new Set();
    for (const [k, v] of Object.entries(KEYWORDS)) if (k.includes(t)) v.split(' ').forEach((e) => hits.add(e));
    CATS.forEach((c) => { if (c[1].toLowerCase().includes(t)) c[2].split(' ').forEach((e) => hits.add(e)); });
    fill([...hits]);
  });
  fill(recent().length ? recent() : CATS[0][2].split(' '));
  return h('div', { class: 'emoji-picker' }, q, tabs, grid);
}

export function pickEmoji(onPick, keepOpen = false) {
  const s = openSheet('Emoji', null);
  s.body.append(emojiGrid((e) => { onPick(e); if (!keepOpen) s.close(); }));
  return s;
}
