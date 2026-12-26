import type { Bucket, CatchUp, ChatMessage, BallEvent, LeaderboardRow, MatchResult, SummaryEvent } from '../../shared/events.js';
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
export interface League { id: string; code: string; name: string; members: number }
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
  results: async () => (await request<{ results: MatchResult[] }>(`${MATCH}/results`)).results,
  result: async (game: number) => (await request<{ balls: BallEvent[] }>(`${MATCH}/results/${game}`)).balls,
  leaderboard: async () => (await request<{ leaderboard: LeaderboardRow[] }>(`${MATCH}/leaderboard`)).leaderboard,
  chat: async () => (await request<{ messages: ChatMessage[] }>(`${MATCH}/chat`)).messages,
  summaries: async () => (await request<{ summaries: Summary[] }>(`${MATCH}/summaries`)).summaries,
  catchUp: (since: number) => request<CatchUp>(`${MATCH}/catch-up?since=${since}`),
  pushKey: () => request<{ publicKey: string }>('/api/push/key'),
  alertsOn: (subscription: PushSubscriptionJSON) => request<{ until: string }>(`${MATCH}/alerts`, { body: subscription }),
  alertsOff: (endpoint: string) => request(`${MATCH}/alerts/off`, { body: { endpoint } }),
  leagues: async (token: string) => (await request<{ leagues: League[] }>(`${MATCH}/leagues`, { token })).leagues,
  createLeague: async (token: string, name: string) =>
    (await request<{ league: League }>(`${MATCH}/leagues`, { token, body: { name } })).league,
  joinLeague: async (token: string, code: string) =>
    (await request<{ league: League }>('/api/leagues/join', { token, body: { code } })).league,
  leaveLeague: (token: string, id: string) => request(`/api/leagues/${id}/leave`, { token, body: {} }),
  leagueTable: async (token: string, id: string) =>
    (await request<{ leaderboard: LeaderboardRow[] }>(`/api/leagues/${id}/leaderboard`, { token })).leaderboard,
  /** The fan's latest picks, and their place in the table once they have points. */
  mine: (token: string) =>
    request<{ predictions: MyPrediction[]; standing: LeaderboardRow | null }>(`${MATCH}/predictions`, { token }),
  signup: (body: { email: string; password: string; name: string }) => request<Session>('/api/auth/signup', { body }),
  login: (body: { email: string; password: string }) => request<Session>('/api/auth/login', { body }),
  predict: (token: string, body: NextOver & { bucket: Bucket }) => request(`${MATCH}/predictions`, { token, body }),
  say: (token: string, text: string) => request<{ message: ChatMessage }>(`${MATCH}/chat`, { token, body: { text } }),
  ask: (question: string) => request<{ answer: string; answered: boolean }>(`${MATCH}/ask`, { body: { question } }),
  simulate: (token: string, balls: number) => request(`${MATCH}/simulate`, { token, body: { balls } }),
};
