import { useEffect, useState } from 'react';
import { alertsState, alertsUntil, installed, onPermissionChange, showsWhileOpen, stillWanted, turnOff, turnOn } from '../push.js';

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

/** Wicket alerts for the next hour. They always end by themselves, so nobody has to remember to stop them. */
export function Alerts() {
  const [state, setState] = useState(alertsState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [undecided, setUndecided] = useState(false);
  const until = alertsUntil();

  useEffect(() => {
    if (state !== 'on' || !until) return;
    const timer = setTimeout(() => setState(alertsState()), until.getTime() - Date.now() + 500);
    return () => clearTimeout(timer);
  }, [state, until?.getTime()]);

  async function change(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    setUndecided(false);
    try {
      setUndecided(await work() === false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setState(alertsState());
      setBusy(false);
    }
  }

  // Once the browser allows alerts, finish the job without asking for a second tap.
  useEffect(() => {
    const finish = () => {
      setState(alertsState());
      if (alertsState() === 'off' && Notification.permission === 'granted' && stillWanted()) void change(turnOn);
    };
    if (alertsState() !== 'unsupported' && alertsState() !== 'needs-install') finish();
    return onPermissionChange(finish);
  }, []);

  if (state === 'unsupported') return null;
  return (
    <div className="alerts">
      <p>
        {state === 'needs-install' ? 'For wicket alerts on iPhone, tap Share, then Add to Home Screen, and open the app from there.'
          : state === 'blocked' ? 'Your browser is blocking wicket alerts. To allow them:'
            : busy && state === 'off' ? 'If your browser asks, choose Allow.'
              : undecided ? 'Your browser has not allowed alerts yet. Tap Turn on again, or:'
                : state === 'on' ? `Wicket alerts are on until ${time.format(until!)}.${showsWhileOpen ? '' : ' They come when this page is not on screen.'}`
                  : 'Going somewhere? Get an alert for every wicket in the next hour.'}
        {error && <span className="error" role="alert"> {error}</span>}
      </p>
      {(state === 'on' || state === 'off') && (
        <button onClick={() => void change(state === 'on' ? turnOff : turnOn)} disabled={busy}>{busy ? 'One moment' : state === 'on' ? 'Turn off' : 'Turn on'}</button>
      )}
      {(state === 'blocked' || (undecided && !busy)) && (
        <ol>{steps().map((s) => <li key={s}>{s}</li>)}</ol>
      )}
    </div>
  );
}

/** A site may not open the browser's settings itself, so give the shortest way there. */
function steps(): string[] {
  const end = 'Come back here. Alerts start by themselves.';
  if (installed()) return ['Hold the Krikbuzz icon and open App info.', 'Turn on Notifications.', end];
  if (/Android/.test(navigator.userAgent)) {
    return ['Tap the small icon to the left of the web address.', 'Tap Permissions, then turn on Notifications.', end];
  }
  return ['Click the small icon to the left of the web address.', 'Turn on Notifications.', end];
}
