import type { LeaderboardRow } from '../../../shared/events.js';

export function Leaderboard({ rows, userId, title }: { rows: LeaderboardRow[]; userId: string | undefined; title: string }) {
  if (rows.length === 0) return <p className="empty">Nobody has scored yet. Predict the next over and take first place.</p>;
  return (
    <table className="ranks">
      <caption>{title}</caption>
      <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Spot on</th><th scope="col">Points</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.userId} className={r.userId === userId ? 'mine' : ''}>
            <td>{r.rank}</td><th scope="row">{r.name}{r.userId === userId && ' (you)'}</th>
            <td>{r.exact} of {r.predictions}</td><td><b>{r.points}</b></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
