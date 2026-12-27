import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '../../../shared/events.js';
import { api, type Session } from '../api.js';

interface Props {
  messages: ChatMessage[];
  userId: string | undefined;
  requireLogin: () => Promise<Session | null>;
}

export function Chat({ messages, userId, requireLogin }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);

  // Follow new messages only if the fan is already at the bottom, not reading older ones.
  useEffect(() => {
    if (atBottom.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [messages]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    const session = await requireLogin();
    if (!session) return;
    setSending(true);
    setError('');
    atBottom.current = true;
    try {
      await api.say(session.token, message);
      // Keep anything typed while this one was on its way.
      setText((now) => (now.trim() === message ? '' : now));
    } catch (e) {
      // The words stay in the box, ready to fix or resend.
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="chat">
      {messages.length === 0 && <p className="empty">No messages yet. Say hello and get the crowd going.</p>}
      <ol ref={list} tabIndex={0} aria-label="Messages" onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}>
        {messages.map((m) => (
          <li key={m.id} className={m.userId === userId ? 'mine' : ''}><b>{m.name}</b> <span>{m.text}</span></li>
        ))}
      </ol>
      <div className="compose">
        <form onSubmit={(e) => void submit(e)}>
          <label className="sr" htmlFor="chat-text">Message</label>
          <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off"
            placeholder="Cheer, groan, argue about the field" aria-describedby="chat-error" />
          <button className="primary" disabled={!text.trim() || sending}>{sending ? 'Sending' : 'Send'}</button>
        </form>
        <p id="chat-error" className="error" role="alert">{error}</p>
      </div>
    </div>
  );
}
