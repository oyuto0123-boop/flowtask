// 音声入力: しゃべった1文をそのままタスクにする(Web Speech API)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceSupported = Boolean(SR);

let rec = null;
export const isListening = () => Boolean(rec);

const ERRORS = {
  'not-allowed': 'マイクの使用が許可されていません(アドレスバーの🔒から許可してください)',
  'service-not-allowed': 'このブラウザでは音声入力が使えません',
  'no-speech': '声が聞き取れませんでした',
  'audio-capture': 'マイクが見つかりません',
  network: '音声認識にはネット接続が必要です(オフライン中はキーボード入力をどうぞ)',
};

/**
 * 1回分の発話を聞き取る。もう一度呼ぶと停止。
 * onInterim(text): 話している途中の文字 / onFinal(text): 確定した文 / onEnd(): 終了 / onError(msg)
 */
export function listen({ onInterim, onFinal, onEnd, onError }) {
  if (rec) { rec.stop(); return; }
  if (!SR) { onError('このブラウザは音声入力に対応していません(Chrome / Edge をお使いください)'); return; }
  rec = new SR();
  rec.lang = 'ja-JP';
  rec.interimResults = true;
  rec.continuous = false;
  // 端末内で認識できるブラウザならオフラインでも動かす
  if (!navigator.onLine && 'processLocally' in rec) rec.processLocally = true;

  let finalText = '';
  rec.onresult = (e) => {
    let interim = '';
    finalText = '';
    for (const r of e.results) (r.isFinal ? (finalText += r[0].transcript) : (interim += r[0].transcript));
    onInterim(finalText + interim);
  };
  rec.onerror = (e) => { if (e.error !== 'aborted') onError(ERRORS[e.error] || `音声入力エラー: ${e.error}`); };
  rec.onend = () => {
    rec = null;
    onEnd();
    if (finalText.trim()) onFinal(finalText.trim());
  };
  try { rec.start(); } catch (err) { rec = null; onEnd(); onError(err.message); }
}
