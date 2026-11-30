// アプリ状態: ローカル(IndexedDB)が常に正。同期は後から追いかける。
import { db, uid } from './db.js';

const listeners = new Set();
export const state = {
  tasks: [],      // 削除済み(tombstone)も含む
  events: [],     // Googleカレンダーから取り込んだ予定のキャッシュ
  layout: null,
  settings: { clientId: '', calendarId: 'primary' },
  schema: null,   // データベースのプロパティ定義(Notion風)
  sync: { status: 'idle', message: '', lastSync: null, connected: false },
};

// 初回はまっさら。好きなウィジェットを自分で置いていく
export const DEFAULT_LAYOUT = [];

// ---------- データベースのスキーマ ----------
export const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
export const DEFAULT_SCHEMA = {
  status: [
    { name: '未着手', color: 'gray' }, { name: '進行中', color: 'blue' }, { name: '完了', color: 'green' },
  ],
  props: [], // { id, name, type: text|number|select|multi|checkbox|url, options: [{name,color}] }
};
export const DONE_STATUS = '完了';
export const statusOf = (t) => t.status || (t.done ? DONE_STATUS : state.schema.status[0].name);

export async function saveSchema() { await db.put('kv', state.schema, 'schema'); notify(); }
export async function addProp(name, type) {
  const prop = { id: uid(), name, type, options: [] };
  state.schema.props.push(prop);
  await saveSchema();
  return prop;
}
export async function removeProp(id) {
  state.schema.props = state.schema.props.filter((p) => p.id !== id);
  await saveSchema();
}
/** セレクトの選択肢を(無ければ)作って返す */
export function ensureOption(list, name) {
  let opt = list.find((o) => o.name === name);
  if (!opt) { opt = { name, color: COLORS[(list.length + 1) % COLORS.length] }; list.push(opt); }
  return opt;
}

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function notify() { listeners.forEach((fn) => fn(state)); }

let onMutate = () => {};
export function setMutationHook(fn) { onMutate = fn; }

export async function load() {
  state.tasks = await db.all('tasks');
  state.events = await db.all('events');
  state.layout = (await db.get('kv', 'layout')) || structuredClone(DEFAULT_LAYOUT);
  state.settings = { ...state.settings, ...((await db.get('kv', 'settings')) || {}) };
  state.sync.lastSync = (await db.get('kv', 'lastSync')) || null;
  state.schema = (await db.get('kv', 'schema')) || structuredClone(DEFAULT_SCHEMA);
  notify();
}

export const visibleTasks = () => state.tasks.filter((t) => !t.deleted);

// カレンダーに載るべきタスク(日付あり) or 既に載っているタスクは同期待ちにする
const needsSync = (t) => Boolean(t.date || t.gcalEventId);

export async function addTask(fields) {
  const now = Date.now();
  const task = {
    id: uid(), title: fields.title || '(無題)', notes: fields.notes || '',
    tags: fields.tags || [], priority: fields.priority || 0,
    date: fields.date || null, time: fields.time || null, duration: fields.duration || null,
    endDate: fields.date && fields.endDate > fields.date ? fields.endDate : null,
    endTime: fields.date && fields.endDate > fields.date ? fields.endTime || null : null,
    status: fields.status || null, props: fields.props || {},
    done: fields.status === DONE_STATUS, deleted: false, createdAt: now, updatedAt: now,
    gcalEventId: null, syncState: 'local',
  };
  if (needsSync(task)) task.syncState = 'pending';
  state.tasks.push(task);
  await db.put('tasks', task);
  notify(); onMutate();
  return task;
}

export async function updateTask(id, patch, { fromRemote = false } = {}) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  // ステータスと完了チェックは連動させる
  if ('status' in patch && !('done' in patch)) {
    patch.done = patch.status === DONE_STATUS;
    patch.doneAt = patch.done ? task.doneAt || Date.now() : null;
  } else if ('done' in patch && !('status' in patch)) {
    patch.status = patch.done ? DONE_STATUS : (statusOf(task) === DONE_STATUS ? state.schema.status[0].name : statusOf(task));
  }
  if (patch.props) patch.props = { ...task.props, ...patch.props };
  Object.assign(task, patch);
  if (!fromRemote) {
    task.updatedAt = Date.now();
    if (needsSync(task)) task.syncState = 'pending';
  }
  await db.put('tasks', task);
  notify();
  if (!fromRemote) onMutate();
}

export async function deleteTask(id) {
  const task = state.tasks.find((t) => t.id === id);
  if (!task) return;
  if (task.gcalEventId) {
    // カレンダー側の削除が済むまで tombstone として残す
    await updateTask(id, { deleted: true });
  } else {
    state.tasks = state.tasks.filter((t) => t.id !== id);
    await db.del('tasks', id);
    notify();
  }
}

export async function purgeTask(id) {
  state.tasks = state.tasks.filter((t) => t.id !== id);
  await db.del('tasks', id);
}

export async function saveLayout() { await db.put('kv', state.layout, 'layout'); notify(); }
export async function saveSettings() { await db.put('kv', state.settings, 'settings'); notify(); }
export async function saveEvents(events) { state.events = events; await db.replaceAll('events', events); notify(); }

export const pendingCount = () => state.tasks.filter((t) => t.syncState === 'pending').length;
