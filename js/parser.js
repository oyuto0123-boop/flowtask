// 思考スピード入力: 1行の自然な日本語(タイプ入力・音声入力どちらも)からタスクを組み立てる
// 例) 「明日15時 企画会議 1時間 #仕事 !高」「金曜 請求書送る #経理」
//     音声) 「明日の午後3時から4時まで企画会議 タグ仕事」「来週水曜10時にデザインレビュー一時間半」

export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => ymd(new Date());
export const addDays = (dateStr, n) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return ymd(new Date(y, m - 1, d + n));
};
export const parseYmd = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** 所要時間は5分単位に丸める */
export const roundDuration = (min) => (min ? Math.max(5, Math.round(min / 5) * 5) : null);
export const formatDuration = (min) => {
  if (!min) return '';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}時間${m ? m + '分' : ''}` : `${m}分`;
};

const WEEKDAYS = { 日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6 };
const PRIORITY = { 高: 3, 中: 2, 低: 1, '3': 3, '2': 2, '1': 1, '!': 3 };
const KANJI = { 〇: 0, 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const MARK = '\u0000'; // 取り除いた語の位置(前後の助詞を掃除するため)

const kanjiToNum = (s) => {
  let n = 0, cur = 0;
  for (const c of s) {
    if (c === '十') { n += (cur || 1) * 10; cur = 0; } else cur = KANJI[c];
  }
  return n + cur;
};

function normalize(s) {
  return s
    .replace(/[０-９：！＃]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[　]/g, ' ')
    // 音声入力の漢数字 → 数字 (単位が続くときだけ。「一緒」などは変えない)
    .replace(/[〇零一二三四五六七八九十]+(?=時|分|日|月|週|ヶ月|か月)/g, kanjiToNum);
}

// 時刻トークン: 15:30 / 15時 / 15時半 / 15時30分 / 午後3時
const T = '(午前|午後)?(\\d{1,2})(?::(\\d{2})|時(?!間)(?:(\\d{1,2})分|(半))?)';
const timeOf = (ap, h, colonM, m, half) => toTime(ap, h, colonM ?? (half ? 30 : m || 0));

export function parseQuickInput(input, now = new Date()) {
  let text = ' ' + normalize(input.trim()) + ' ';
  const result = { title: '', date: null, time: null, duration: null, tags: [], priority: 0 };
  const base = ymd(now);
  const take = (re, fn) => {
    text = text.replace(re, (...m) => { fn(...m); return MARK; });
  };

  // タグ / 優先度
  take(/#([^\s#!]+)/g, (_, t) => result.tags.push(t));
  take(/タグ(?:は)?\s*([^\s、。]+?)[。、\s]*(?=\s*$)/, (_, t) => result.tags.push(t)); // 音声:「…タグ仕事」
  take(/!(高|中|低|[123!])/g, (_, p) => { result.priority = PRIORITY[p] || 3; });
  take(/優先度(?:は)?(高|中|低)(?:め|い)?/, (_, p) => { result.priority = PRIORITY[p]; });
  take(/至急/, () => { result.priority = 3; });

  // 日付
  take(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/, (_, y, m, d) => { result.date = `${y}-${pad(m)}-${pad(d)}`; });
  if (!result.date) take(/(?<![\d:])(\d{1,2})[/月](\d{1,2})(?:日|(?![\d:]))/, (_, m, d) => {
    let y = now.getFullYear();
    if (`${y}-${pad(m)}-${pad(d)}` < base) y += 1; // 過ぎた日付は来年扱い
    result.date = `${y}-${pad(m)}-${pad(d)}`;
  });
  if (!result.date) take(/(今日|きょう|明日|あした|あす|明後日|あさって)/, (_, w) => {
    const off = { 今日: 0, きょう: 0, 明日: 1, あした: 1, あす: 1, 明後日: 2, あさって: 2 }[w];
    result.date = addDays(base, off);
  });
  if (!result.date) take(/(来週|今週)?の?([日月火水木金土])曜日?/, (_, wk, w) => {
    const target = WEEKDAYS[w];
    if (wk === '来週') {
      const toNextMon = (8 - now.getDay()) % 7 || 7; // 週は月曜始まり
      result.date = addDays(base, toNextMon + ((target + 6) % 7));
    } else {
      let diff = (target - now.getDay() + 7) % 7;
      if (diff === 0 && !wk) diff = 7;
      result.date = addDays(base, diff);
    }
  });
  if (!result.date) take(/(\d+)日後/, (_, n) => { result.date = addDays(base, Number(n)); });
  if (!result.date) take(/来週/, () => { result.date = addDays(base, 7); });

  // 時間帯「15時から16時半まで」「10:00-11:30」→ 開始時刻 + 所要時間
  take(new RegExp(`${T}\\s*(?:から|〜|～|~|-|ー)\\s*${T}(?:まで)?`), (_, a1, h1, c1, m1, f1, a2, h2, c2, m2, f2) => {
    const s = timeOf(a1, h1, c1, m1, f1);
    // 「午後3時から5時」の終了側は午後を引き継ぐ
    const e = timeOf(a2 || (a1 === '午後' ? '午後' : undefined), h2, c2, m2, f2);
    if (!s || !e) return;
    result.time = s;
    const diff = toMin(e) - toMin(s);
    if (diff > 0) result.duration = diff;
  });

  // 所要時間(「1時間」を「1時」と誤読しないよう時刻より先に)
  take(/(\d+(?:\.\d+)?)\s*(?:時間|h)(半)?(?![a-z])/i, (_, n, half) => {
    result.duration = (result.duration || 0) + Math.round(Number(n) * 60) + (half ? 30 : 0);
  });

  // 時刻
  if (!result.time) take(new RegExp(T), (_, ap, h, c, m, half) => { result.time = timeOf(ap, h, c, m, half); });

  take(/(\d+)\s*(?:分|m|min)(?:間)?(?![a-z])/i, (_, n) => { result.duration = (result.duration || 0) + Number(n); });

  result.duration = roundDuration(result.duration);
  if (result.time && !result.date) result.date = base;

  // 取り除いた語の直後の助詞(「明日の」「15時に」「から」)や句読点を掃除
  result.title = text
    .replace(new RegExp(`${MARK}(?:には|から|まで|に|の|で|を|は|、|。)*`, 'g'), ' ')
    .replace(/[\s、。]+/g, ' ')
    .trim()
    .replace(/(?:を|に|で)$/, '')
    .trim();
  return result;
}

const toMin = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };

function toTime(ap, h, m) {
  let hour = Number(h);
  if (ap === '午後' && hour < 12) hour += 12;
  if (ap === '午前' && hour === 12) hour = 0;
  if (hour > 23 || Number(m) > 59) return null;
  return `${pad(hour)}:${pad(Number(m))}`;
}

export function formatDate(dateStr) {
  if (!dateStr) return '';
  const t = today();
  if (dateStr === t) return '今日';
  if (dateStr === addDays(t, 1)) return '明日';
  if (dateStr === addDays(t, -1)) return '昨日';
  const d = parseYmd(dateStr);
  return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
}
