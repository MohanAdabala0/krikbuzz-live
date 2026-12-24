import { type FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const IDEAS = ['Who is the top scorer?', 'What do they need to win?', 'Who took the most wickets?', 'What happened in the last over?'];

interface Exchange { id: number; question: string; answer: string | null; failed?: boolean }

/** Browsers name this feature differently, and some do not have it. */
interface Recognition {
  lang: string;
  onresult: ((e: { results: { [i: number]: { [i: number]: { transcript: string } } } }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionClass = new () => Recognition;
const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const SpeechInput = w.SpeechRecognition ?? w.webkitSpeechRecognition;

/** Someone who asked by voice may not be looking at the screen, so answer the same way. */
function say(answer: string) {
  if (!('speechSynthesis' in window)) return;
  const words = new SpeechSynthesisUtterance(answer);
  words.lang = 'en-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(words);
}

export function Ask() {
  const [question, setQuestion] = useState('');
  const [log, setLog] = useState<Exchange[]>([]);
  const [voiceNote, setVoiceNote] = useState('');
  const mic = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const busy = log[0]?.answer === null;

  useEffect(() => () => { mic.current?.stop(); window.speechSynthesis?.cancel(); }, []);

  async function ask(text: string, aloud = false) {
    const q = text.trim();
    if (!q || busy) return;
    const id = Date.now();
    setQuestion('');
    setLog((l) => [{ id, question: q, answer: null }, ...l].slice(0, 20));
    const finish = (answer: string, failed = false) =>
      setLog((l) => l.map((x) => (x.id === id ? { ...x, answer, failed } : x)));
    try {
      const { answer } = await api.ask(q);
      finish(answer);
      if (aloud) say(answer);
    } catch (e) {
      finish((e as Error).message, true);
    }
  }

  function listen() {
    if (!SpeechInput) return;
    if (mic.current) return mic.current.stop();
    const r = new SpeechInput();
    r.lang = 'en-IN';
    r.onresult = (e) => void ask(e.results[0]![0]!.transcript, true);
    r.onend = () => { mic.current = null; setListening(false); };
    r.onerror = (e) => setVoiceNote(e.error === 'not-allowed'
      ? 'Allow the microphone in your browser to ask by voice.' : "We didn't catch that. Try again or type it.");
    // Stop talking before listening, or the phone hears itself.
    window.speechSynthesis?.cancel();
    mic.current = r;
    setVoiceNote('');
    setListening(true);
    r.start();
  }

  return (
    <div className="ask">
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(question); }}>
        <label className="sr" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300}
          autoComplete="off" placeholder="Ask about this match" />
        {SpeechInput && (
          <button type="button" className="voice" aria-pressed={listening} onClick={listen}>{listening ? 'Listening' : 'Speak'}</button>
        )}
        <button className="primary" disabled={!question.trim() || busy}>Ask</button>
      </form>
      <p className="error" role="alert">{voiceNote}</p>
      <ul className="ideas" aria-label="Example questions">
        {IDEAS.map((i) => <li key={i}><button onClick={() => void ask(i)} disabled={busy}>{i}</button></li>)}
      </ul>
      <div aria-live="polite">
        {log.length === 0 && <p className="empty">Answers come only from this match's stored balls. If the data can't say, we tell you.</p>}
        {log.map((x) => (
          <article key={x.id}><h3>{x.question}</h3><p className={x.failed ? 'error' : ''}>{x.answer ?? 'Checking the scorebook…'}</p></article>
        ))}
      </div>
    </div>
  );
}
