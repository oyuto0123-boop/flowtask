import { state, load, subscribe, addTask, updateTask, deleteTask, saveLayout, saveSettings, setMutationHook, visibleTasks, DEFAULT_LAYOUT, statusOf } from './store.js';
import { parseQuickInput, formatDate, formatRange, spanDays, formatDuration, today, addDays } from './parser.js';
import { voiceSupported, listen, isListening } from './voice.js';
import { initDatabase } from './dbview.js';
import { initGallery, openGallery, sizeLabel } from './gallery.js';
import { WIDGETS, PRESETS, widgetTitle, esc } from './widgets.js';
import { initSync, scheduleSync, runSync, connect, disconnect } from './sync.js';
import { uid, db } from './db.js';

const $ = (s, el = document) => el.querySelector(s);
const grid = $('#grid');
const ROW_H = 110, GAP = 12, COLS = 12;

// ---------- ダッシュボード描画 ----------
let shellSig = null;
function render() {
  const sig = state.layout.map((w) => `${w.id}:${w.type}:${w.tag || ''}`).join('|');
  if (sig !== shellSig) { buildShells(); shellSig = sig; }
  for (const w of state.layout) {
    const el = grid.querySelector(`[data-wid="${w.id}"]`);
    applySize(el, w);
    const def = WIDGETS[w.type];
    // 入力中のウィジェットは描き直さない(打ちかけの文字を消さないため)
    const active = document.activeElement;
    if (el.contains(active) && active.matches('input, textarea, select')) continue;
    if (def.render) el.querySelector('.wbody').innerHTML = def.render(w);
  }
  renderSync();
}

// 幅は12分割。スマホ幅では4分割にして「小」は2つ並び、それ以外は全幅(スマホのウィジェット風)
function applySize(el, w) {
  el.style.setProperty('--span', Math.min(w.w, COLS));
  el.style.setProperty('--rows', w.h);
  el.style.setProperty('--mspan', w.w <= 4 ? 2 : 4);
  const b = el.querySelector('.size-btn');
  if (b) b.textContent = sizeLabel(w);
}

function buildShells() {
  if (!state.layout.length) {
    grid.innerHTML = `<section class="empty-dash">
      <div class="empty-icon">▦</div>
      <h2>まっさらなダッシュボード</h2>
      <p>よく使う機能をウィジェットとして置いていきましょう。サイズ(小・中・大・特大)もあとから自由に変えられます。</p>
      <button class="new-btn big" data-gallery>＋ ウィジェットを選ぶ</button>
      <p class="muted">または、おすすめの配置から始める:</p>
      <div class="chips">${Object.keys(PRESETS).map((n) => `<button class="chip" data-preset="${n}">${n}</button>`).join('')}</div>
    </section>`;
    return;
  }
  grid.innerHTML = state.layout.map((w) => {
    const def = WIDGETS[w.type];
    return `<article class="widget w-${w.type}" data-wid="${w.id}" ${def.dropDate !== undefined ? 'data-drop-widget' : ''}>
      <header draggable="true" title="ドラッグで並べ替え"><h3>${esc(widgetTitle(w))}</h3><button class="size-btn" data-size="${w.id}" title="サイズを変える">${sizeLabel(w)}</button><button class="remove" data-remove="${w.id}" title="ウィジェットを外す">×</button></header>
      <div class="wbody"></div>
      <div class="resize" data-resize="${w.id}" title="ドラッグでサイズ変更"></div>
    </article>`;
  }).join('') + `<button class="add-widget" data-gallery>＋ ウィジェットを追加</button>`;
  for (const w of state.layout) {
    const def = WIDGETS[w.type];
    if (def.mount) def.mount(grid.querySelector(`[data-wid="${w.id}"] .wbody`), w);
  }
}

// ---------- 同期ステータス ----------
const SYNC_LABEL = { idle: 'ローカル', offline: 'オフライン', syncing: '同期中', ok: '同期済み', error: '要確認', 'needs-auth': '再接続', 'no-config': '未設定' };
function renderSync() {
  const pill = $('#sync-pill');
  const { status, message, lastSync } = state.sync;
  pill.dataset.status = status;
  const pending = state.tasks.filter((t) => t.syncState === 'pending').length;
  pill.querySelector('.label').textContent = SYNC_LABEL[status] + (pending && status !== 'syncing' ? ` · ${pending}` : '');
  pill.title = message + (lastSync ? `\n最終同期: ${new Date(lastSync).toLocaleString()}` : '');
  $('#settings-status').textContent = message + (lastSync ? ` (最終同期 ${new Date(lastSync).toLocaleString()})` : '');
}

// ---------- タスク操作 ----------
async function quickAdd(text) {
  const p = parseQuickInput(text);
  if (!p.title) return;
  const t = await addTask(p);
  toast(`追加: ${t.title}${t.date ? ` — ${formatRange(t.date, t.endDate)}${t.time ? ' ' + t.time : ''}` : ''}${t.duration ? ` (${formatDuration(t.duration)})` : ''}`,
    () => deleteTask(t.id));
  return t;
}

// ---------- 音声入力 ----------
const voiceBar = $('#voice-bar');
function startVoice() {
  if (palette.open) palette.close();
  listen({
    onInterim: (text) => {
      voiceBar.querySelector('.heard').textContent = text || '…';
      voiceBar.querySelector('.pv').innerHTML = previewHtml(text);
    },
    onFinal: (text) => quickAdd(text),
    onEnd: () => { document.body.classList.remove('listening'); },
    onError: (msg) => toast(msg),
  });
  if (isListening()) {
    document.body.classList.add('listening');
    voiceBar.querySelector('.heard').textContent = '話してください…';
    voiceBar.querySelector('.pv').innerHTML = '<span class="muted">例: 「明日の午後3時から4時まで企画会議 タグ仕事」</span>';
  }
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-voice]')) { e.preventDefault(); startVoice(); } });
if (!voiceSupported) document.body.classList.add('no-voice');

function previewHtml(text) {
  if (!text.trim()) return '';
  const p = parseQuickInput(text);
  return [
    `<b>${esc(p.title || '…')}</b>`,
    p.date ? `📅 ${formatDate(p.date)}` : '📥 インボックス',
    p.time ? `🕒 ${p.time}` : '', p.duration ? `⏱ ${formatDuration(p.duration)}` : '',
    ...p.tags.map((t) => `#${esc(t)}`), p.priority ? `!${['', '低', '中', '高'][p.priority]}` : '',
    p.date && state.settings.clientId ? '<span class="muted">→ Googleカレンダーにも登録</span>' : '',
  ].filter(Boolean).join('<span class="sep"></span>');
}

grid.addEventListener('submit', (e) => {
  if (!e.target.matches('[data-capture]')) return;
  e.preventDefault();
  const input = e.target.q;
  quickAdd(input.value);
  input.value = '';
  e.target.querySelector('[data-preview]').innerHTML = '';
});
grid.addEventListener('input', (e) => {
  if (e.target.name === 'q') e.target.form.querySelector('[data-preview]').innerHTML = previewHtml(e.target.value);
});

grid.addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove]');
  if (rm) {
    const idx = state.layout.findIndex((w) => w.id === rm.dataset.remove);
    const [removed] = state.layout.splice(idx, 1);
    saveLayout();
    toast(`「${widgetTitle(removed)}」を外しました`, () => { state.layout.splice(idx, 0, removed); saveLayout(); });
    return;
  }
  const preset = e.target.closest('[data-preset]');
  if (preset) return applyPreset(preset.dataset.preset);
  const li = e.target.closest('[data-task]');
  const day = e.target.closest('.day[data-drop-date]');
  if (!li && day) return openNewTask({ date: day.dataset.dropDate });
  if (!li) return;
  const task = state.tasks.find((t) => t.id === li.dataset.task);
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'toggle') updateTask(task.id, { done: !task.done, doneAt: task.done ? null : Date.now() });
  else if (action === 'edit') openEditor(task);
});

// ---------- ドラッグ: ウィジェット並べ替え / タスクの日付移動 ----------
let dragWidget = null;
grid.addEventListener('dragstart', (e) => {
  const li = e.target.closest?.('[data-task]');
  if (li) {
    e.dataTransfer.setData('application/x-task', li.dataset.task);
    e.dataTransfer.effectAllowed = 'move';
    return;
  }
  const art = e.target.closest?.('.widget');
  if (art && e.target.matches('header')) {
    dragWidget = art.dataset.wid;
    e.dataTransfer.setData('application/x-widget', dragWidget);
    art.classList.add('dragging');
  }
});
grid.addEventListener('dragend', () => {
  grid.querySelectorAll('.dragging,.drop-hover').forEach((el) => el.classList.remove('dragging', 'drop-hover'));
  if (dragWidget) { dragWidget = null; saveLayout(); }
});
grid.addEventListener('dragover', (e) => {
  const types = e.dataTransfer.types;
  if (types.includes('application/x-task')) {
    const target = e.target.closest('[data-drop-date]') || e.target.closest('[data-drop-widget]');
    grid.querySelectorAll('.drop-hover').forEach((el) => el !== target && el.classList.remove('drop-hover'));
    if (target) { e.preventDefault(); target.classList.add('drop-hover'); }
  } else if (dragWidget) {
    e.preventDefault();
    const over = e.target.closest('.widget');
    if (!over || over.dataset.wid === dragWidget) return;
    const from = state.layout.findIndex((w) => w.id === dragWidget);
    const to = state.layout.findIndex((w) => w.id === over.dataset.wid);
    const [item] = state.layout.splice(from, 1);
    state.layout.splice(to, 0, item);
    const dragged = grid.querySelector(`[data-wid="${dragWidget}"]`);
    from < to ? over.after(dragged) : over.before(dragged);
  }
});
grid.addEventListener('drop', (e) => {
  const id = e.dataTransfer.getData('application/x-task');
  if (!id) return;
  e.preventDefault();
  const day = e.target.closest('[data-drop-date]');
  const wEl = e.target.closest('[data-drop-widget]');
  let date;
  if (day) date = day.dataset.dropDate;
  else if (wEl) date = WIDGETS[state.layout.find((w) => w.id === wEl.dataset.wid).type].dropDate();
  else return;
  const task = state.tasks.find((t) => t.id === id);
  // 期間のあるタスクは長さを保ったまま移動
  const len = task.date ? spanDays(task.date, task.endDate) : 1;
  const endDate = date && len > 1 ? addDays(date, len - 1) : null;
  updateTask(id, date ? { date, endDate } : { date: null, time: null, endDate: null, endTime: null });
  toast(`${task.title} → ${date ? formatRange(date, endDate) : 'インボックス'}`);
});

// リサイズ(右下ハンドル)
grid.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('[data-resize]');
  if (!handle) return;
  e.preventDefault();
  const w = state.layout.find((x) => x.id === handle.dataset.resize);
  const el = handle.closest('.widget');
  const rect = el.getBoundingClientRect();
  const colW = (grid.clientWidth - parseFloat(getComputedStyle(grid).paddingLeft) * 2 - GAP * (COLS - 1)) / COLS;
  el.classList.add('resizing');
  const move = (ev) => {
    w.w = Math.max(2, Math.min(COLS, Math.round((ev.clientX - rect.left + GAP) / (colW + GAP))));
    w.h = Math.max(WIDGETS[w.type].minH || 1, Math.min(8, Math.round((ev.clientY - rect.top + GAP) / (ROW_H + GAP))));
    applySize(el, w);
  };
  const up = () => { window.removeEventListener('pointermove', move); el.classList.remove('resizing'); saveLayout(); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
});

// ---------- コマンドパレット ----------
const palette = $('#palette'), pInput = $('#palette-input'), pList = $('#palette-list');
let pItems = [], pIndex = 0;

function addWidget(type, extra = {}) {
  const def = WIDGETS[type];
  const w = { id: uid(), type, w: def.w || (def.wide ? 8 : 4), h: def.h || (type === 'capture' ? 1 : 3), ...extra };
  state.layout.push(w);
  saveLayout();
  requestAnimationFrame(() => grid.querySelector(`[data-wid="${w.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  toast(`「${widgetTitle(w)}」を追加`);
}

function applyPreset(name) {
  const prev = state.layout;
  state.layout = PRESETS[name].map((w) => ({ ...w, id: uid() }));
  saveLayout();
  toast(`レイアウト「${name}」`, () => { state.layout = prev; saveLayout(); });
}

function commands() {
  const tags = [...new Set(visibleTasks().flatMap((t) => t.tags))];
  return [
    { label: 'ウィジェットを選んで追加(ギャラリー)', kw: 'gallery widget add ウィジェット 追加 ギャラリー', run: () => openGallery() },
    { label: 'ダッシュボードを空にする', kw: 'clear blank empty 空 初期化', run: () => { const prev = state.layout; state.layout = []; saveLayout(); toast('ダッシュボードを空にしました', () => { state.layout = prev; saveLayout(); }); } },
    ...[['table', '表'], ['board', 'ボード'], ['calendar', 'カレンダー']].map(([view, l]) => ({
      label: `ウィジェット追加: タスクDB(${l})`, kw: 'add database notion db データベース ' + view, run: () => addWidget('database', { view }),
    })),
    ...Object.entries(WIDGETS).filter(([k]) => k !== 'tag' && k !== 'database').map(([k, d]) => ({
      label: `ウィジェット追加: ${typeof d.title === 'string' ? d.title : k}`, kw: 'add widget 追加 ' + k, run: () => addWidget(k),
    })),
    ...tags.map((tag) => ({ label: `ウィジェット追加: #${tag}`, kw: 'add tag タグ ' + tag, run: () => addWidget('tag', { tag }) })),
    ...Object.keys(PRESETS).map((name) => ({
      label: `レイアウト: ${name}`, kw: 'layout preset レイアウト ' + name,
      run: () => applyPreset(name),
    })),
    { label: '今すぐ同期', kw: 'sync 同期', run: () => runSync() },
    { label: 'Googleカレンダーと連携 / 再接続', kw: 'google connect 連携', run: () => connect() },
    { label: '完了済みタスクを片付ける', kw: 'clean 削除 完了', run: async () => { for (const t of visibleTasks().filter((x) => x.done)) await deleteTask(t.id); toast('完了済みを片付けました'); } },
    { label: '設定を開く', kw: 'settings 設定', run: () => openSettings() },
  ];
}

function matches(q, s) {
  q = q.toLowerCase(); s = s.toLowerCase();
  let i = 0;
  for (const c of s) if (c === q[i]) i++;
  return i === q.length;
}

function refreshPalette() {
  const raw = pInput.value;
  const isCmd = raw.startsWith('/');
  const q = (isCmd ? raw.slice(1) : raw).trim();
  const cmds = commands().filter((c) => !q || matches(q, c.label + ' ' + c.kw));
  pItems = [];
  if (!isCmd && q) {
    pItems.push({ label: `＋ タスク追加`, html: previewHtml(raw), run: () => quickAdd(raw), primary: true });
    for (const t of visibleTasks().filter((t) => t.title.toLowerCase().includes(q.toLowerCase())).slice(0, 5)) {
      pItems.push({ label: `開く: ${t.title}`, html: t.date ? formatDate(t.date) : '', run: () => openEditor(t) });
    }
  }
  pItems.push(...cmds.slice(0, isCmd || !q ? 30 : 5));
  pIndex = 0;
  drawPalette();
}
function drawPalette() {
  pList.innerHTML = pItems.map((it, i) => `<li class="${i === pIndex ? 'active' : ''} ${it.primary ? 'primary' : ''}" data-i="${i}">
    <span>${esc(it.label)}</span>${it.html ? `<span class="pv">${it.html}</span>` : ''}</li>`).join('');
  pList.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
}
function openPalette(prefill = '') {
  pInput.value = prefill;
  palette.showModal();
  pInput.focus();
  refreshPalette();
}
pInput.addEventListener('input', refreshPalette);
pInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { pIndex = (pIndex + 1) % pItems.length; drawPalette(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { pIndex = (pIndex - 1 + pItems.length) % pItems.length; drawPalette(); e.preventDefault(); }
  else if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const it = pItems[pIndex];
    if (!it) return;
    // Shift+Enter: タスクを追加してパレットを開いたまま(連続入力)
    if (e.shiftKey && it.primary) { it.run(); pInput.value = ''; refreshPalette(); return; }
    palette.close(); it.run();
  }
});
pList.addEventListener('click', (e) => {
  const li = e.target.closest('[data-i]');
  if (!li) return;
  palette.close(); pItems[li.dataset.i].run();
});
palette.addEventListener('click', (e) => { if (e.target === palette) palette.close(); });
$('#open-palette').addEventListener('click', () => openPalette());

// ---------- グローバルショートカット ----------
document.addEventListener('keydown', (e) => {
  const typing = e.target.matches?.('input, textarea, select, [contenteditable]');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); palette.open ? palette.close() : openPalette(); return; }
  if (typing || document.querySelector('dialog[open]')) return;
  if (e.key === 'n') {
    const cap = grid.querySelector('[data-capture] input');
    e.preventDefault();
    cap ? cap.focus() : openPalette();
  } else if (e.key === '/') { e.preventDefault(); openPalette('/'); }
  else if (e.key === 'v') { e.preventDefault(); startVoice(); }
});

// ---------- 編集モーダル(入力はタイトルだけ。他はタップで選ぶ) ----------
const editor = $('#editor'), form = $('#editor-form');
let editing = null, draft = null;
const DUR_CHIPS = [15, 30, 45, 60, 90, 120];
const TIME_CHIPS = ['09:00', '10:00', '12:00', '13:00', '15:00', '17:00', '19:00'];

const roundTime = (hm) => {
  const [h, m] = hm.split(':').map(Number);
  const total = Math.min(23 * 60 + 55, Math.round((h * 60 + m) / 5) * 5);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const nowRounded = () => {
  const d = new Date();
  const total = Math.min(23 * 60 + 55, Math.ceil((d.getHours() * 60 + d.getMinutes()) / 5) * 5);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
const chip = (key, value, label, on) =>
  `<button type="button" class="chip ${on ? 'on' : ''}" data-k="${key}" data-v="${esc(value ?? '')}">${esc(label)}</button>`;

function renderEditor() {
  form.querySelector('[data-chips="status"]').innerHTML =
    state.schema.status.map((o) => chip('status', o.name, o.name, draft.status === o.name)).join('');
  const t = today(), dow = new Date().getDay();
  const dates = [['今日', t], ['明日', addDays(t, 1)], ['明後日', addDays(t, 2)],
    ['週末', addDays(t, (6 - dow + 7) % 7)], ['来週', addDays(t, (8 - dow) % 7 || 7)]];
  if (draft.date && !dates.some(([, v]) => v === draft.date)) dates.unshift([formatDate(draft.date), draft.date]);
  form.querySelector('[data-chips="date"]').innerHTML =
    dates.filter(([, v], i) => dates.findIndex(([, w]) => w === v) === i).map(([l, v]) => chip('date', v, l, draft.date === v)).join('') + chip('date', '', 'なし', !draft.date);

  // 期間: 開始日から何日間か。終了日を直接選ぶのは「詳細」から
  const span = draft.date ? spanDays(draft.date, draft.endDate) : 1;
  const spans = [[1, '1日だけ'], [2, '2日間'], [3, '3日間'], [5, '5日間'], [7, '1週間'], [14, '2週間']];
  if (!spans.some(([n]) => n === span)) spans.push([span, `${span}日間`]);
  form.querySelector('[data-chips="span"]').innerHTML =
    spans.map(([n, l]) => chip('span', n, l, span === n)).join('') + chip('enddate', '', '終了日を選ぶ…', false);
  $('#period-note').textContent = draft.endDate
    ? `📅 ${formatRange(draft.date, draft.endDate)}(${span}日間)${draft.time && draft.endTime ? ` ${draft.time}〜${draft.endTime}` : draft.time ? ' — 終了時刻も入れると時間指定の予定になります(詳細から)' : ' — 終日の予定としてカレンダーに入ります'}`
    : '';

  const now = nowRounded();
  const times = [...TIME_CHIPS];
  if (draft.time && !times.includes(draft.time)) times.unshift(draft.time);
  form.querySelector('[data-chips="time"]').innerHTML = chip('time', now, `今から(${now})`, false) +
    times.map((v) => chip('time', v, v, draft.time === v)).join('') + chip('time', '', '未定', !draft.time);

  $('#dur-out').textContent = draft.duration ? formatDuration(draft.duration) : 'なし';
  form.querySelector('[data-chips="duration"]').innerHTML =
    DUR_CHIPS.map((v) => chip('duration', v, formatDuration(v), draft.duration === v)).join('') + chip('duration', '', 'なし', !draft.duration);

  form.querySelector('[data-chips="priority"]').innerHTML =
    [[0, 'なし'], [1, '低'], [2, '中'], [3, '高']].map(([v, l]) => chip('priority', v, l, draft.priority === v)).join('');

  const allTags = [...new Set([...visibleTasks().flatMap((x) => x.tags), ...draft.tags])];
  form.querySelector('[data-chips="tags"]').innerHTML =
    allTags.map((v) => chip('tags', v, '#' + v, draft.tags.includes(v))).join('') + chip('newtag', '', '＋ 新しいタグ', false);

  form.date.value = draft.date || '';
  form.time.value = draft.time || '';
  form.endDate.value = draft.endDate || '';
  form.endDate.min = draft.date || '';
  form.endTime.value = draft.endTime || '';
}

/** 開始日を動かしたら、期間の長さを保ったまま終了日もずらす */
function setStartDate(v) {
  const len = draft.date ? spanDays(draft.date, draft.endDate) : 1;
  draft.date = v || null;
  if (!v) { draft.time = null; draft.endDate = null; draft.endTime = null; return; }
  draft.endDate = len > 1 ? addDays(v, len - 1) : null;
}

form.addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  const step = e.target.closest('[data-step]');
  const close = e.target.closest('[data-close]');
  if (close) return editor.close(close.dataset.close);
  if (step) {
    const v = Math.max(0, Math.min(720, (draft.duration || 0) + Number(step.dataset.step)));
    draft.duration = v || null;
    return renderEditor();
  }
  if (!c) return;
  const { k, v } = c.dataset;
  if (k === 'status') draft.status = v;
  else if (k === 'date') setStartDate(v);
  else if (k === 'span') {
    if (!draft.date) draft.date = today();
    const n = Number(v);
    draft.endDate = n > 1 ? addDays(draft.date, n - 1) : null;
    if (n <= 1) draft.endTime = null;
  } else if (k === 'enddate') {
    if (!draft.date) draft.date = today();
    form.querySelector('details').open = true;
    renderEditor();
    form.endDate.focus();
    form.endDate.showPicker?.();
    return;
  }
  else if (k === 'time') { draft.time = v || null; if (v && !draft.date) draft.date = today(); }
  else if (k === 'duration') draft.duration = v ? Number(v) : null;
  else if (k === 'priority') draft.priority = Number(v);
  else if (k === 'tags') draft.tags = draft.tags.includes(v) ? draft.tags.filter((x) => x !== v) : [...draft.tags, v];
  else if (k === 'newtag') { form.querySelector('details').open = true; form.newtag.focus(); return; }
  renderEditor();
});
form.date.addEventListener('change', () => { setStartDate(form.date.value); renderEditor(); });
form.endDate.addEventListener('change', () => {
  const v = form.endDate.value;
  if (v && !draft.date) draft.date = v;
  draft.endDate = v && v > draft.date ? v : null;
  if (!draft.endDate) draft.endTime = null;
  renderEditor();
});
form.endTime.addEventListener('change', () => {
  draft.endTime = form.endTime.value ? roundTime(form.endTime.value) : null;
  renderEditor();
});
form.time.addEventListener('change', () => {
  draft.time = form.time.value ? roundTime(form.time.value) : null;
  if (draft.time && !draft.date) draft.date = today();
  renderEditor();
});
form.newtag.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  const tag = form.newtag.value.trim().replace(/^[#＃]/, '');
  if (tag && !draft.tags.includes(tag)) draft.tags.push(tag);
  form.newtag.value = '';
  renderEditor();
});

/** 新規タスク: 日付やステータスなどを先に決めた状態で編集画面を開く */
function openNewTask(preset = {}) {
  openEditor({ isNew: true, title: '', notes: '', tags: [], priority: 0, date: null, time: null, duration: null, status: null, props: {}, ...preset });
}

function openEditor(task) {
  editing = task;
  draft = {
    date: task.date, time: task.time, endDate: task.endDate || null, endTime: task.endTime || null,
    duration: task.duration, priority: task.priority, tags: [...task.tags],
    status: task.isNew ? task.status || state.schema.status[0].name : statusOf(task),
  };
  form.title.value = task.title;
  form.title.placeholder = task.isNew ? 'タイトル(「15時 会議 30分」のように書いてもOK)' : 'タイトル';
  form.notes.value = task.notes || '';
  form.newtag.value = '';
  form.querySelector('details').open = Boolean(task.notes);
  $('#editor-delete').hidden = Boolean(task.isNew);
  $('#editor-sync').textContent = task.isNew ? '日付を選ぶとGoogleカレンダーにも登録されます'
    : task.syncState === 'synced' ? 'Googleカレンダーと同期済み'
    : task.syncState === 'pending' ? 'オンライン時にGoogleカレンダーへ送信されます' : '日付を選ぶとGoogleカレンダーに登録されます';
  renderEditor();
  editor.returnValue = '';
  editor.showModal();
  form.title.focus();
  form.title.select();
}
editor.addEventListener('close', async () => {
  const action = editor.returnValue;
  if (!editing) return;
  const t = editing; editing = null;
  if (action === 'save' && t.isNew) {
    // タイトルに書いた日時・タグも拾う(タップで選んだ値が優先)
    const p = parseQuickInput(form.title.value);
    const date = draft.date || p.date;
    const endDate = draft.date ? draft.endDate : p.endDate;
    const created = await addTask({
      title: p.title || form.title.value.trim(),
      date, time: date ? draft.time || p.time : null,
      endDate: date ? endDate : null,
      endTime: endDate ? (draft.date ? draft.endTime : p.endTime) : null,
      duration: draft.duration || p.duration,
      tags: [...new Set([...draft.tags, ...p.tags])],
      priority: draft.priority || p.priority,
      status: draft.status, props: t.props, notes: form.notes.value,
    });
    toast(`追加: ${created.title}${created.date ? ` — ${formatRange(created.date, created.endDate)}${created.time ? ' ' + created.time : ''}` : ''}`, () => deleteTask(created.id));
  } else if (action === 'save') {
    await updateTask(t.id, {
      status: draft.status,
      title: form.title.value.trim() || t.title,
      date: draft.date || null,
      time: draft.date ? draft.time || null : null,
      endDate: draft.date ? draft.endDate || null : null,
      endTime: draft.date && draft.endDate ? draft.endTime || null : null,
      duration: draft.duration || null,
      tags: draft.tags,
      priority: draft.priority,
      notes: form.notes.value,
    });
  } else if (action === 'delete') {
    const snapshot = structuredClone(t);
    await deleteTask(t.id);
    toast(`削除: ${t.title}`, async () => {
      const { id, ...rest } = snapshot;
      await addTask(rest);
    });
  }
});

// ---------- 設定 ----------
const settings = $('#settings');
function openSettings() {
  $('#set-client').value = state.settings.clientId;
  $('#set-cal').value = state.settings.calendarId;
  renderSync();
  settings.showModal();
}
$('#open-settings').addEventListener('click', openSettings);
$('#sync-pill').addEventListener('click', () => (state.sync.status === 'needs-auth' ? connect() : openSettings()));
async function persistSettings() {
  state.settings.clientId = $('#set-client').value.trim();
  state.settings.calendarId = $('#set-cal').value.trim() || 'primary';
  await saveSettings();
}
$('#set-client').addEventListener('change', persistSettings);
$('#set-cal').addEventListener('change', persistSettings);
$('#btn-connect').addEventListener('click', async () => { await persistSettings(); connect(); });
$('#btn-disconnect').addEventListener('click', disconnect);
$('#btn-sync').addEventListener('click', () => runSync());
$('#btn-reset-layout').addEventListener('click', () => {
  const prev = state.layout;
  state.layout = structuredClone(DEFAULT_LAYOUT);
  saveLayout();
  settings.close();
  toast('ダッシュボードを空にしました', () => { state.layout = prev; saveLayout(); });
});
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, tasks: state.tasks, layout: state.layout }, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `flowtask-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#btn-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const data = JSON.parse(await file.text());
  for (const t of data.tasks || []) await db.put('tasks', t);
  if (data.layout) await db.put('kv', data.layout, 'layout');
  await load();
  toast(`${(data.tasks || []).length}件を読み込みました`);
});

// ---------- トースト ----------
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = esc(msg) + (undo ? ' <button>元に戻す</button>' : '');
  el.classList.add('show');
  if (undo) el.querySelector('button').onclick = () => { undo(); el.classList.remove('show'); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 5000 : 2200);
}

// ---------- 起動 ----------
initGallery(grid, { toast });
initDatabase(grid, { openEditor: (t) => openEditor(t), openNew: (preset) => openNewTask(preset), toast });
// 入力欄から離れたら、保留していた描き直しを反映
grid.addEventListener('focusout', () => requestAnimationFrame(() => {
  const a = document.activeElement;
  if (!a || !grid.contains(a) || !a.matches('input, textarea, select')) render();
}));
subscribe(render);
setMutationHook(scheduleSync);
await load();
initSync();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW登録失敗', e));
}
// 日付が変わったら「今日」を更新
setInterval(render, 60_000);
