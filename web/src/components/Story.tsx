import { useEffect, useState } from 'react';
import { figures, keyMoments, type Moment, playerOfTheMatch } from '../../../shared/cricket/story.js';
import type { BallEvent } from '../../../shared/events.js';
import { api } from '../api.js';
import type { MatchStore } from '../useMatch.js';
import { mark } from './ballText.js';
import { percent } from './WinMeter.js';

const what = ({ ball }: Moment) =>
  (ball.wicket ? `${mark(ball).spoken}, off ${ball.bowler}` : `${mark(ball).spoken} by ${ball.batter}, off ${ball.bowler}`);

function Moments({ moments }: { moments: Moment[] }) {
  return (
    <ol>
      {moments.map((m) => (
        <li key={m.ball.seq}>
          <span className="when">{m.ball.score.overs}{m.ball.innings === 2 && <small>chase</small>}</span>
          <p>{what(m)}<small>{m.team} went from {percent(m.before)}% to <b>{percent(m.after)}%</b></small></p>
        </li>
      ))}
    </ol>
  );
}

/** The player whose batting and bowling moved the win chance most. */
function Best({ balls, title }: { balls: readonly BallEvent[]; title: string }) {
  const best = playerOfTheMatch(balls);
  const points = best ? Math.round(best.added * 100) : 0;
  if (!best || points < 1) return null;
  return (
    <p className="best">{title}<b>{best.name}</b> {best.team}
      <small>{[figures(balls, best.name), `added ${points}% to the team's win chance`].filter(Boolean).join(', ')}</small>
    </p>
  );
}

/** A match saved on the phone by an older version has no win chance. */
const hasChances = (balls: readonly BallEvent[]) => balls.length > 0 && balls.every((b) => b.winChance !== undefined);

/** How the match got to where it is, told by the win chance. */
export function Story({ balls, complete }: { balls: readonly BallEvent[]; complete: boolean }) {
  if (!hasChances(balls)) return null;
  const moments = keyMoments(balls);
  return (
    <section className="story" aria-label="Key moments">
      <h3>Key moments</h3>
      <p className="note">The balls that changed the win chance most.</p>
      {moments.length ? <Moments moments={moments} /> : <p className="empty">Nothing has swung this match yet.</p>}
      <Best balls={balls} title={complete ? 'Player of the match' : 'Biggest impact so far'} />
    </section>
  );
}

/** The match before this one. A fan who watched it has its balls already. Anyone else fetches them here. */
export function LastMatch({ match }: { match: MatchStore }) {
  const game = match.balls.at(-1)!.game - 1;
  const [fetched, setFetched] = useState<BallEvent[]>([]);
  const balls = [match.lastMatch, fetched].find((list) => list.at(-1)?.game === game);
  const missing = game > 0 && !balls;
  useEffect(() => {
    if (!missing) return;
    let current = true;
    api.balls(0).then((all) => { if (current) setFetched(all.filter((b) => b.game === game)); })
      .catch(() => { /* The rest of the scorecard does not need it. */ });
    return () => { current = false; };
  }, [missing, game]);
  if (!balls || !match.previousResult || !hasChances(balls)) return null;
  return (
    <section className="story" aria-label="Last match">
      <h3>Last match</h3>
      <p>{match.previousResult}.</p>
      <Best balls={balls} title="Player of the match" />
      <Moments moments={keyMoments(balls)} />
    </section>
  );
}
