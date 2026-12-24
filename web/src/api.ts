import type { Bucket, ChatMessage, BallEvent, LeaderboardRow, SummaryEvent } from '../../shared/events.js';
import type { NextOver } from '../../shared/cricket/overs.js';

export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }
export interface Session { token: string; user: User }
export type { NextOver };
export interface MatchInfo {
  id: string; title: string; lastSeq: number; firstSeq: number; game: number | null; online: number;
  teams: { name: string; short: string }[]; nextOver: NextOver | null; previousResult: string | null;
}
export interface MyPrediction {
  game: number; innings: 1 | 2; over: number; bucket: Bucket;
  overRuns: number | null; points: 0 | 3 | 10 | null; void: boolean;
}
export type Summary = Omit<SummaryEvent, 'type' | 'matchId'>;

/** A problem with words we can show to the fan. */
export class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

const MATCH = '/api/matches/demo';

async function request<T>(path: string, options: { body?: unknown; token?: string | undefined } = {}): Promise<T> {
  const { body, token } = options;
  let response: Response;
  try {
    response = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RequestError(0, 'NETWORK', 'You seem to be offline. Check your connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(response.status, data?.error?.code ?? 'UNKNOWN',
      data?.error?.message ?? 'Something went wrong. Please try again.');
  }
  return data as T;
}

export const api = {
  match: async () => (await request<{ match: MatchInfo }>(MATCH)).match,
  balls: async (since: number) => (await request<{ balls: BallEvent[] }>(`${MATCH}/balls?since=${since}`)).balls,
  leaderboard: async () => (await request<{ leaderboard: LeaderboardRow[] }>(`${MATCH}/leaderboard`)).leaderboard,
  chat: async () => (await request<{ messages: ChatMessage[] }>(`${MATCH}/chat`)).messages,
  summaries: async () => (await request<{ summaries: Summary[] }>(`${MATCH}/summaries`)).summaries,
  myPredictions: async (token: string) =>
    (await request<{ predictions: MyPrediction[] }>(`${MATCH}/predictions`, { token })).predictions,
  signup: (body: { email: string; password: string; name: string }) => request<Session>('/api/auth/signup', { body }),
  login: (body: { email: string; password: string }) => request<Session>('/api/auth/login', { body }),
  predict: (token: string, body: NextOver & { bucket: Bucket }) => request(`${MATCH}/predictions`, { token, body }),
  say: (token: string, text: string) => request<{ message: ChatMessage }>(`${MATCH}/chat`, { token, body: { text } }),
  ask: (question: string) => request<{ answer: string; answered: boolean }>(`${MATCH}/ask`, { body: { question } }),
  simulate: (token: string, balls: number) => request(`${MATCH}/simulate`, { token, body: { balls } }),
};
