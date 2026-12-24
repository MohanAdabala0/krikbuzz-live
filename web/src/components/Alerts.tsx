import { useEffect, useState } from 'react';
import { alertsState, alertsUntil, turnOff, turnOn } from '../push.js';

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

/** Wicket alerts for the next hour. They always end by themselves, so nobody has to remember to stop them. */
export function Alerts() {
  const [state, setState] = useState(alertsState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const until = alertsUntil();

  useEffect(() => {
    if (state !== 'on' || !until) return;
    const timer = setTimeout(() => setState(alertsState()), until.getTime() - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [state, until?.getTime()]);

  async function change() {
    setBusy(true);
    setError('');
    try {
      await (state === 'on' ? turnOff() : turnOn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setState(alertsState());
      setBusy(false);
    }
  }

  if (state === 'unsupported') return null;
  return (
    <div className="alerts">
      <p>
        {state === 'needs-install' ? 'For wicket alerts on iPhone, tap Share, then Add to Home Screen, and open the app from there.'
          : state === 'blocked' ? 'Wicket alerts are blocked in your browser settings for this site.'
            : state === 'on' ? `Wicket alerts are on until ${time.format(until!)}.`
              : 'Going somewhere? Get an alert for every wicket in the next hour.'}
        {error && <span className="error" role="alert"> {error}</span>}
      </p>
      {(state === 'on' || state === 'off') && (
        <button onClick={() => void change()} disabled={busy}>{busy ? 'One moment' : state === 'on' ? 'Turn off' : 'Turn on'}</button>
      )}
    </div>
  );
}
