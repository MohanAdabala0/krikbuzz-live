import { useEffect, useState } from 'react';
import { describeResult, formatOvers } from '../../../shared/cricket/engine.js';
import { gameFromEvents } from '../../../shared/cricket/game.js';
import { keyMoments } from '../../../shared/cricket/story.js';
import type { InningsState } from '../../../shared/cricket/types.js';
import type { BallEvent } from '../../../shared/events.js';
import { api } from '../api.js';
import type { MatchStore } from '../useMatch.js';
import { Dialog } from './Dialog.js';
import { Scorecard } from './Scorecard.js';
import { Best, hasChances, Moments } from './Story.js';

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

/** The latest match that has finished. It can be opened at any time while the next one is played. */
export function LastMatch({ match, over, onClose }: { match: MatchStore; over: boolean; onClose: () => void }) {
  // For a moment after the last ball, the finished match is the one still on screen.
  const number = match.balls.at(-1)!.game - (over ? 0 : 1);
  const [fetched, setFetched] = useState<BallEvent[]>([]);
  const [failed, setFailed] = useState('');
  // A fan who watched it has its balls already. Anyone else fetches them here.
  const balls = [match.balls, match.lastMatch, fetched].find((list) => list.at(-1)?.game === number);
  const missing = !balls;
  useEffect(() => {
    if (!missing) return;
    let current = true;
    setFailed('');
    api.balls(0).then((all) => { if (current) setFetched(all.filter((b) => b.game === number)); })
      .catch((e: Error) => { if (current) setFailed(e.message); });
    return () => { current = false; };
  }, [missing, number]);

  const game = balls && gameFromEvents(balls);
  return (
    <Dialog title="Last match" onClose={onClose}>
      {!game?.second ? <p role="status" className={failed ? 'error' : ''}>{failed || 'Opening the scorebook…'}</p> : (
        <div className="last-match">
          <p className="result">{describeResult(game.first, game.second)}</p>
          <ul className="totals">
            <TeamLine batted={game.first} bowled={game.second} /><TeamLine batted={game.second} bowled={game.first} />
          </ul>
          {hasChances(balls!) && (
            <section className="story">
              <Best balls={balls!} title="Player of the match" />
              <h3>Key moments</h3>
              <Moments moments={keyMoments(balls!)} />
            </section>
          )}
          <details>
            <summary>Full scorecard</summary>
            <Scorecard game={game} balls={balls!} />
          </details>
        </div>
      )}
    </Dialog>
  );
}
