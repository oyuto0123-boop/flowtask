// Googleカレンダー同期: オフライン中の変更は「同期待ち」として溜まり、
// オンラインに戻った瞬間に自動でカレンダーへ送られる。
import { state, notify, updateTask, purgeTask, saveEvents, pendingCount } from './store.js';
import { db } from './db.js';
import { addDays, today } from './parser.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const API = 'https://www.googleapis.com/calendar/v3';
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

let tokenClient = null;
let token = JSON.parse(localStorage.getItem('flowtask.token') || 'null');
let running = false;
let rerun = false;
let debounce;

const setStatus = (status, message = '') => {
  state.sync.status = status;
  state.sync.message = message;
  state.sync.connected = hasToken();
  notify();
};
const hasToken = () => token && token.exp > Date.now() + 60_000;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Googleのスクリプトを読み込めませんでした'));
    document.head.appendChild(s);
  });
}

function requestToken(prompt) {
  return new Promise((resolve, reject) => {
    tokenClient.callback = (resp) => {
      if (resp.error) return reject(new Error(resp.error));
      token = { value: resp.access_token, exp: Date.now() + Number(resp.expires_in) * 1000 };
      localStorage.setItem('flowtask.token', JSON.stringify(token));
      localStorage.setItem('flowtask.linked', '1');
      resolve();
    };
    tokenClient.error_callback = (err) => reject(new Error(err?.type || 'popup_failed'));
    tokenClient.requestAccessToken({ prompt });
  });
}

/** ユーザー操作(ボタン)から呼ぶ: Googleアカウントと連携 */
export async function connect() {
  if (!state.settings.clientId) { setStatus('no-config', '設定でOAuthクライアントIDを入力してください'); return; }
  if (!navigator.onLine) { setStatus('offline', 'オンライン時に連携できます'); return; }
  try {
    await ensureClient();
    await requestToken(localStorage.getItem('flowtask.linked') ? '' : 'consent');
    await runSync();
  } catch (e) {
    setStatus('error', '連携に失敗: ' + e.message);
  }
}

export function disconnect() {
  if (token && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(token.value, () => {});
  token = null;
  localStorage.removeItem('flowtask.token');
  localStorage.removeItem('flowtask.linked');
  setStatus('idle', '連携を解除しました');
}

async function ensureClient() {
  await loadGis();
  if (!tokenClient || tokenClient._cid !== state.settings.clientId) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: state.settings.clientId, scope: SCOPE, callback: () => {},
    });
    tokenClient._cid = state.settings.clientId;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token.value}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { token = null; localStorage.removeItem('flowtask.token'); throw Object.assign(new Error('認証切れ'), { auth: true }); }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.status === 204 ? null : res.json();
}

function toEvent(t) {
  const ev = {
    summary: (t.done ? '✓ ' : '') + t.title,
    description: [t.notes, t.tags.map((x) => '#' + x).join(' ')].filter(Boolean).join('\n\n'),
    extendedProperties: { private: { flowtaskId: t.id } },
  };
  const multi = t.endDate && t.endDate > t.date;
  if (multi && t.time && t.endTime) {
    // 期間+時刻: 「12/1 9:00 〜 12/3 18:00」の通しの予定
    const start = new Date(`${t.date}T${t.time}:00`);
    const end = new Date(`${t.endDate}T${t.endTime}:00`);
    ev.start = { dateTime: start.toISOString(), timeZone: TZ };
    ev.end = { dateTime: end.toISOString(), timeZone: TZ };
  } else if (multi) {
    // 期間のみ: 複数日の終日予定(Googleの終了日は「翌日」で指定する決まり)
    ev.start = { date: t.date };
    ev.end = { date: addDays(t.endDate, 1) };
  } else if (t.time) {
    const start = new Date(`${t.date}T${t.time}:00`);
    const end = new Date(start.getTime() + (t.duration || 30) * 60_000);
    ev.start = { dateTime: start.toISOString(), timeZone: TZ };
    ev.end = { dateTime: end.toISOString(), timeZone: TZ };
  } else {
    ev.start = { date: t.date };
    ev.end = { date: addDays(t.date, 1) };
  }
  return ev;
}

const cal = () => `/calendars/${encodeURIComponent(state.settings.calendarId || 'primary')}`;

async function pushTask(t) {
  const stamp = t.updatedAt;
  const markSynced = (patch = {}) => {
    const stillSame = t.updatedAt === stamp;
    return updateTask(t.id, { ...patch, syncState: stillSame ? (t.date ? 'synced' : 'local') : 'pending', syncedAt: Date.now() }, { fromRemote: true });
  };
  try {
    if (t.deleted || !t.date) {
      if (t.gcalEventId) {
        try { await api(`${cal()}/events/${t.gcalEventId}`, { method: 'DELETE' }); }
        catch (e) { if (e.status !== 404 && e.status !== 410) throw e; }
      }
      if (t.deleted) return purgeTask(t.id);
      return markSynced({ gcalEventId: null });
    }
    if (t.gcalEventId) {
      try {
        await api(`${cal()}/events/${t.gcalEventId}`, { method: 'PATCH', body: toEvent(t) });
        return markSynced();
      } catch (e) { if (e.status !== 404 && e.status !== 410) throw e; }
    }
    const created = await api(`${cal()}/events`, { method: 'POST', body: toEvent(t) });
    return markSynced({ gcalEventId: created.id });
  } catch (e) {
    if (e.auth) throw e;
    console.warn('push failed', t.title, e);
  }
}

async function pull() {
  const from = new Date(addDays(today(), -14) + 'T00:00:00').toISOString();
  const to = new Date(addDays(today(), 60) + 'T00:00:00').toISOString();
  const data = await api(`${cal()}/events?singleEvents=true&orderBy=startTime&maxResults=500&timeMin=${encodeURIComponent(from)}&timeMax=${encodeURIComponent(to)}`);
  const external = [];
  for (const ev of data.items || []) {
    if (ev.status === 'cancelled') continue;
    const allDay = Boolean(ev.start.date);
    const start = allDay ? null : new Date(ev.start.dateTime);
    const end = allDay ? null : new Date(ev.end.dateTime);
    const date = allDay ? ev.start.date : localYmd(start);
    const time = allDay ? null : hm(start);
    // 複数日にまたがる予定 → 期間(終了日)。終日予定の end.date は翌日なので1日戻す
    let endDate = allDay ? addDays(ev.end.date, -1) : localYmd(end);
    if (!allDay && hm(end) === '00:00' && endDate > date) endDate = addDays(endDate, -1);
    if (endDate <= date) endDate = null;
    const endTime = !allDay && endDate ? hm(end) : null;
    const ownId = ev.extendedProperties?.private?.flowtaskId;
    if (ownId) {
      // カレンダー側で日時やタイトルを動かした場合はタスクに反映(双方向)
      const t = state.tasks.find((x) => x.id === ownId);
      if (t && t.syncState === 'synced' && Date.parse(ev.updated) > (t.syncedAt || 0) + 3000) {
        await updateTask(t.id, {
          title: (ev.summary || t.title).replace(/^✓ /, ''),
          date, time: endDate && allDay ? t.time : time, endDate, endTime,
          duration: allDay || endDate ? t.duration : Math.round((end - start) / 60_000),
          syncedAt: Date.now(),
        }, { fromRemote: true });
      }
      continue;
    }
    external.push({
      id: ev.id, title: ev.summary || '(予定)', date, endDate, time, allDay,
      end: allDay ? null : hm(end), link: ev.htmlLink,
    });
  }
  await saveEvents(external);
}

const localYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export async function runSync() {
  if (running) { rerun = true; return; }
  if (!navigator.onLine) return setStatus('offline', `オフライン — ${pendingCount()}件が同期待ち`);
  if (!state.settings.clientId || !localStorage.getItem('flowtask.linked')) {
    return setStatus('idle', 'Googleカレンダー未連携(ローカルのみで動作中)');
  }
  if (!hasToken()) {
    // 自動でトークン再取得を試みる(ブラウザがポップアップを止めた場合はボタン操作が必要)
    try { await ensureClient(); await requestToken(''); }
    catch { return setStatus('needs-auth', '再接続ボタンを押すと同期を再開します'); }
  }
  running = true;
  setStatus('syncing', '同期中…');
  try {
    const queue = state.tasks.filter((t) => t.syncState === 'pending');
    for (const t of queue) await pushTask(t);
    await pull();
    state.sync.lastSync = Date.now();
    await db.put('kv', state.sync.lastSync, 'lastSync');
    const left = pendingCount();
    setStatus(left ? 'error' : 'ok', left ? `${left}件を送信できませんでした` : '同期済み');
  } catch (e) {
    if (e.auth) setStatus('needs-auth', '再接続ボタンを押すと同期を再開します');
    else setStatus('error', '同期エラー: ' + e.message);
  } finally {
    running = false;
    if (rerun) { rerun = false; runSync(); }
  }
}

/** 変更があったら少し待ってまとめて送る */
export function scheduleSync() {
  clearTimeout(debounce);
  if (!navigator.onLine) { setStatus('offline', `オフライン — ${pendingCount()}件が同期待ち`); return; }
  debounce = setTimeout(runSync, 1500);
}

export function initSync() {
  window.addEventListener('online', () => runSync());   // ← オンライン復帰の瞬間に連携起動
  window.addEventListener('offline', () => setStatus('offline', `オフライン — ${pendingCount()}件が同期待ち`));
  setInterval(() => navigator.onLine && runSync(), 5 * 60_000);
  runSync();
}
