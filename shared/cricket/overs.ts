import { OVERS_PER_INNINGS } from './engine.js';

export interface NextOver { innings: 1 | 2; over: number }

/** The over that follows this one. Null after the last over of the game. */
export function overAfter({ innings, over }: NextOver): NextOver | null {
  if (over < OVERS_PER_INNINGS) return { innings, over: over + 1 };
  return innings === 1 ? { innings: 2, over: 1 } : null;
}

/**
 * The over fans can predict, once this ball is known. A ball proves its own
 * over has started, which matters to a fan who joined too late to be told so.
 * A replayed old ball must not reopen an over that is already closed.
 */
export function nextOverGiven(current: NextOver | null, ball: NextOver, isNewGame: boolean): NextOver | null {
  const next = overAfter(ball);
  if (isNewGame || !next) return next;
  if (!current) return null;
  const order = (o: NextOver) => o.innings * 100 + o.over;
  return order(next) > order(current) ? next : current;
}
