import { useCallback, useState } from 'react';
import type { Session } from './api.js';
import { load, save } from './saved.js';

/**
 * The logged-in fan. The token sits in localStorage because the contest's API
 * uses Bearer tokens. Our strict Content-Security-Policy is what keeps
 * injected scripts, which could steal it, from ever running.
 */
export function useSession() {
  const [session, setSession] = useState<Session | null>(() => load<Session>('session'));
  const change = useCallback((next: Session | null) => { save('session', next); setSession(next); }, []);
  return [session, change] as const;
}
