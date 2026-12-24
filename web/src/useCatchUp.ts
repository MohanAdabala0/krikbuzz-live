import { useCallback, useEffect, useRef, useState } from 'react';
import type { CatchUp } from '../../shared/events.js';
import { api } from './api.js';
import { load, save } from './saved.js';

/** Missing two overs is worth a summary. Less than that is still on the screen. */
const WORTH_IT = 12;

/** Remembers the last ball this fan really saw, and explains what happened since when they come back. */
export function useCatchUp(lastSeq: number, live: boolean) {
  const [news, setNews] = useState<CatchUp | null>(null);
  const seen = useRef(load<number>('seen'));
  const away = useRef(true);

  const comeBack = useCallback(async () => {
    const since = seen.current;
    away.current = false;
    if (since === null) return;
    try {
      const c = await api.catchUp(since);
      if (c.balls >= WORTH_IT) setNews(c);
    } catch { /* a nice extra, never worth an error message */ }
  }, []);

  useEffect(() => {
    const visible = document.visibilityState === 'visible';
    if (!visible || !live) return;
    // The first ball after being away: ask before forgetting where they left.
    if (away.current) void comeBack();
    seen.current = lastSeq;
    save('seen', lastSeq);
  }, [lastSeq, live, comeBack]);

  useEffect(() => {
    const change = () => {
      if (document.visibilityState === 'hidden') away.current = true;
      else if (away.current && live) void comeBack();
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, [live, comeBack]);

  return [news, useCallback(() => setNews(null), [])] as const;
}
