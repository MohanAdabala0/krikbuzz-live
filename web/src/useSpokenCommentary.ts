import { useCallback, useEffect, useRef, useState } from 'react';
import type { BallEvent } from '../../shared/events.js';
import { interrupts, type Line, nextLine } from '../../shared/cricket/spoken.js';
import { isFree, say, twoVoices } from './speech.js';

const LOOK_AGAIN_MS = 250;

/**
 * Reads the match aloud in two voices. It always starts off, because browsers
 * allow sound only after a tap, and because nobody likes a page that starts talking.
 */
export function useSpokenCommentary(balls: BallEvent[]): [on: boolean, toggle: () => void] {
  const [on, setOn] = useState(false);
  const latest = useRef(balls);
  latest.current = balls;
  const now = useRef<Line | null>(null);

  const toggle = useCallback(() => {
    // Said inside the tap itself. iPhones refuse all later speech without this.
    if (!on) void say('Commentary on.', twoVoices().caller);
    setOn(!on);
  }, [on]);

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let timer: number | undefined;
    let before: Line | null = null;

    async function talk() {
      const line = isFree() ? nextLine(latest.current, before) : null;
      if (line) {
        before = now.current = line;
        // Read each time: some browsers load their voices late.
        await say(line.text, twoVoices()[line.voice]);
        now.current = null;
      }
      if (!stopped) timer = window.setTimeout(talk, line ? 0 : LOOK_AGAIN_MS);
    }
    void talk();
    return () => { stopped = true; clearTimeout(timer); speechSynthesis.cancel(); };
  }, [on]);

  useEffect(() => {
    if (on && now.current && interrupts(balls, now.current)) speechSynthesis.cancel();
  }, [on, balls]);

  return [on, toggle];
}
