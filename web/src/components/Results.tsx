import { useEffect, useRef, useState } from 'react';
import { describeResult, formatOvers } from '../../../shared/cricket/engine.js';
import { gameFromEvents } from '../../../shared/cricket/game.js';
import { keyMoments } from '../../../shared/cricket/story.js';
import type { InningsState } from '../../../shared/cricket/types.js';
import type { MatchResult } from '../../../shared/events.js';
import { api } from '../api.js';
import { Dialog } from './Dialog.js';
import { Scorecard } from './Scorecard.js';
import { Best, Moments } from './Story.js';

const time = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

/** Loads something for as long as `key` stays the same. Old news stays on screen while newer news loads. */
function useLoaded<T>(load: () => Promise<T>, key: unknown): { data: T | null; error: string } {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' });
  useEffect(() => {
    let current = true;
    load().then((data) => { if (current) setState({ data, error: '' }); })
      .catch((e: Error) => { if (current) setState((s) => ({ ...s, error: e.message })); });
    return () => { current = false; };
  }, [key]);
  return state;
}

/** One team's match in three lines: its score, its best batter, and its best bowler from the other innings. */
function TeamLine({ batted, bowled }: { batted: InningsState; bowled: InningsState }) {
  const batter = batted.batters.reduce((a, b) => (b.runs > a.runs ? b : a));
  const bowler = bowled.bowlers.reduce((a, b) => ((b.wickets - a.wickets || a.runs - b.runs) > 0 ? b : a));
  return (
    <li>
      <h3><span>{batted.batting.name}</span> <b>{batted.runs}/{batted.wickets}</b> <small>{formatOvers(batted.legalBalls)} overs</small></h3>
      <p>Best batter: {batter.name} {batter.runs} ({batter.balls})</p>
      <p>Best bowler: {bowler.name} {bowler.wickets}-{bowler.runs}</p>
    </li>
  );
}

function Details({ number }: { number: number }) {
  const { data: balls, error } = useLoaded(() => api.result(number), number);
  const game = balls && gameFromEvents(balls);
  if (!game?.second) return <p role="status" className={error ? 'error' : ''}>{error || 'Opening the scorebook…'}</p>;
  return (
    <div className="last-match">
      <p className="result">{describeResult(game.first, game.second)}</p>
      <ul className="totals">
        <TeamLine batted={game.first} bowled={game.second} /><TeamLine batted={game.second} bowled={game.first} />
      </ul>
      <section className="story">
        <Best balls={balls!} title="Player of the match" />
        <h3>Key moments</h3>
        <Moments moments={keyMoments(balls!)} />
      </section>
      <details>
        <summary>Full scorecard</summary>
        <Scorecard game={game} balls={balls!} />
      </details>
    </div>
  );
}

/** The latest finished matches. `latest` changes when a match ends, and the list is loaded again. */
export function Results({ latest, onClose }: { latest: string; onClose: () => void }) {
  const { data: results, error } = useLoaded(api.results, latest);
  const [open, setOpen] = useState<MatchResult | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLOListElement>(null);
  /** The match a fan came back from, so the keyboard returns to its row. */
  const from = useRef<number | null>(null);
  useEffect(() => {
    if (open) back.current?.focus();
    else list.current?.querySelector<HTMLElement>(`[data-game="${from.current}"]`)?.focus();
    from.current = open?.game ?? null;
  }, [open]);

  if (open) {
    return (
      <Dialog title="Match details" onClose={onClose}>
        <button ref={back} className="link back" onClick={() => setOpen(null)}>‹ All results</button>
        <Details number={open.game} />
      </Dialog>
    );
  }
  return (
    <Dialog title="Last matches" onClose={onClose}>
      {!results && <p role="status" className={error ? 'error' : ''}>{error || 'Opening the scorebook…'}</p>}
      <ol className="results" ref={list}>
        {results?.map((r) => (
          <li key={r.game}>
            <button data-game={r.game} onClick={() => setOpen(r)}>
              <span className="result-head"><b>{r.result}</b> <time dateTime={r.endedAt}>{time.format(new Date(r.endedAt))}</time></span>
              {r.teams.map((t) => (
                <span className="result-team" key={t.name}><span>{t.name}</span> <b>{t.runs}/{t.wickets}</b> <small>({t.overs})</small></span>
              ))}
            </button>
          </li>
        ))}
      </ol>
    </Dialog>
  );
}
