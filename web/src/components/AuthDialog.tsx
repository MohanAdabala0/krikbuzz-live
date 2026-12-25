import { type FormEvent, useState } from 'react';
import { api, type Session } from '../api.js';
import { Dialog } from './Dialog.js';

interface Props {
  /** Someone who tapped "Log in" sees that form first. Someone stopped halfway through joining in is probably new. */
  startAsNew: boolean;
  /** What the fan was doing, so the form does not feel like a dead end. */
  reason: string;
  onClose: () => void;
  onDone: (session: Session) => void;
}

export function AuthDialog({ startAsNew, reason, onClose, onDone }: Props) {
  const [isNew, setIsNew] = useState(startAsNew);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    setBusy(true);
    setError('');
    try {
      const login = { email: field('email'), password: field('password') };
      onDone(await (isNew ? api.signup({ ...login, name: field('name') }) : api.login(login)));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title={isNew ? 'Create your account' : 'Log in'} onClose={onClose}>
      <p className="why">{reason || 'Anyone can watch and ask questions. An account lets you pick runs, chat and join leagues.'}</p>
      <form className="auth" onSubmit={(e) => void submit(e)}>
        {isNew && <label>Name other fans will see<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={isNew ? 8 : 1} maxLength={128}
          autoComplete={isNew ? 'new-password' : 'current-password'} /></label>
        {isNew && <p className="hint">At least 8 characters.</p>}
        <p className="error" role="alert">{error}</p>
        <button className="primary" disabled={busy}>{isNew ? 'Create account' : 'Log in'}</button>
      </form>
      <p className="swap">
        {isNew ? 'Already have an account?' : 'New here?'}{' '}
        <button className="link" onClick={() => { setIsNew(!isNew); setError(''); }}>{isNew ? 'Log in' : 'Create an account'}</button>
      </p>
    </Dialog>
  );
}
