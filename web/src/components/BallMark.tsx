import type { BallEvent } from '../../../shared/events.js';
import { mark } from './ballText.js';

export function BallMark({ ball }: { ball: BallEvent }) {
  const { text, kind, spoken } = mark(ball);
  return <span className={`mark ${kind}`}><span aria-hidden="true">{text}</span><span className="sr">{spoken}</span></span>;
}
