import { useState } from 'react';
import type { MatchStore } from '../useMatch.js';
import { Alerts } from './Alerts.js';
import { BallMark } from './BallMark.js';

const PAGE = 5;

export function Feed({ match, onExplain }: { match: MatchStore; onExplain: () => void }) {
  const [overs, setOvers] = useState(PAGE);
  const groups = [...Map.groupBy(match.balls, (b) => `${b.innings}.${b.over}`).values()].reverse();
  const summary = match.summaries.find((s) => s.game === match.balls[0]?.game);

  return (
    <div className="feed">
      <div className="feed-head">
        <p>Lines marked AI are written from the ball data. AI has a daily limit, so other lines use a standard template.</p>
        <button className="link" onClick={onExplain}>New to cricket?</button>
      </div>
      <Alerts />
      {summary && (
        <section className="summary">
          <h3>Innings {summary.innings} in three moments</h3>
          <p>{summary.summary}</p>
          <ul>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
        </section>
      )}
      {groups.slice(0, overs).map((balls) => {
        const first = balls[0]!;
        const end = balls.at(-1)!;
        const total = balls.reduce((n, b) => n + b.runs, 0);
        return (
          <section key={first.seq} className="over">
            <h3>
              <span>{first.innings === 2 ? 'Chase, over' : 'Over'} {first.over}</span>
              <span>{total} run{total === 1 ? '' : 's'}</span>
              <span>{end.score.runs}/{end.score.wickets}</span>
            </h3>
            <ol reversed>
              {[...balls].reverse().map((b) => (
                <li key={b.seq} className={b.wicket ? 'is-wicket' : ''}>
                  <span className="when">{b.over - 1}.{b.ball}</span>
                  <BallMark ball={b} />
                  <p>
                    {b.commentary?.text ?? `${b.bowler} to ${b.batter}`}
                    {b.commentary?.source === 'ai' && <> <span className="ai">AI</span></>}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      {groups.length > overs && (
        <button className="more" onClick={() => setOvers(overs + PAGE)}>Show earlier overs</button>
      )}
    </div>
  );
}
