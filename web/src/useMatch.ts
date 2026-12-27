import { useEffect, useReducer } from 'react';
import type {
  BallEvent, ChatMessage, HelloEvent, LeaderboardRow, MatchEvent, OverEndEvent, PresenceEvent,
} from '../../shared/events.js';
import { api, type MatchInfo, type NextOver, type Summary } from './api.js';
import { nextOverGiven, overAfter } from '../../shared/cricket/overs.js';
import { load, save } from './saved.js';

export type Connection = 'connecting' | 'live' | 'reconnecting';

export interface MatchStore {
  phase: 'loading' | 'ready' | 'failed';
  connection: Connection;
  title: string;
  /** Every ball of the game on screen, from its first. The scorecard is worked out from these. */
  balls: BallEvent[];
  online: number;
  nextOver: NextOver | null;
  lastOver: OverEndEvent | null;
  previousResult: string | null;
  leaderboard: LeaderboardRow[];
  chat: ChatMessage[];
  summaries: Summary[];
}

type Action =
  | { type: 'loaded'; info: MatchInfo; balls: BallEvent[]; leaderboard: LeaderboardRow[]; chat: ChatMessage[]; summaries: Summary[] }
  | { type: 'failed' }
  | { type: 'connection'; connection: Connection }
  | { type: 'message'; message: MatchEvent | PresenceEvent };

const saved = load<{ title: string; balls: BallEvent[] }>('match');

const initial: MatchStore = {
  // A returning fan sees the last known score at once, even with no network.
  phase: saved?.balls.length ? 'ready' : 'loading',
  connection: 'connecting', title: saved?.title ?? '', balls: saved?.balls ?? [],
  online: 0, nextOver: null, lastOver: null, previousResult: null, leaderboard: [], chat: [], summaries: [],
};

const addChat = (chat: ChatMessage[], message: ChatMessage) =>
  chat.some((m) => m.id === message.id) ? chat : [...chat, message].slice(-100);

/** Newest first. A better version of a summary we already have takes its place. */
const withSummary = (summaries: Summary[], next: Summary) =>
  (summaries.some((s) => s.game === next.game && s.innings === next.innings)
    ? summaries.map((s) => (s.game === next.game && s.innings === next.innings ? next : s))
    : [next, ...summaries].slice(0, 3));

function reduce(state: MatchStore, action: Action): MatchStore {
  switch (action.type) {
    case 'loaded': {
      const { info, ...lists } = action;
      const newest = lists.balls.at(-1);
      return {
        ...state, phase: 'ready', title: info.title, online: info.online,
        nextOver: newest ? nextOverGiven(info.nextOver, newest, newest.game !== info.game) : info.nextOver,
        previousResult: info.previousResult, balls: lists.balls, leaderboard: lists.leaderboard,
        chat: lists.chat, summaries: lists.summaries,
      };
    }
    case 'failed': return state.phase === 'ready' ? state : { ...state, phase: 'failed' };
    case 'connection': return { ...state, connection: action.connection };
    case 'message': return receive(state, action.message);
  }
}

function receive(state: MatchStore, m: MatchEvent | PresenceEvent): MatchStore {
  switch (m.type) {
    case 'ball': {
      const last = state.balls.at(-1);
      if (last && m.seq <= last.seq) return state;
      const sameGame = last?.game === m.game;
      return {
        ...state,
        balls: sameGame ? [...state.balls, m] : [m],
        nextOver: nextOverGiven(state.nextOver, m, !sameGame),
      };
    }
    case 'commentary':
      return {
        ...state,
        balls: state.balls.map((b) => (b.seq === m.seq ? { ...b, commentary: { text: m.text, source: m.source } } : b)),
      };
    case 'over_start':
      return { ...state, nextOver: overAfter(m) };
    case 'over_end': return { ...state, lastOver: m };
    case 'game_end': return { ...state, previousResult: m.result };
    case 'leaderboard': return { ...state, leaderboard: m.leaderboard };
    case 'chat': return { ...state, chat: addChat(state.chat, m.message) };
    case 'innings_summary': return { ...state, summaries: withSummary(state.summaries, m) };
    case 'presence': return { ...state, online: m.online };
  }
}

/** If no ball arrives for this long the connection is dead, whatever the phone believes. */
const SILENCE_MS = 12_000;

/** Loads the match, then keeps it live. Survives lost networks, sleeping phones and server restarts. */
export function useMatch(): MatchStore {
  const [state, dispatch] = useReducer(reduce, initial);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let retry: number | undefined;
    let silence: number | undefined;
    let failures = 0;
    /** The last ball we have. Sent on every reconnect, so the server knows what we missed. */
    let lastSeq: number | null = null;

    async function loadAll() {
      const info = await api.match();
      const [balls, leaderboard, chat, summaries] = await Promise.all([
        api.balls(info.firstSeq - 1), api.leaderboard(), api.chat(), api.summaries(),
      ]);
      if (stopped) return;
      const newest = balls.at(-1);
      lastSeq = newest?.seq ?? info.lastSeq;
      // A new game may have begun between the two requests. Show only the newest one.
      dispatch({ type: 'loaded', info, balls: balls.filter((b) => b.game === newest?.game), leaderboard, chat, summaries });
    }

    function again() {
      if (stopped) return;
      dispatch({ type: 'connection', connection: 'reconnecting' });
      // Wait longer after each failure, plus a random bit, so that a crowd of
      // fans does not hit a restarting server at the same instant.
      const delay = Math.min(15_000, 500 * 2 ** failures) * (0.5 + Math.random() / 2);
      failures += 1;
      clearTimeout(retry);
      retry = window.setTimeout(connect, delay);
    }

    function listenForSilence(current: WebSocket) {
      clearTimeout(silence);
      silence = window.setTimeout(() => { if (socket === current) { hangUp(); again(); } }, SILENCE_MS);
    }

    function hangUp() {
      clearTimeout(silence);
      const old = socket;
      socket = null;
      old?.close();
    }

    async function connect() {
      if (stopped || socket) return;
      try {
        if (lastSeq === null) await loadAll();
      } catch {
        dispatch({ type: 'failed' });
        return again();
      }
      if (stopped || socket) return;
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const current = new WebSocket(`${scheme}://${location.host}/ws?matchId=demo&since=${lastSeq}`);
      socket = current;
      listenForSilence(current);
      current.onclose = () => { if (socket === current) { hangUp(); again(); } };
      current.onmessage = ({ data }) => {
        if (socket !== current) return;
        const message = JSON.parse(data as string) as MatchEvent | PresenceEvent | HelloEvent;
        if (message.type === 'hello') {
          failures = 0;
          dispatch({ type: 'connection', connection: 'live' });
          // Away for more than a whole game: start afresh instead of replaying half of one.
          if (message.truncated) { lastSeq = null; hangUp(); void connect(); }
          return;
        }
        if (message.type === 'ball') {
          lastSeq = Math.max(lastSeq ?? 0, message.seq);
          listenForSilence(current);
        }
        dispatch({ type: 'message', message });
      };
    }

    /** The network is back or the phone woke up: do not sit out the rest of the wait. */
    function hurry() {
      if (document.visibilityState !== 'visible' || socket) return;
      failures = 0;
      clearTimeout(retry);
      void connect();
    }
    function wentOffline() { hangUp(); again(); }

    void connect();
    window.addEventListener('online', hurry);
    window.addEventListener('offline', wentOffline);
    document.addEventListener('visibilitychange', hurry);
    return () => {
      stopped = true;
      clearTimeout(retry);
      hangUp();
      window.removeEventListener('online', hurry);
      window.removeEventListener('offline', wentOffline);
      document.removeEventListener('visibilitychange', hurry);
    };
  }, []);

  useEffect(() => {
    if (state.balls.length > 0) save('match', { title: state.title, balls: state.balls });
  }, [state.balls, state.title]);

  return state;
}
