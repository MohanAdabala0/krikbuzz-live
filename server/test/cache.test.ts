import { expect, it, vi } from 'vitest';
import { ReadCache } from '../src/match/cache.js';

it('lets people who ask at the same moment share one trip to the database', async () => {
  const cache = new ReadCache(() => 1);
  const load = vi.fn(async () => 'score');
  expect(await Promise.all([1, 2, 3].map(() => cache.read('demo', 'match', load)))).toEqual(['score', 'score', 'score']);
  expect(load).toHaveBeenCalledTimes(1);
});

it('never gives an answer that was started before the latest ball', async () => {
  let version = 1;
  const cache = new ReadCache(() => version);
  let finishSlow = (_: string) => {};
  const slow = cache.read('demo', 'match', () => new Promise<string>((r) => { finishSlow = r; }));
  version = 2;
  finishSlow('old score');
  expect(await slow).toBe('old score');
  expect(await cache.read('demo', 'match', async () => 'new score')).toBe('new score');
});

it('forgets after a second, even if it hears of no change', async () => {
  vi.useFakeTimers();
  const cache = new ReadCache(() => 1);
  await cache.read('demo', 'match', async () => 'old');
  vi.advanceTimersByTime(1_001);
  expect(await cache.read('demo', 'match', async () => 'new')).toBe('new');
  vi.useRealTimers();
});

it('does not remember a failure', async () => {
  const cache = new ReadCache(() => 1);
  await expect(cache.read('demo', 'match', async () => { throw new Error('database is away'); })).rejects.toThrow();
  expect(await cache.read('demo', 'match', async () => 'back')).toBe('back');
});

it('keeps questions and matches apart', async () => {
  const cache = new ReadCache(() => 1);
  await cache.read('demo', 'balls 0', async () => 'all');
  expect(await cache.read('demo', 'balls 5', async () => 'after 5')).toBe('after 5');
  expect(await cache.read('other', 'balls 0', async () => 'other match')).toBe('other match');
});
