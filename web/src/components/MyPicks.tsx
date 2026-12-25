import type { MyPrediction } from '../api.js';

export const runsRange = (bucket: string) => bucket.replace('-', '–');

/** How a pick went. The sign and the words say it as well as the colour. */
export function outcome(p: MyPrediction) {
  if (p.void) return { kind: 'void', sign: '–', words: 'Cancelled' };
  if (p.points === null) return { kind: 'wait', sign: '…', words: 'Waiting' };
  if (p.points === 10) return { kind: 'right', sign: '✓', words: 'You got it right!' };
  if (p.points === 3) return { kind: 'close', sign: '≈', words: 'So close' };
  return { kind: 'wrong', sign: '✗', words: 'Not this time' };
}

const overName = (p: MyPrediction, game: number) =>
  `${p.game === game ? '' : 'Earlier match, '}${p.innings === 2 ? 'chase, ' : ''}over ${p.over}`.replace(/^./, (c) => c.toUpperCase());

/** The latest result, in full. It stays until the next result replaces it. */
export function LatestResult({ pick, game, onShowAll }: { pick: MyPrediction | undefined; game: number; onShowAll: () => void }) {
  const o = pick && outcome(pick);
  return (
    <div role="status">
      {pick && o && (
        <div className={`outcome ${o.kind}`} key={`${pick.game}.${pick.innings}.${pick.over}`}>
          <span className="sign" aria-hidden="true">{o.sign}</span>
          <p>
            <b>{o.words}{pick.points ? ` +${pick.points} points` : ''}</b>
            {pick.void ? `${overName(pick, game)} was never bowled, so your pick doesn't count.`
              : `${overName(pick, game)} went for ${pick.overRuns}. You picked ${runsRange(pick.bucket)}.`}
          </p>
          <button className="link" onClick={onShowAll}>My picks</button>
        </div>
      )}
    </div>
  );
}

/** The fan's last 20 picks, newest first. */
export function MyPicks({ mine, game }: { mine: MyPrediction[]; game: number }) {
  if (mine.length === 0) {
    return <p className="empty">You haven't picked yet. Choose a range under the scoreboard, and every result will be kept here.</p>;
  }
  const scored = mine.filter((p) => p.points !== null);
  const right = scored.filter((p) => p.points === 10).length;
  return (
    <>
      {scored.length > 0 && <p className="picks-total">{right} right out of your last {scored.length}.</p>}
      <table className="picks">
        <caption>Your picks</caption>
        <thead><tr><th scope="col">Over</th><th scope="col">You picked</th><th scope="col">Actual runs</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {mine.map((p) => {
            const o = outcome(p);
            return (
              <tr key={`${p.game}.${p.innings}.${p.over}`}>
                <th scope="row">{p.innings === 2 ? 'Chase, ' : ''}{p.over}{p.game !== game && <small>Earlier match</small>}</th>
                <td>{runsRange(p.bucket)}</td>
                <td>{p.overRuns ?? '–'}</td>
                <td className={`verdict ${o.kind}`}><span aria-hidden="true">{o.sign} </span>
                  <span className="sr">{o.words} </span>{p.points === null ? (p.void ? 'Not bowled' : 'Waiting') : `+${p.points}`}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
