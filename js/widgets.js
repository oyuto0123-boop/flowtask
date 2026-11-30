// ダッシュボードのウィジェット定義
import { state, visibleTasks } from './store.js';
import { today, addDays, formatDate, formatRange, coversDay, parseYmd, formatDuration } from './parser.js';
import { renderDatabase } from './dbview.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const byWhen = (a, b) =>
  (a.date || '9999').localeCompare(b.date || '9999') ||
  (a.time || '99').localeCompare(b.time || '99') ||
  b.priority - a.priority || a.createdAt - b.createdAt;

const open = () => visibleTasks().filter((t) => !t.done);

export function taskItem(t, { showDate = true } = {}) {
  const overdue = t.date && (t.endDate || t.date) < today() && !t.done;
  const sync = t.syncState === 'pending' ? '<span class="sync-flag" title="同期待ち">⟳</span>'
    : t.syncState === 'synced' ? '<span class="sync-flag ok" title="Googleカレンダーと同期済み">✓</span>' : '';
  const meta = [
    showDate && t.date ? `<span class="${overdue ? 'overdue' : ''}">${formatRange(t.date, t.endDate)}</span>` : '',
    !showDate && t.endDate ? `<span class="span-tag">↔ ${formatRange(t.date, t.endDate)}</span>` : '',
    t.time || t.duration ? `<span>${t.time || ''}${t.time && t.duration ? '・' : ''}${t.duration ? formatDuration(t.duration) : ''}</span>` : '',
    ...t.tags.map((x) => `<span class="tag">#${esc(x)}</span>`),
  ].filter(Boolean).join('');
  return `<li class="task p${t.priority} ${t.done ? 'done' : ''}" draggable="true" data-task="${t.id}">
    <button class="check" data-action="toggle" aria-label="完了">${t.done ? '✓' : ''}</button>
    <div class="body" data-action="edit"><div class="title">${esc(t.title)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}</div>
    ${sync}
  </li>`;
}

const list = (tasks, opts, empty) =>
  tasks.length ? `<ul class="tasks">${tasks.map((t) => taskItem(t, opts)).join('')}</ul>` : `<p class="empty">${empty}</p>`;

export const WIDGETS = {
  database: {
    title: 'タスクDB', wide: true, w: 12, h: 4,
    render: (w) => renderDatabase(w),
  },
  capture: {
    title: 'クイック入力', minH: 1, static: true,
    mount(el) {
      el.innerHTML = `<form class="capture" data-capture>
        <div class="capture-row">
          <input name="q" autocomplete="off" placeholder="思いついたら即入力 — 例: 金曜 15:30 提案書レビュー 1時間 #仕事 !高   (n で入力 / v で音声)" />
          <button type="button" class="mic" data-voice title="音声で入力 (v)" aria-label="音声で入力">🎙</button>
        </div>
        <div class="preview" data-preview></div></form>`;
    },
  },
  today: {
    title: '今日', dropDate: () => today(),
    render() {
      const t = today();
      const tasks = open().filter((x) => x.date && x.date <= t).sort(byWhen);
      const doneToday = visibleTasks().filter((x) => x.done && x.doneAt && new Date(x.doneAt).toDateString() === new Date().toDateString());
      const events = state.events.filter((e) => coversDay(e, t));
      return eventsList(events) + list(tasks, { showDate: true }, '今日のタスクはありません 🎉') +
        (doneToday.length ? `<details class="done-box"><summary>完了 ${doneToday.length}</summary>${list(doneToday, {}, '')}</details>` : '');
    },
  },
  inbox: {
    title: 'インボックス(日付なし)', dropDate: () => null,
    render: () => list(open().filter((x) => !x.date).sort(byWhen), {}, '空っぽです'),
  },
  upcoming: {
    title: 'これから(7日)',
    render() {
      const t = today(), end = addDays(t, 7);
      return list(open().filter((x) => x.date && x.date > t && x.date <= end).sort(byWhen), {}, '予定なし');
    },
  },
  week: {
    title: '週間ボード', wide: true,
    render() {
      const t = today();
      const days = Array.from({ length: 7 }, (_, i) => addDays(t, i));
      return `<div class="week">${days.map((d) => {
        const date = parseYmd(d);
        const tasks = visibleTasks().filter((x) => coversDay(x, d)).sort(byWhen);
        const events = state.events.filter((e) => coversDay(e, d));
        const wd = date.getDay();
        return `<section class="day ${d === t ? 'is-today' : ''} ${wd === 0 ? 'sun' : wd === 6 ? 'sat' : ''}" data-drop-date="${d}">
          <h4>${date.getMonth() + 1}/${date.getDate()} <small>${'日月火水木金土'[wd]}</small></h4>
          ${eventsList(events)}<ul class="tasks compact">${tasks.map((x) => taskItem(x, { showDate: false })).join('')}</ul>
        </section>`;
      }).join('')}</div>`;
    },
  },
  tag: {
    title: (cfg) => `#${cfg.tag || 'タグ'}`,
    render: (cfg) => list(open().filter((x) => x.tags.includes(cfg.tag)).sort(byWhen), {}, `#${esc(cfg.tag)} のタスクはありません`),
  },
  priority: {
    title: '重要(優先度 高)',
    render: () => list(open().filter((x) => x.priority >= 3).sort(byWhen), {}, '重要タスクはありません'),
  },
  stats: {
    title: 'ふりかえり',
    render() {
      const all = visibleTasks();
      const t = today();
      const overdue = all.filter((x) => !x.done && x.date && (x.endDate || x.date) < t).length;
      const pending = state.tasks.filter((x) => x.syncState === 'pending').length;
      const days = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
      const counts = days.map((d) => all.filter((x) => x.done && x.doneAt && ymdOf(x.doneAt) === d).length);
      const max = Math.max(1, ...counts);
      return `<div class="stats">
        <div class="kpis">
          <div><b>${all.filter((x) => !x.done).length}</b><span>未完了</span></div>
          <div class="${overdue ? 'warn' : ''}"><b>${overdue}</b><span>期限切れ</span></div>
          <div><b>${pending}</b><span>同期待ち</span></div>
        </div>
        <div class="bars" aria-label="直近7日の完了数">${counts.map((c, i) => `<div class="bar" title="${formatDate(days[i])}: ${c}件"><i style="height:${(c / max) * 100}%"></i><span>${'日月火水木金土'[parseYmd(days[i]).getDay()]}</span></div>`).join('')}</div>
      </div>`;
    },
  },
  calendar: {
    title: 'Google予定(今後)',
    render() {
      const t = today();
      const ev = state.events.filter((e) => (e.endDate || e.date) >= t).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''))).slice(0, 30);
      if (!ev.length) return `<p class="empty">${state.sync.connected || localStorage.getItem('flowtask.linked') ? '予定はありません' : '設定からGoogleカレンダーと連携すると表示されます'}</p>`;
      return `<ul class="events">${ev.map((e) => `<li><span class="when">${formatRange(e.date, e.endDate)} ${e.allDay ? '終日' : e.time}</span>${esc(e.title)}</li>`).join('')}</ul>`;
    },
  },
};

const ymdOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function eventsList(events) {
  if (!events.length) return '';
  return `<ul class="events">${events.sort((a, b) => (a.time || '').localeCompare(b.time || ''))
    .map((e) => `<li title="Googleカレンダーの予定"><span class="when">${e.allDay ? '終日' : `${e.time}–${e.end}`}</span>${esc(e.title)}</li>`).join('')}</ul>`;
}

export const widgetTitle = (w) => {
  const def = WIDGETS[w.type];
  return typeof def.title === 'function' ? def.title(w) : def.title;
};

export const PRESETS = {
  標準: [
    { type: 'capture', w: 12, h: 1 }, { type: 'today', w: 4, h: 3 }, { type: 'week', w: 8, h: 3 },
    { type: 'inbox', w: 4, h: 2 }, { type: 'upcoming', w: 4, h: 2 }, { type: 'stats', w: 4, h: 2 },
  ],
  集中: [
    { type: 'capture', w: 12, h: 1 }, { type: 'today', w: 8, h: 5 }, { type: 'priority', w: 4, h: 5 },
  ],
  データベース: [
    { type: 'capture', w: 12, h: 1 }, { type: 'database', view: 'table', w: 12, h: 4 },
    { type: 'database', view: 'board', w: 7, h: 4 }, { type: 'database', view: 'calendar', w: 5, h: 4 },
  ],
  計画: [
    { type: 'capture', w: 12, h: 1 }, { type: 'week', w: 12, h: 3 }, { type: 'inbox', w: 6, h: 3 }, { type: 'calendar', w: 6, h: 3 },
  ],
};
