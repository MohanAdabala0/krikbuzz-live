import { type Dispatch, type FormEvent, Fragment, type KeyboardEvent, type SetStateAction, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { hold, say } from '../speech.js';

const IDEAS = ['Summarize the match', 'Who is the top scorer?', 'What do they need to win?', 'Who took the most wickets?', 'What happened in the last over?'];

/** One question and its answer. The answer is null while we wait for it. */
export interface Exchange { id: number; question: string; answer: string | null; failed?: boolean }

/** Browsers name this feature differently, and some do not have it. */
interface Recognition {
  lang: string;
  /** Send words while the fan is still speaking, not only at the end. */
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionClass = new () => Recognition;
const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
const SpeechInput = w.SpeechRecognition ?? w.webkitSpeechRecognition;

export function Ask({ log, setLog }: { log: Exchange[]; setLog: Dispatch<SetStateAction<Exchange[]>> }) {
  const [question, setQuestion] = useState('');
  const [voiceNote, setVoiceNote] = useState<{ text: string; bad?: boolean } | null>(null);
  /** The words in the box were spoken, so read the answer aloud too. */
  const spoken = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const voiceButton = useRef<HTMLButtonElement>(null);
  const talk = useRef<HTMLDivElement>(null);
  const mic = useRef<Recognition | null>(null);
  /** Ends the silence that listening or answering asked the commentary for. */
  const release = useRef(() => {});
  const [listening, setListening] = useState(false);
  const wasListening = useRef(false);
  const busy = log.at(-1)?.answer === null;

  useEffect(() => () => { mic.current?.stop(); window.speechSynthesis?.cancel(); release.current(); }, []);

  // The newest words are at the bottom, as in any chat.
  useEffect(() => { talk.current?.scrollTo({ top: talk.current.scrollHeight }); }, [log]);

  // A long spoken question scrolls inside the box, so keep the newest words in view.
  // Not while the fan is correcting a word, or the box would jump away from it.
  useEffect(() => {
    if ((listening || wasListening.current) && box.current) box.current.scrollTop = box.current.scrollHeight;
    wasListening.current = listening;
  }, [question, listening]);

  async function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const id = Date.now();
    const aloud = spoken.current;
    forgetVoice();
    setQuestion('');
    setLog((l) => [...l, { id, question: q, answer: null }].slice(-20));
    const finish = (answer: string, failed = false) =>
      setLog((l) => l.map((x) => (x.id === id ? { ...x, answer, failed } : x)));
    try {
      const { answer } = await api.ask(q);
      finish(answer);
      if (aloud) {
        // Someone who asked by voice may not be looking at the screen, so answer the same way.
        release.current();
        release.current = hold();
        void say(answer).then(release.current);
      }
    } catch (e) {
      finish((e as Error).message, true);
    }
  }

  /** Stops listening, and makes sure that late words cannot refill the box. */
  function forgetVoice() {
    if (mic.current) {
      mic.current.onresult = mic.current.onend = mic.current.onerror = null;
      mic.current.stop();
      mic.current = null;
      release.current();
    }
    spoken.current = false;
    setListening(false);
    setVoiceNote(null);
  }

  function clear() {
    // Someone who spoke will most likely speak again, so do not open the keyboard on them.
    (spoken.current ? voiceButton.current : box.current)?.focus();
    forgetVoice();
    setQuestion('');
  }

  /** The box grows with a long question, but Enter still sends it. */
  function sendOnEnter(e: KeyboardEvent) {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void ask(question);
  }

  function listen() {
    if (!SpeechInput) return;
    if (mic.current) return mic.current.stop();
    forgetVoice();
    setQuestion('');
    const r = new SpeechInput();
    r.lang = 'en-IN';
    r.interimResults = true;
    // Only fill the box. The phone can mishear, so the fan checks the words and sends them.
    r.onresult = (e) => {
      spoken.current = true;
      setQuestion(Array.from(e.results, (part) => part[0]!.transcript).join('').slice(0, 300));
    };
    r.onend = () => {
      mic.current = null;
      release.current();
      setListening(false);
      if (spoken.current) setVoiceNote({ text: 'Is that right? Change any word, then tap Ask.' });
    };
    r.onerror = (e) => setVoiceNote({ bad: true, text: e.error === 'not-allowed'
      ? 'Allow the microphone in your browser to ask by voice.' : "We didn't catch that. Try again or type it." });
    // Stop talking before listening, or the phone hears itself.
    release.current();
    release.current = hold();
    mic.current = r;
    setVoiceNote({ text: 'Listening. Your words appear above as you speak.' });
    setListening(true);
    r.start();
  }

  return (
    <div className="ask">
      <div ref={talk} className="talk" role="log" aria-label="Your conversation" tabIndex={0}>
        <p className="reply">Ask me about this match. I answer only from its stored balls, and if they can't say, I tell you.</p>
        {log.map((x) => (
          <Fragment key={x.id}>
            <p className="asked"><span className="sr">You asked: </span>{x.question}</p>
            <p className={x.failed ? 'reply error' : 'reply'}>{x.answer ?? 'Checking the scorebook…'}</p>
          </Fragment>
        ))}
      </div>
      <ul className="ideas" aria-label="Example questions">
        {IDEAS.map((i) => <li key={i}><button onClick={() => { forgetVoice(); void ask(i); }} disabled={busy}>{i}</button></li>)}
      </ul>
      <div className="compose">
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(question); }}>
          <label className="sr" htmlFor="ask-text">Your question</label>
          <div className="box">
            <textarea ref={box} id="ask-text" rows={1} value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={sendOnEnter}
              maxLength={300} autoComplete="off" readOnly={listening} placeholder={listening ? 'Listening…' : 'Ask a question'} />
            {question && !listening && (
              <button type="button" className="clear" aria-label="Clear the question" onClick={clear}>×</button>
            )}
          </div>
          {SpeechInput && (
            <button ref={voiceButton} type="button" className="voice" aria-pressed={listening} onClick={listen}>{listening ? 'Stop' : 'Speak'}</button>
          )}
          <button className="primary" disabled={!question.trim() || busy}>Ask</button>
        </form>
        <p className={voiceNote?.bad ? 'voice-note error' : 'voice-note'} role="status">{voiceNote?.text}</p>
      </div>
    </div>
  );
}
