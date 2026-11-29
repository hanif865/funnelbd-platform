import { useEffect, useRef, useState } from 'react';

// Browser speech-to-text (Chrome, Edge, Android, Safari). Audio is processed
// by the browser's speech service; nothing goes through our server.
const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const LANG_KEY = 'fbd_voice_lang';

/**
 * A textarea with a 🎤 button: speak and the words are typed into the box
 * (appended to what's already there). Bangla by default, English switchable.
 */
export default function VoiceTextarea({ value, onChange, rows = 3, placeholder, disabled, autoFocus }) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const [lang, setLang] = useState(() => { try { return localStorage.getItem(LANG_KEY) || 'bn-BD'; } catch { return 'bn-BD'; } });
  const recRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => () => { try { recRef.current?.abort(); } catch { /* ignore */ } }, []);

  function start() {
    if (!SR) return;
    setError('');
    const rec = new SR();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let finalText = '';
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t; else live += t;
      }
      if (finalText.trim()) {
        const cur = valueRef.current || '';
        onChange((cur && !/\s$/.test(cur) ? cur + ' ' : cur) + finalText.trim());
      }
      setInterim(live);
    };
    rec.onerror = (e) => {
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Microphone blocked — allow it in the browser (🔒 in the address bar).'
          : e.error === 'no-speech' ? 'Didn’t hear anything — try again.'
          : e.error === 'network' ? 'Voice typing needs an internet connection.'
          : 'Voice typing stopped (' + e.error + ').'
      );
    };
    rec.onend = () => { setListening(false); setInterim(''); };
    recRef.current = rec;
    try { rec.start(); setListening(true); } catch { setListening(false); }
  }

  function stop() {
    try { recRef.current?.stop(); } catch { /* ignore */ }
  }

  function switchLang() {
    const next = lang === 'bn-BD' ? 'en-US' : 'bn-BD';
    setLang(next);
    try { localStorage.setItem(LANG_KEY, next); } catch { /* ignore */ }
    if (listening) { stop(); }
  }

  return (
    <div className={'voice-ta' + (listening ? ' is-listening' : '')}>
      <textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus} />
      <div className="voice-ta-bar">
        <button
          type="button"
          className={'voice-mic' + (listening ? ' on' : '')}
          onClick={listening ? stop : start}
          disabled={!SR || disabled}
          title={SR ? (listening ? 'Stop' : 'Speak instead of typing') : 'Voice typing works in Chrome, Edge and on Android/iPhone browsers'}
        >
          {listening ? '⏹ Stop' : '🎤 Speak'}
        </button>
        <button type="button" className="voice-lang" onClick={switchLang} disabled={!SR || disabled} title="Language you will speak">
          {lang === 'bn-BD' ? 'বাংলা' : 'English'}
        </button>
        {listening && <span className="voice-live">{interim || 'Listening…'}</span>}
        {!SR && <span className="voice-note">Voice typing: use Chrome / Edge</span>}
      </div>
      {error && <div className="voice-err">{error}</div>}
    </div>
  );
}
