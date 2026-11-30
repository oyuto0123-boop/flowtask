// Notion風データベースビュー: 同じタスクを「表 / ボード / カレンダー」で見る・編集する
import {
  state, visibleTasks, updateTask, addTask, statusOf, DONE_STATUS,
  addProp, removeProp, saveSchema, saveLayout, ensureOption, COLORS,
} from './store.js';
import { today, addDays, formatDate, formatRange, spanDays, coversDay, formatDuration, parseYmd, parseQuickInput, ymd } from './parser.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let hooks = { openEditor: () => {}, openNew: () => {}, toast: () => {} };

// ---------- プロパティ定義 ----------
const PRI = [{ name: 'なし', color: 'gray' }, { name: '低', color: 'blue' }, { name: '中', color: 'orange' }, { name: '高', color: 'red' }];
const ICON = { title: 'Aa', status: '◉', date: '📅', time: '🕒', duration: '⏱', priority: '⚑', tags: '#', text: '≡', number: '№', select: '▾', multi: '☰', checkbox: '☑', url: '🔗' };
export const PROP_TYPES = [['text', 'テキスト'], ['number', '数値'], ['select', 'セレクト'], ['multi', 'マルチセレクト'], ['checkbox', 'チェックボックス'], ['url', 'URL']];

function columns() {
  return [
    { key: 'title', name: 'タイトル', type: 'title' },
    { key: 'status', name: 'ステータス', type: 'status' },
    { key: 'date', name: '日付', type: 'date' },
    { key: 'time', name: '時刻', type: 'time' },
    { key: 'duration', name: '所要', type: 'duration' },
    { key: 'priority', name: '優先度', type: 'priority' },
    { key: 'tags', name: 'タグ', type: 'tags' },
    ...state.schema.props.map((p) => ({ key: 'p:' + p.id, name: p.name, type: p.type, prop: p })),
  ];
}
const colByKey = (key) => columns().find((c) => c.key === key);
const getVal = (t, col) => (col.prop ? t.props?.[col.prop.id] : col.key === 'status' ? statusOf(t) : t[col.key]);
function setVal(t, col, v) {
  if (col.prop) return updateTask(t.id, { props: { [col.prop.id]: v } });
  if (col.key === 'date' && !v) return updateTask(t.id, { date: null, time: null, endDate: null, endTime: null });
  if (col.key === 'date') {
    // 期間の長さを保ったまま開始日を動かす
    const len = t.date ? spanDays(t.date, t.endDate) : 1;
    return updateTask(t.id, { date: v, endDate: len > 1 ? addDays(v, len - 1) : null });
  }
  if (col.key === 'time' && v && !t.date) return updateTask(t.id, { time: v, date: today() });
  return updateTask(t.id, { [col.key]: v });
}

const hashColor = (s) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const optColor = (list, name) => list?.find((o) => o.name === name)?.color || 'gray';
const pill = (name, color) => `<span class="pill c-${color}">${esc(name)}</span>`;
const statusPill = (v) => pill(v, optColor(state.schema.status, v));

function cellHtml(t, col) {
  const v = getVal(t, col);
  switch (col.type) {
    case 'title': return `<span class="t-title" data-edit-title>${esc(t.title)}</span><button class="open-btn" data-open="${t.id}">開く</button>`;
    case 'status': return statusPill(v);
    case 'date': return v ? `<span class="${(t.endDate || v) < today() && !t.done ? 'overdue' : ''}">${formatRange(v, t.endDate)}</span>` : '';
    case 'time': return v || '';
    case 'duration': return v ? formatDuration(v) : '';
    case 'priority': return v ? pill(PRI[v].name, PRI[v].color) : '';
    case 'tags': return (v || []).map((x) => pill(x, hashColor(x))).join('');
    case 'select': return v ? pill(v, optColor(col.prop.options, v)) : '';
    case 'multi': return (v || []).map((x) => pill(x, optColor(col.prop.options, x))).join('');
    case 'checkbox': return `<input type="checkbox" data-check ${v ? 'checked' : ''} />`;
    case 'url': return v ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(String(v).replace(/^https?:\/\//, ''))}</a>` : '';
    default: return esc(v ?? '');
  }
}

// ---------- 絞り込み・並べ替え ----------
function rows(w) {
  const q = (w.q || '').trim().toLowerCase();
  let list = visibleTasks().filter((t) => (!w.hideDone || !t.done) && (!q || t.title.toLowerCase().includes(q) || t.tags.some((x) => x.toLowerCase().includes(q))));
  const sort = w.sort || { key: 'date', dir: 1 };
  const col = colByKey(sort.key) || colByKey('date');
  const rank = (t) => {
    const v = getVal(t, col);
    if (col.type === 'status') return state.schema.status.findIndex((o) => o.name === v);
    if (col.type === 'select') return v ? col.prop.options.findIndex((o) => o.name === v) : 999;
    if (Array.isArray(v)) return v.join(',');
    if (col.type === 'checkbox') return v ? 1 : 0;
    return v ?? null;
  };
  return list.sort((a, b) => {
    const x = rank(a), y = rank(b);
    if (x === y) return (a.time || '').localeCompare(b.time || '') || a.createdAt - b.createdAt;
    if (x === null || x === '') return 1;   // 空は常に下
    if (y === null || y === '') return -1;
    return (x > y ? 1 : -1) * sort.dir;
  });
}

// ---------- 描画 ----------
const VIEWS = [['table', '▦ 表'], ['board', '▥ ボード'], ['calendar', '▤ カレンダー']];

export function renderDatabase(w) {
  const view = w.view || 'table';
  const month = w.month || today().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const groupOpts = [['status', 'ステータス'], ['priority', '優先度'], ...state.schema.props.filter((p) => p.type === 'select').map((p) => ['p:' + p.id, p.name])];
  return `<div class="db" data-db="${w.id}">
    <div class="db-bar">
      <div class="tabs">${VIEWS.map(([k, l]) => `<button class="${view === k ? 'on' : ''}" data-dbview="${k}">${l}</button>`).join('')}</div>
      <span class="spacer"></span>
      ${view === 'board' ? `<label class="mini-label">グループ <select data-dbgroup>${groupOpts.map(([k, l]) => `<option value="${k}" ${(w.groupBy || 'status') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : ''}
      ${view === 'calendar' ? `<span class="month-nav"><button data-dbmonth="-1">‹</button><b>${y}年${m}月</b><button data-dbmonth="1">›</button><button data-dbmonth="0">今日</button></span>` : ''}
      <input class="db-search" data-dbq placeholder="🔍 検索" value="${esc(w.q || '')}" />
      <button class="toggle ${w.hideDone ? 'on' : ''}" data-dbtoggle="hideDone">完了を隠す</button>
      <button class="new-btn" data-dbnew>＋ 新規</button>
    </div>
    <div class="db-body">${renderDbBody(w)}</div>
  </div>`;
}

export function renderDbBody(w) {
  const view = w.view || 'table';
  if (view === 'board') return renderBoard(w);
  if (view === 'calendar') return renderCalendar(w);
  return renderTable(w);
}

function renderTable(w) {
  const hidden = new Set(w.hidden || []);
  const cols = columns().filter((c) => !hidden.has(c.key));
  const sort = w.sort || { key: 'date', dir: 1 };
  const list = rows(w);
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr>${cols.map((c) => `<th data-col="${c.key}" class="c-${c.type}"><span class="ic">${ICON[c.type]}</span>${esc(c.name)}${sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}
      <th class="add-col" data-addprop title="プロパティを追加">＋</th></tr></thead>
    <tbody>${list.map((t) => `<tr data-row="${t.id}" class="${t.done ? 'is-done' : ''}">${cols.map((c) => `<td data-cell="${c.key}" class="c-${c.type}">${cellHtml(t, c)}</td>`).join('')}<td></td></tr>`).join('')}
      <tr class="new-row"><td colspan="${cols.length + 1}"><input data-newrow placeholder="＋ 新規 — 1行入力OK(例: 明日15時 会議 1時間 #仕事)" autocomplete="off" /></td></tr>
    </tbody></table></div>
    <div class="db-foot">${list.length}件${hidden.size ? ` · <button class="link" data-addprop>${hidden.size}個のプロパティを非表示中</button>` : ''}</div>`;
}

function groupsFor(w) {
  const key = w.groupBy || 'status';
  if (key === 'status') return { col: colByKey('status'), groups: state.schema.status.map((o) => ({ value: o.name, name: o.name, color: o.color })) };
  if (key === 'priority') return { col: colByKey('priority'), groups: [3, 2, 1, 0].map((i) => ({ value: String(i), name: PRI[i].name, color: PRI[i].color })) };
  const col = colByKey(key);
  if (!col) return groupsFor({ ...w, groupBy: 'status' });
  return { col, groups: [...col.prop.options.map((o) => ({ value: o.name, name: o.name, color: o.color })), { value: '', name: '未設定', color: 'gray' }] };
}

function renderBoard(w) {
  const { col, groups } = groupsFor(w);
  const list = rows(w);
  const valueOf = (t) => String(getVal(t, col) ?? '');
  return `<div class="board">${groups.map((g) => {
    const cards = list.filter((t) => valueOf(t) === g.value || (col.key === 'priority' && g.value === '0' && !t.priority));
    return `<section class="lane" data-lane="${esc(g.value)}">
      <h4>${pill(g.name, g.color)} <span class="count">${cards.length}</span></h4>
      <div class="cards">${cards.map((t) => cardHtml(t, col)).join('')}</div>
      <button class="new-card" data-lanenew="${esc(g.value)}">＋ 新規</button>
    </section>`;
  }).join('')}</div>`;
}

function cardHtml(t, groupCol) {
  const meta = [
    t.date ? `<span class="${(t.endDate || t.date) < today() && !t.done ? 'overdue' : ''}">📅 ${formatRange(t.date, t.endDate)}${t.time ? ' ' + t.time : ''}</span>` : '',
    t.duration ? `<span>⏱ ${formatDuration(t.duration)}</span>` : '',
    groupCol.key !== 'status' ? statusPill(statusOf(t)) : '',
    groupCol.key !== 'priority' && t.priority ? pill(PRI[t.priority].name, PRI[t.priority].color) : '',
    ...t.tags.map((x) => pill(x, hashColor(x))),
  ].filter(Boolean).join('');
  return `<div class="card ${t.done ? 'is-done' : ''}" draggable="true" data-task="${t.id}" data-action="edit">
    <div class="card-title">${esc(t.title)}</div>${meta ? `<div class="card-meta">${meta}</div>` : ''}</div>`;
}

function renderCalendar(w) {
  const month = w.month || today().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const start = ymd(new Date(y, m - 1, 1 - first.getDay())); // 日曜はじまり
  const weeks = Math.ceil((first.getDay() + new Date(y, m, 0).getDate()) / 7);
  const t0 = today();
  const list = rows(w);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  return `<div class="mcal">
    ${'日月火水木金土'.split('').map((d, i) => `<div class="mh ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('')}
    ${cells.map((d) => {
      const date = parseYmd(d);
      // 期間のあるタスク・予定は、含まれるすべての日に帯として出す(長いものを上に)
      const items = list.filter((t) => coversDay(t, d))
        .sort((a, b) => spanDays(b.date, b.endDate) - spanDays(a.date, a.endDate) || a.date.localeCompare(b.date));
      const events = state.events.filter((e) => coversDay(e, d));
      const part = (x) => (!x.endDate || x.endDate <= x.date ? '' : x.date === d ? 'span-start' : x.endDate === d ? 'span-end' : 'span-mid');
      return `<div class="mc ${date.getMonth() + 1 !== m ? 'other' : ''} ${d === t0 ? 'is-today' : ''}" data-drop-date="${d}">
        <div class="mc-head"><span class="dn">${date.getDate()}</span><button class="mc-add" data-mcadd="${d}" title="この日にタスク・予定を追加">＋</button></div>
        ${events.map((e) => `<div class="mc-ev ${part(e)}" title="Googleカレンダー">${e.allDay || e.date !== d ? '' : e.time + ' '}${esc(e.title)}</div>`).join('')}
        ${items.map((t) => `<div class="mc-item ${part(t)} ${t.done ? 'is-done' : ''} c-${optColor(state.schema.status, statusOf(t))}" draggable="true" data-task="${t.id}" data-action="edit" title="${esc(t.title)} ${esc(formatRange(t.date, t.endDate))}">${t.time && t.date === d ? `<b>${t.time}</b> ` : ''}${esc(t.title)}</div>`).join('')}
      </div>`;
    }).join('')}
  </div>`;
}

// ---------- ポップオーバー(セル編集など) ----------
const pop = document.createElement('div');
pop.className = 'pop';
pop.hidden = true;
document.body.appendChild(pop);
let popCtx = null;

export function openPop(anchor, ctx) {
  popCtx = ctx;
  drawPop();
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pw - 8)) + 'px';
  pop.style.top = (r.bottom + ph + 8 > innerHeight ? Math.max(8, r.top - ph - 4) : r.bottom + 4) + 'px';
  pop.querySelector('input:not([type=checkbox])')?.focus();
}
export function closePop() { pop.hidden = true; popCtx = null; }
export function drawPop() { pop.innerHTML = popCtx.html(); }

document.addEventListener('pointerdown', (e) => {
  if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('[data-cell],[data-col],[data-addprop]')) closePop();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { e.stopPropagation(); closePop(); } }, true);

const chipBtn = (act, value, label, on = false, extra = '') =>
  `<button class="pchip ${on ? 'on' : ''}" data-pact="${act}" data-pv="${esc(value)}" ${extra}>${label}</button>`;

/** セル編集のポップオーバー内容 */
function cellPop(task, col) {
  const t = () => state.tasks.find((x) => x.id === task.id);
  return {
    html() {
      const v = getVal(t(), col);
      switch (col.type) {
        case 'status':
          return `<div class="plist">${state.schema.status.map((o) => chipBtn('set', o.name, pill(o.name, o.color), v === o.name)).join('')}</div>
            <input data-pnew placeholder="ステータスを追加…" />`;
        case 'priority':
          return `<div class="plist">${PRI.map((o, i) => chipBtn('set', i, pill(o.name, o.color), (v || 0) === i)).join('')}</div>`;
        case 'select':
          return `<input data-pnew placeholder="選択肢を検索 / 作成…" /><div class="plist">${col.prop.options.map((o) => chipBtn('set', o.name, pill(o.name, o.color), v === o.name)).join('')}</div>${chipBtn('clear', '', 'クリア')}`;
        case 'multi': case 'tags': {
          const opts = col.type === 'tags' ? [...new Set(visibleTasks().flatMap((x) => x.tags))].map((n) => ({ name: n, color: hashColor(n) })) : col.prop.options;
          return `<input data-pnew placeholder="追加…(Enter)" /><div class="plist">${opts.map((o) => chipBtn('toggle', o.name, pill(o.name, o.color), (v || []).includes(o.name))).join('')}</div>`;
        }
        case 'date': {
          const t0 = today(), dow = new Date().getDay();
          const opts = [['今日', t0], ['明日', addDays(t0, 1)], ['明後日', addDays(t0, 2)], ['週末', addDays(t0, (6 - dow + 7) % 7)], ['来週', addDays(t0, (8 - dow) % 7 || 7)]];
          const cur = t();
          const len = v ? spanDays(v, cur.endDate) : 1;
          return `<div class="pop-title">開始日</div>
            <div class="plist row">${opts.map(([l, d]) => chipBtn('set', d, l, v === d)).join('')}${chipBtn('clear', '', 'なし')}</div>
            <input type="date" data-pinput value="${v || ''}" />
            <div class="pop-title">期間</div>
            <div class="plist row">${[[1, '1日だけ'], [2, '2日間'], [3, '3日間'], [5, '5日間'], [7, '1週間']].map(([n, l]) => chipBtn('span', n, l, len === n)).join('')}</div>
            <label class="pop-title">終了日<input type="date" data-pend value="${cur.endDate || ''}" min="${v || ''}" /></label>`;
        }
        case 'time':
          return `<div class="plist row">${['09:00', '10:00', '12:00', '13:00', '15:00', '17:00', '19:00'].map((x) => chipBtn('set', x, x, v === x)).join('')}${chipBtn('clear', '', '未定')}</div><input type="time" step="300" data-pinput value="${v || ''}" />`;
        case 'duration':
          return `<div class="stepper-row">${chipBtn('step', -5, '−5')}<b>${v ? formatDuration(v) : 'なし'}</b>${chipBtn('step', 5, '＋5')}</div>
            <div class="plist row">${[15, 30, 45, 60, 90, 120].map((x) => chipBtn('set', x, formatDuration(x), v === x)).join('')}${chipBtn('clear', '', 'なし')}</div>`;
        case 'number':
          return `<input type="number" data-pinput value="${v ?? ''}" placeholder="数値" />`;
        default:
          return `<input data-pinput value="${esc(v ?? '')}" placeholder="${col.type === 'url' ? 'https://…' : 'テキスト'}" />`;
      }
    },
    async act(action, value) {
      const cur = getVal(t(), col);
      if (col.type === 'priority') value = Number(value);
      if (col.type === 'duration' && action === 'set') value = Number(value);
      if (action === 'set') { await setVal(t(), col, value); closePop(); }
      else if (action === 'clear') { await setVal(t(), col, col.type === 'multi' || col.type === 'tags' ? [] : null); closePop(); }
      else if (action === 'span' || action === 'end') {
        // 期間: 日数ボタン or 終了日の直接指定
        const task = t();
        const start = task.date || today();
        let end = action === 'span' ? (Number(value) > 1 ? addDays(start, Number(value) - 1) : null) : value || null;
        if (end && end <= start) end = null;
        await updateTask(task.id, { date: start, endDate: end, ...(end ? {} : { endTime: null }) });
        drawPop();
      } else if (action === 'step') {
        const n = Math.max(0, Math.min(720, (cur || 0) + Number(value)));
        await setVal(t(), col, n || null); drawPop();
      } else if (action === 'toggle') {
        const list = cur || [];
        await setVal(t(), col, list.includes(value) ? list.filter((x) => x !== value) : [...list, value]); drawPop();
      }
    },
    async create(name) {
      if (col.type === 'status') { ensureOption(state.schema.status, name); await saveSchema(); return this.act('set', name); }
      if (col.type === 'select') { ensureOption(col.prop.options, name); await saveSchema(); return this.act('set', name); }
      if (col.type === 'multi') { ensureOption(col.prop.options, name); await saveSchema(); }
      const list = getVal(t(), col) || [];
      if (!list.includes(name)) await setVal(t(), col, [...list, name]);
      drawPop();
      pop.querySelector('[data-pnew]')?.focus();
    },
    async input(raw) {
      let v = raw;
      if (col.type === 'number') v = raw === '' ? null : Number(raw);
      else if (col.type === 'time' && raw) {
        const [h, m] = raw.split(':').map(Number);
        const total = Math.min(1435, Math.round((h * 60 + m) / 5) * 5);
        v = `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
      } else v = raw || null;
      await setVal(t(), col, v);
      closePop();
    },
  };
}

/** 見出しクリック: 並べ替え・名前変更・非表示・削除 */
function headerPop(w, col) {
  return {
    html: () => `${col.prop ? `<input data-prename value="${esc(col.name)}" />` : `<div class="pop-title">${esc(col.name)}</div>`}
      <div class="plist">
        ${chipBtn('sort', 1, '↑ 昇順で並べる')}${chipBtn('sort', -1, '↓ 降順で並べる')}
        ${col.key !== 'title' ? chipBtn('hide', '', '👁 非表示にする') : ''}
        ${col.prop ? chipBtn('delete', '', '🗑 プロパティを削除', false, 'style="color:var(--warn)"') : ''}
      </div>`,
    async act(action, value) {
      if (action === 'sort') { w.sort = { key: col.key, dir: Number(value) }; await saveLayout(); }
      else if (action === 'hide') { w.hidden = [...new Set([...(w.hidden || []), col.key])]; await saveLayout(); }
      else if (action === 'delete') {
        if (!confirm(`プロパティ「${col.name}」を削除しますか?(全タスクのこの値が見えなくなります)`)) return;
        await removeProp(col.prop.id);
      }
      closePop();
    },
    async rename(name) { if (name && col.prop) { col.prop.name = name; await saveSchema(); } closePop(); },
  };
}

/** ＋見出し: プロパティ追加と非表示の解除 */
function addPropPop(w) {
  return {
    html: () => `<div class="pop-title">プロパティを追加</div>
      <input data-propname placeholder="名前(例: プロジェクト)" />
      <div class="plist row">${PROP_TYPES.map(([k, l]) => chipBtn('add', k, `${ICON[k]} ${l}`)).join('')}</div>
      ${(w.hidden || []).length ? `<div class="pop-title">非表示中</div><div class="plist">${w.hidden.map((k) => { const c = colByKey(k); return c ? chipBtn('show', k, `👁 ${esc(c.name)} を表示`) : ''; }).join('')}</div>` : ''}`,
    async act(action, value) {
      if (action === 'add') {
        const name = pop.querySelector('[data-propname]').value.trim() || PROP_TYPES.find(([k]) => k === value)[1];
        await addProp(name, value);
        hooks.toast(`プロパティ「${name}」を追加`);
      } else if (action === 'show') { w.hidden = w.hidden.filter((k) => k !== value); await saveLayout(); }
      closePop();
    },
  };
}

pop.addEventListener('click', (e) => {
  const b = e.target.closest('[data-pact]');
  if (b && popCtx) popCtx.act(b.dataset.pact, b.dataset.pv);
});
pop.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || !popCtx) return;
  const el = e.target;
  e.preventDefault();
  if (el.matches('[data-pnew]')) {
    const name = el.value.trim();
    if (!name) return;
    // 既存の選択肢に一致すれば選ぶ、なければ作る
    popCtx.create(name);
  } else if (el.matches('[data-pinput]')) popCtx.input(el.value);
  else if (el.matches('[data-prename]')) popCtx.rename(el.value.trim());
  else if (el.matches('[data-propname]')) popCtx.act('add', 'text');
});
pop.addEventListener('input', (e) => {
  if (!e.target.matches('[data-pnew]')) return;
  const q = e.target.value.trim().toLowerCase();
  pop.querySelectorAll('.plist .pchip').forEach((b) => { b.hidden = q && !b.dataset.pv.toLowerCase().includes(q); });
});
pop.addEventListener('change', (e) => {
  if (e.target.matches('[data-pinput][type=date]')) popCtx?.input(e.target.value);
  if (e.target.matches('[data-pend]')) popCtx?.act('end', e.target.value);
});

// ---------- グリッド上のイベント ----------
const findW = (el) => state.layout.find((x) => x.id === el.closest('[data-db]')?.dataset.db);
const taskOfRow = (el) => state.tasks.find((t) => t.id === el.closest('[data-row]')?.dataset.row);

export function refreshDb(wid, focusSel) {
  const w = state.layout.find((x) => x.id === wid);
  const body = document.querySelector(`[data-db="${wid}"] .db-body`);
  if (!w || !body) return;
  body.innerHTML = renderDbBody(w);
  if (focusSel) body.querySelector(focusSel)?.focus();
}

export function initDatabase(grid, h) {
  hooks = h;

  grid.addEventListener('click', async (e) => {
    const dbEl = e.target.closest('[data-db]');
    if (!dbEl) return;
    const w = findW(dbEl);
    const t = e.target;

    if (t.closest('[data-dbview]')) { w.view = t.closest('[data-dbview]').dataset.dbview; return saveLayout(); }
    if (t.closest('[data-dbtoggle]')) { const k = t.closest('[data-dbtoggle]').dataset.dbtoggle; w[k] = !w[k]; return saveLayout(); }
    if (t.closest('[data-dbmonth]')) {
      const step = Number(t.closest('[data-dbmonth]').dataset.dbmonth);
      const [y, m] = (w.month || today().slice(0, 7)).split('-').map(Number);
      w.month = step === 0 ? today().slice(0, 7) : ymd(new Date(y, m - 1 + step, 1)).slice(0, 7);
      return saveLayout();
    }
    if (t.closest('[data-addprop]')) return openPop(t.closest('[data-addprop]'), addPropPop(w));
    const th = t.closest('th[data-col]');
    if (th) return openPop(th, headerPop(w, colByKey(th.dataset.col)));
    if (t.closest('[data-open]')) return hooks.openEditor(state.tasks.find((x) => x.id === t.closest('[data-open]').dataset.open));
    if (t.closest('[data-dbnew]')) return hooks.openNew({});
    if (t.closest('[data-lanenew]')) {
      const { col } = groupsFor(w);
      const v = t.closest('[data-lanenew]').dataset.lanenew;
      if (col.key === 'status') return hooks.openNew({ status: v });
      if (col.key === 'priority') return hooks.openNew({ priority: Number(v) });
      return hooks.openNew({ props: v ? { [col.prop.id]: v } : {} });
    }
    // カレンダー: 日付の空いている所 or ＋ をクリック → その日の新規タスク
    const mc = t.closest('.mc');
    if (mc && !t.closest('[data-task]')) return hooks.openNew({ date: mc.dataset.dropDate });
    const td = t.closest('td[data-cell]');
    if (!td || t.matches('a, input')) return;
    const task = taskOfRow(td);
    const col = colByKey(td.dataset.cell);
    if (col.type === 'title') {
      // タイトルはその場で書き換え
      if (td.querySelector('input')) return;
      td.innerHTML = `<input class="cell-input" value="${esc(task.title)}" data-title-input />`;
      const inp = td.querySelector('input');
      inp.focus(); inp.select();
      return;
    }
    if (col.type === 'checkbox') return;
    openPop(td, cellPop(task, col));
  });

  grid.addEventListener('change', (e) => {
    if (e.target.matches('[data-check]')) {
      const td = e.target.closest('td[data-cell]');
      setVal(taskOfRow(td), colByKey(td.dataset.cell), e.target.checked);
    } else if (e.target.matches('[data-dbgroup]')) {
      findW(e.target).groupBy = e.target.value;
      saveLayout();
    }
  });

  grid.addEventListener('input', (e) => {
    if (!e.target.matches('[data-dbq]')) return;
    const w = findW(e.target);
    w.q = e.target.value;
    refreshDb(w.id);
    clearTimeout(e.target._t);
    e.target._t = setTimeout(saveLayout.bind(null), 800);
  });

  grid.addEventListener('keydown', async (e) => {
    const el = e.target;
    if (e.isComposing || e.keyCode === 229) return;
    if (el.matches('[data-title-input]')) {
      if (e.key === 'Enter') { e.preventDefault(); el.blur(); }
      if (e.key === 'Escape') { el.dataset.cancel = '1'; el.blur(); }
      return;
    }
    if (e.key === 'Escape' && el.matches('[data-mcnew]')) return el.remove();
    if (e.key !== 'Enter') return;
    const w = el.closest('[data-db]') && findW(el);
    if (!w) return;
    const text = el.value.trim();
    if (!text) return;
    e.preventDefault();
    const parsed = parseQuickInput(text);
    if (el.matches('[data-newrow]')) {
      await addTask(parsed);
      refreshDb(w.id, '[data-newrow]');
    } else if (el.matches('[data-newcard]')) {
      const { col } = groupsFor(w);
      const v = el.dataset.newcard;
      if (col.key === 'status') parsed.status = v;
      else if (col.key === 'priority') parsed.priority = Number(v);
      else if (v) parsed.props = { [col.prop.id]: v };
      await addTask(parsed);
      refreshDb(w.id, `[data-newcard="${CSS.escape(v)}"]`);
    } else if (el.matches('[data-mcnew]')) {
      parsed.date = el.dataset.mcnew;
      await addTask(parsed);
      refreshDb(w.id);
    }
  });

  grid.addEventListener('focusout', (e) => {
    const el = e.target;
    if (el.matches('[data-title-input]')) {
      const task = taskOfRow(el);
      const v = el.value.trim();
      if (!el.dataset.cancel && v && v !== task.title) updateTask(task.id, { title: v });
      else refreshDb(findW(el).id);
    } else if (el.matches('[data-mcnew]') && !el.value.trim()) el.remove();
  });

  // ボード: カードを別の列へドラッグ → その値に変更
  grid.addEventListener('dragover', (e) => {
    const lane = e.target.closest('[data-lane]');
    if (!lane || !e.dataTransfer.types.includes('application/x-task')) return;
    e.preventDefault();
    grid.querySelectorAll('.lane.drop-hover').forEach((l) => l !== lane && l.classList.remove('drop-hover'));
    lane.classList.add('drop-hover');
  });
  grid.addEventListener('drop', (e) => {
    const lane = e.target.closest('[data-lane]');
    if (!lane) return;
    const id = e.dataTransfer.getData('application/x-task');
    const task = state.tasks.find((x) => x.id === id);
    if (!task) return;
    e.preventDefault();
    lane.classList.remove('drop-hover');
    const { col } = groupsFor(findW(lane));
    const v = lane.dataset.lane;
    setVal(task, col, col.key === 'priority' ? Number(v) : v || null);
  });
}
