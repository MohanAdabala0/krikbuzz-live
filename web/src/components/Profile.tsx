import { useState } from 'react';
import type { LeaderboardRow } from '../../../shared/events.js';
import type { User } from '../api.js';
import { Dialog } from './Dialog.js';

const Avatar = ({ name }: { name: string }) =>
  <span className="avatar" aria-hidden="true">{[...name][0]?.toLocaleUpperCase('en-IN')}</span>;

/** Shows at a glance that you are logged in, and as whom. */
export function ProfileButton({ name, points, onClick }: { name: string; points: number; onClick: () => void }) {
  return (
    <button className="profile" onClick={onClick}>
      <Avatar name={name} />
      <span><b>{name}</b><small>{points} pts</small></span>
      <span className="sr">, your account</span>
    </button>
  );
}

interface Props {
  user: User;
  standing: LeaderboardRow | null;
  /** A pick is still waiting for its over to finish. */
  waiting: boolean;
  onClose: () => void;
  onShowPicks: () => void;
  onLogOut: () => void;
}

export function ProfileDialog({ user, standing, waiting, onClose, onShowPicks, onLogOut }: Props) {
  const [leaving, setLeaving] = useState(false);
  if (leaving) {
    return (
      <Dialog key="leaving" title="Log out?" onClose={onClose}>
        <p>
          {standing ? `Your ${standing.points} points and your picks stay safe.` : 'Your account stays safe.'}
          {waiting && ' The pick you are waiting on still counts.'} You need to log in again to pick, chat or see your leagues.
        </p>
        <div className="choices">
          <button className="primary" onClick={onClose}>Stay logged in</button>
          <button onClick={onLogOut}>Log out</button>
        </div>
      </Dialog>
    );
  }
  return (
    <Dialog key="profile" title="Your account" onClose={onClose}>
      <div className="who"><Avatar name={user.name} /><p><b>{user.name}</b><span>{user.email}</span></p></div>
      {standing ? (
        <dl className="stats">
          <div><dt>Rank</dt><dd>{standing.rank}</dd></div>
          <div><dt>Points</dt><dd>{standing.points}</dd></div>
          <div><dt>Right picks</dt><dd>{standing.exact} of {standing.predictions}</dd></div>
        </dl>
      ) : <p className="why">No points yet. Pick the runs in the next over to get started.</p>}
      <div className="choices">
        <button onClick={onShowPicks}>My picks</button>
        <button onClick={() => setLeaving(true)}>Log out</button>
      </div>
    </Dialog>
  );
}
