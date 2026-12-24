import { describe, expect, it } from 'vitest';
import { nextOverGiven, overAfter } from '../../shared/cricket/overs.js';

describe('the over fans can predict', () => {
  it('runs through both innings and then stops', () => {
    expect(overAfter({ innings: 1, over: 7 })).toEqual({ innings: 1, over: 8 });
    expect(overAfter({ innings: 1, over: 20 })).toEqual({ innings: 2, over: 1 });
    expect(overAfter({ innings: 2, over: 20 })).toBeNull();
  });
  it('closes an over when its first ball arrives, even if the start was missed', () => {
    expect(nextOverGiven({ innings: 1, over: 2 }, { innings: 1, over: 2 }, false)).toEqual({ innings: 1, over: 3 });
    expect(nextOverGiven({ innings: 2, over: 20 }, { innings: 2, over: 20 }, false)).toBeNull();
  });
  it('does not reopen an over because of a replayed ball', () => {
    expect(nextOverGiven({ innings: 2, over: 1 }, { innings: 1, over: 18 }, false)).toEqual({ innings: 2, over: 1 });
    expect(nextOverGiven(null, { innings: 2, over: 19 }, false)).toBeNull();
  });
  it('starts again with a new game', () => {
    expect(nextOverGiven({ innings: 2, over: 18 }, { innings: 1, over: 1 }, true)).toEqual({ innings: 1, over: 2 });
    expect(nextOverGiven(null, { innings: 1, over: 1 }, true)).toEqual({ innings: 1, over: 2 });
  });
});
