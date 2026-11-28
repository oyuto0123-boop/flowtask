// スマホのウィジェット感覚: 空のダッシュボードに「選ぶ → サイズを決める → 置く」
import { state, saveLayout, visibleTasks } from './store.js';
import { WIDGETS, widgetTitle, esc } from './widgets.js';
import { openPop, closePop, drawPop } from './dbview.js';
import { uid } from './db.js';

// サイズは12分割の幅 × 段数。割合(%)で見せる
export const SIZES = {
  S: { label: '小', w: 3, h: 2 },
  M: { label: '中', w: 6, h: 2 },
  L: { label: '大', w: 6, h: 4 },
  XL: { label: '特大', w: 12, h: 4 },
  bar: { label: 'バー', w: 12, h: 1 },
};
const STD = ['S', 'M', 'L', 'XL'];

export const CATALOG = [
  { type: 'capture', icon: '✏️', name: 'クイック入力', desc: '1行入力・音声でタスクを追加', sizes: ['bar', 'M'], def: 'bar' },
  { type: 'today', icon: '☀️', name: '今日', desc: '今日やること＋期限切れ', def: 'M' },
  { type: 'week', icon: '🗓', name: '週間ボード', desc: '7日分を並べてドラッグで日程変更', def: 'XL' },
  { type: 'database', view: 'table', icon: '▦', name: 'タスクDB(表)', desc: 'Notion風の表。プロパティ追加・その場編集', def: 'XL' },
  { type: 'database', view: 'board', icon: '▥', name: 'タスクDB(ボード)', desc: 'ステータス別のカンバン', def: 'XL' },
  { type: 'database', view: 'calendar', icon: '▤', name: 'タスクDB(カレンダー)', desc: '月表示。日付クリックで登録', def: 'L' },
  { type: 'inbox', icon: '📥', name: 'インボックス', desc: '日付が決まっていないタスク', def: 'S' },
  { type: 'upcoming', icon: '⏭', name: 'これから7日', desc: '明日から1週間のタスク', def: 'S' },
  { type: 'priority', icon: '⚑', name: '重要', desc: '優先度「高」のタスクだけ', def: 'S' },
  { type: 'tag', icon: '#', name: 'タグ', desc: '選んだタグのタスクだけ', def: 'S', needsTag: true },
  { type: 'calendar', icon: '📆', name: 'Google予定', desc: 'Googleカレンダーの予定一覧', def: 'S' },
  { type: 'stats', icon: '📊', name: 'ふりかえり', desc: '未完了・期限切れ・7日間の完了数', def: 'S' },
];
const iconOf = (w) => (CATALOG.find((c) => c.type === w.type && (!c.view || c.view === w.view)) || {}).icon || '▫';
const sizesOf = (w) => CATALOG.find((c) => c.type === w.type)?.sizes || STD;
export const sizeLabel = (w) => {
  const k = Object.keys(SIZES).find((s) => SIZES[s].w === w.w && SIZES[s].h === w.h);
  return k ? SIZES[k].label : `${pct(w.w)}%`;
};
const pct = (cols) => Math.round((cols / 12) * 100);

let toast = () => {};

// ---------- ギャラリー ----------
const dlg = document.createElement('dialog');
dlg.className = 'gallery';
document.body.appendChild(dlg);
let sel = null; // { item, size, tag }

function minimap(extra) {
  const blocks = [...state.layout.map((w) => ({ w: w.w, h: w.h, icon: iconOf(w), cls: '' })), extra && { ...extra, cls: 'new' }].filter(Boolean);
  return `<div class="minimap">${blocks.map((b) => `<div class="mm ${b.cls}" style="grid-column:span ${b.w};grid-row:span ${b.h}">${b.icon}</div>`).join('')}</div>`;
}

function drawGallery() {
  const it = sel.item;
  const sz = SIZES[sel.size];
  const tags = [...new Set(visibleTasks().flatMap((t) => t.tags))];
  dlg.innerHTML = `<div class="g-wrap">
    <div class="g-head"><h2>ウィジェットを追加</h2><button class="icon-btn" data-gclose aria-label="閉じる">×</button></div>
    <div class="g-body">
      <div class="g-list">${CATALOG.map((c, i) => `<button class="g-card ${c === it ? 'on' : ''}" data-gi="${i}">
        <span class="g-icon">${c.icon}</span><b>${esc(c.name)}</b><small>${esc(c.desc)}</small></button>`).join('')}</div>
      <aside class="g-side">
        <div class="g-sel"><span class="g-icon big">${it.icon}</span><div><b>${esc(it.name)}</b><small>${esc(it.desc)}</small></div></div>
        <div class="pop-title">サイズ</div>
        <div class="size-chips">${(it.sizes || STD).map((k) => `<button class="size-chip ${k === sel.size ? 'on' : ''}" data-gsize="${k}">
          <span class="sz-icon" style="--w:${SIZES[k].w};--h:${SIZES[k].h}"></span>${SIZES[k].label}</button>`).join('')}</div>
        ${it.needsTag ? `<div class="pop-title">表示するタグ</div><div class="chips">${tags.length ? tags.map((t) => `<button class="chip ${sel.tag === t ? 'on' : ''}" data-gtag="${esc(t)}">#${esc(t)}</button>`).join('') : '<span class="muted">まだタグがありません(#タグ を付けたタスクを作ると選べます)</span>'}</div>` : ''}
        <div class="pop-title">ダッシュボード内の割合 — 幅 ${pct(sz.w)}%・高さ ${sz.h}段</div>
        ${minimap({ w: sz.w, h: sz.h, icon: it.icon })}
        <button class="primary g-add" data-gadd ${it.needsTag && !sel.tag ? 'disabled' : ''}>このサイズで追加</button>
      </aside>
    </div></div>`;
}

export function openGallery() {
  sel = { item: CATALOG[1], size: CATALOG[1].def, tag: null };
  drawGallery();
  dlg.showModal();
}

dlg.addEventListener('click', (e) => {
  const t = e.target;
  if (t === dlg || t.closest('[data-gclose]')) return dlg.close();
  const card = t.closest('[data-gi]');
  if (card) { const item = CATALOG[card.dataset.gi]; sel = { item, size: item.def, tag: null }; return drawGallery(); }
  const s = t.closest('[data-gsize]');
  if (s) { sel.size = s.dataset.gsize; return drawGallery(); }
  const tg = t.closest('[data-gtag]');
  if (tg) { sel.tag = tg.dataset.gtag; return drawGallery(); }
  if (t.closest('[data-gadd]')) {
    const { item, size, tag } = sel;
    const w = { id: uid(), type: item.type, w: SIZES[size].w, h: SIZES[size].h };
    if (item.view) w.view = item.view;
    if (tag) w.tag = tag;
    state.layout.push(w);
    saveLayout();
    dlg.close();
    toast(`「${item.name}」を追加しました`);
    requestAnimationFrame(() => document.querySelector(`[data-wid="${w.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
});

// ---------- 置いたあとのサイズ変更(見出しの「サイズ」ボタン) ----------
function sizeMenu(w) {
  const chip = (act, v, label, on) => `<button class="pchip ${on ? 'on' : ''}" data-pact="${act}" data-pv="${v}">${label}</button>`;
  return {
    html: () => `<div class="pop-title">${esc(widgetTitle(w))} のサイズ</div>
      <div class="plist row">${sizesOf(w).map((k) => chip('size', k, SIZES[k].label, SIZES[k].w === w.w && SIZES[k].h === w.h)).join('')}</div>
      <div class="pop-title">幅(ダッシュボードの何%)</div>
      <div class="plist row">${[3, 4, 6, 8, 9, 12].map((c) => chip('w', c, pct(c) + '%', w.w === c)).join('')}</div>
      <div class="pop-title">高さ</div>
      <div class="plist row">${[1, 2, 3, 4, 5, 6].map((h) => chip('h', h, h + '段', w.h === h)).join('')}</div>`,
    async act(action, v) {
      if (action === 'size') Object.assign(w, { w: SIZES[v].w, h: SIZES[v].h });
      else if (action === 'w') w.w = Number(v);
      else if (action === 'h') w.h = Number(v);
      await saveLayout();
      drawPop();
    },
  };
}

export function initGallery(grid, hooks) {
  toast = hooks.toast;
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-size]');
    if (b) { e.stopPropagation(); openPop(b, sizeMenu(state.layout.find((x) => x.id === b.dataset.size))); }
    if (e.target.closest('[data-gallery]')) openGallery();
  });
}
export { closePop };
