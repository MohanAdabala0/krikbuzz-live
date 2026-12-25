import { useEffect, useState } from 'react';
import { BUCKETS, type Bucket, type LeaderboardRow } from '../../../shared/events.js';
import type { MyPrediction, NextOver } from '../api.js';
import type { MatchStore } from '../useMatch.js';
import { LatestResult, runsRange } from './MyPicks.js';

const same = (p: { innings: number; over: number }, q: { innings: number; over: number }) =>
  p.innings === q.innings && p.over === q.over;

interface Props {
  match: MatchStore;
  mine: MyPrediction[];
  loggedIn: boolean;
  standing: LeaderboardRow | null;
  onPredict: (over: NextOver, bucket: Bucket) => Promise<unknown>;
  onShowPicks: () => void;
}

export function Predict({ match, mine, loggedIn, standing, onPredict, onShowPicks }: Props) {
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [error, setError] = useState('');
  const next = match.nextOver;
  const last = match.balls.at(-1)!;
  const picked = next && mine.find((p) => p.game === last.game && same(p, next));
  const current = mine.find((p) => p.game === last.game && same(p, last) && p.points === null);
  const latest = mine.find((p) => p.points !== null || p.void);
  const thisOver = match.balls.filter((b) => b.innings === last.innings && b.over === last.over);
  const runsSoFar = thisOver.reduce((n, b) => n + b.runs, 0);
  const legalSoFar = thisOver.filter((b) => b.isLegal).length;
  const left = 6 - legalSoFar;

  useEffect(() => setError(''), [next?.innings, next?.over]);

  // Someone just above on the table is a nearer goal than first place.
  const above = standing && match.leaderboard.filter((r) => r.points > standing.points).at(-1);

  async function choose(bucket: Bucket) {
    if (!next || busy) return;
    // Logged out, the form opens next, so the button must not look chosen behind it.
    if (loggedIn) setBusy(bucket);
    setError('');
    try {
      await onPredict(next, bucket);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="predict" aria-labelledby="predict-title">
      <LatestResult pick={latest} game={last.game} onShowAll={onShowPicks} />
      {current && (
        <p className="playing">
          <span>Over {current.over}, now</span>
          <span>Your pick <b>{runsRange(current.bucket)}</b></span>
          <span>So far <b>{runsSoFar}</b></span>
        </p>
      )}
      {next ? (
        <>
          <h2 id="predict-title">
            How many runs in {next.innings === last.innings ? `over ${next.over}` : 'the first over of the chase'}?
          </h2>
          <p className="closes">
            {left <= 0 ? 'Closing now' : `Closes in ${left} ball${left === 1 ? '' : 's'}`}
          </p>
          <div className="buckets" role="group" aria-label="Runs in the next over">
            {BUCKETS.map((bucket) => {
              const chosen = picked?.bucket === bucket;
              return (
                <button key={bucket} aria-pressed={chosen} disabled={Boolean(picked) || match.connection !== 'live'}
                  aria-busy={busy === bucket} onClick={() => void choose(bucket)}>
                  <b>{runsRange(bucket)}</b> runs{chosen && <span className="yours">Your pick</span>}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <h2 id="predict-title">
          {match.connection === 'live'
            ? 'Last over of the match. Predictions open again with the next one.'
            : 'Predictions open when you are back online.'}
        </h2>
      )}
      <p className="note" role="status">
        {error ? <span className="error">{error}</span>
          : picked ? 'Locked in. The result will show here when that over ends.'
            : loggedIn ? '10 points for the right range, 3 for the one next to it.'
              : 'Pick a range to join in. 10 points if you are right, 3 if you are close.'}
      </p>
      {standing && (
        <p className="standing">
          You are number {standing.rank} with {standing.points} points.
          {above && ` ${above.points - standing.points} more to catch ${above.name}.`}
        </p>
      )}
    </section>
  );
}
