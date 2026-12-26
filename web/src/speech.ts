/** Everything that speaks aloud goes through here, so two parts of the app never talk over each other. */
export const canSpeak = 'speechSynthesis' in window;

export interface Tone { voice?: SpeechSynthesisVoice; pitch?: number; rate?: number }

/** Commentary stays silent while this is above 0, for example while the microphone is on. */
let holds = 0;
export const isFree = () => holds === 0 && !speechSynthesis.speaking && !speechSynthesis.pending;

/** Keeps the commentary silent until the returned function is called. */
export function hold(): () => void {
  let held = true;
  holds += 1;
  if (canSpeak) speechSynthesis.cancel();
  return () => { if (held) { held = false; holds -= 1; } };
}

/** Some browsers forget to stop, and some never say that they finished. */
const longest = (text: string) => 3_000 + text.length * 120;

/** Says one thing. The promise ends when it was said, cut off, or could not be said. */
export function say(text: string, { voice, pitch = 1, rate = 1 }: Tone = {}): Promise<void> {
  if (!canSpeak) return Promise.resolve();
  return new Promise((resolve) => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = voice?.lang ?? 'en-IN';
    if (voice) words.voice = voice;
    words.pitch = pitch;
    words.rate = rate;
    const timer = setTimeout(() => { speechSynthesis.cancel(); resolve(); }, longest(text));
    words.onend = words.onerror = () => { clearTimeout(timer); resolve(); };
    speechSynthesis.speak(words);
  });
}

/** Two different English voices if the device has them. Otherwise one voice, once higher and once lower. */
export function twoVoices(): { caller: Tone; expert: Tone } {
  const rank = (v: SpeechSynthesisVoice) => (/^en[-_]IN/i.test(v.lang) ? 0 : /^en[-_]GB/i.test(v.lang) ? 1 : 2);
  const [first, second] = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)).sort((a, b) => rank(a) - rank(b));
  if (first && second) return { caller: { voice: first, rate: 1.15 }, expert: { voice: second, rate: 1.1 } };
  const only = first ? { voice: first } : {};
  return { caller: { ...only, pitch: 1.2, rate: 1.15 }, expert: { ...only, pitch: 0.8, rate: 1.1 } };
}
