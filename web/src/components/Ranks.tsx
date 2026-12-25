import { type FormEvent, useCallback, useEffect, useState } from 'react';
import type { LeaderboardRow } from '../../../shared/events.js';
import { api, type League, type MyPrediction, type Session } from '../api.js';
import { Leaderboard } from './Leaderboard.js';
import { MyPicks } from './MyPicks.js';

interface Props {
  rows: LeaderboardRow[];
  mine: MyPrediction[];
  /** The number of the game on screen, to tell its picks from older ones. */
  game: number;
  startOnPicks: boolean;
  session: Session | null;
  requireLogin: () => Promise<Session | null>;
}

/** A code from an invite link such as /#join=ABCD2345. The part after # is never sent to the server. */
export const inviteCode = (): string | null => /^#join=([\w-]{8,12})$/.exec(location.hash)?.[1] ?? null;

/** Everyone's table, and one for each private league. */
export function Ranks({ rows, mine, game, startOnPicks, session, requireLogin }: Props) {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [table, setTable] = useState<LeaderboardRow[] | null>(null);
  const [picks, setPicks] = useState(startOnPicks);
  const [name, setName] = useState('');
  const [code, setCode] = useState(() => inviteCode() ?? '');
  const [adding, setAdding] = useState(() => inviteCode() !== null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const token = session?.token;
  const league = leagues.find((l) => l.id === open);

  const refresh = useCallback(async () => {
    setLeagues(token ? await api.leagues(token) : []);
  }, [token]);
  useEffect(() => { refresh().catch((e: Error) => setNote(e.message)); }, [refresh]);

  // The league's points change whenever the main table does.
  useEffect(() => {
    if (!token || !league) return setTable(null);
    let current = true;
    api.leagueTable(token, league.id).then((t) => { if (current) setTable(t); }, (e: Error) => { if (current) setNote(e.message); });
    return () => { current = false; };
  }, [token, league?.id, rows]);

  async function act(work: (token: string) => Promise<League | null>) {
    if (busy) return;
    const s = await requireLogin();
    if (!s) return;
    setBusy(true);
    setNote('');
    try {
      const joined = await work(s.token);
      setLeagues(await api.leagues(s.token));
      setOpen(joined?.id ?? null);
      setAdding(false);
      setName('');
      setCode('');
      if (inviteCode()) history.replaceState(null, '', location.pathname);
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const show = (id: string | null) => { setOpen(id); setAdding(false); setPicks(false); };

  async function invite(l: League) {
    const url = `${location.origin}/#join=${l.code}`;
    const text = `Join my league "${l.name}" on Krikbuzz Live. Code: ${l.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Krikbuzz Live', text, url });
      else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setNote('Invite copied. Paste it to your friends.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setNote(`Share this code with your friends: ${l.code}`);
    }
  }

  const submit = (work: (token: string) => Promise<League | null>) => (e: FormEvent) => { e.preventDefault(); void act(work); };

  return (
    <div className="leagues">
      <div className="switch league-tabs" role="group" aria-label="Which table">
        <button aria-pressed={!open && !adding && !picks} onClick={() => show(null)}>Everyone</button>
        <button aria-pressed={picks} onClick={() => { show(null); setPicks(true); }}>My picks</button>
        {leagues.map((l) => (
          <button key={l.id} aria-pressed={open === l.id && !adding} onClick={() => show(l.id)}>{l.name}</button>
        ))}
        <button aria-pressed={adding} onClick={() => { show(null); setAdding(true); }}>Add a league</button>
      </div>
      <p className="note" role="status">{note}</p>
      {picks ? <MyPicks mine={mine} game={game} /> : adding ? (
        <div className="league-forms">
          <form onSubmit={submit((t) => api.joinLeague(t, code))}>
            <h3>Join a friend's league</h3>
            <label htmlFor="league-code">Their code</label>
            <div><input id="league-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={12} autoComplete="off" autoCapitalize="characters" required />
              <button className="primary" disabled={busy || !code.trim()}>Join</button></div>
          </form>
          <form onSubmit={submit((t) => api.createLeague(t, name))}>
            <h3>Start your own</h3>
            <label htmlFor="league-name">League name</label>
            <div><input id="league-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" required />
              <button className="primary" disabled={busy || !name.trim()}>Create</button></div>
          </form>
        </div>
      ) : league ? (
        <>
          <div className="league-head">
            <p>Code <b>{league.code}</b></p>
            <button className="primary" onClick={() => void invite(league)}>Invite friends</button>
            <button onClick={() => void act(async (t) => { await api.leaveLeague(t, league.id); return null; })} disabled={busy}>Leave</button>
          </div>
          {table ? <Leaderboard rows={table} userId={session?.user.id} title={league.name} /> : <p className="empty">Fetching the table…</p>}
        </>
      ) : <Leaderboard rows={rows} userId={session?.user.id} title="Prediction points" />}
    </div>
  );
}
