import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bucket } from '../../shared/events.js';
import { gameFromEvents } from '../../shared/cricket/game.js';
import { api, type MyPrediction, type NextOver, RequestError, type Session } from './api.js';
import { Announcer } from './components/Announcer.js';
import { Ask } from './components/Ask.js';
import { AuthDialog } from './components/AuthDialog.js';
import { CatchUpCard } from './components/CatchUpCard.js';
import { Chat } from './components/Chat.js';
import { Feed } from './components/Feed.js';
import { Glossary } from './components/Glossary.js';
import { MatchGraph } from './components/MatchGraph.js';
import { Predict } from './components/Predict.js';
import { inviteCode, Ranks } from './components/Ranks.js';
import { Scoreboard } from './components/Scoreboard.js';
import { Scorecard } from './components/Scorecard.js';
import { Tabs } from './components/Tabs.js';
import { useCatchUp } from './useCatchUp.js';
import { useMatch } from './useMatch.js';
import { useSession } from './useSession.js';

const TABS = [
  { id: 'live', label: 'Live' }, { id: 'card', label: 'Scorecard' }, { id: 'chat', label: 'Chat' },
  { id: 'ranks', label: 'Ranks' }, { id: 'ask', label: 'Ask' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function App() {
  const match = useMatch();
  const [session, setSession] = useSession();
  const [tab, setTab] = useState<TabId>(() => (inviteCode() ? 'ranks' : 'live'));
  const [mine, setMine] = useState<MyPrediction[]>([]);
  const [glossary, setGlossary] = useState(false);
  /** Set while the login box is open. Called with the session, or null if the fan closed it. */
  const [loginAsNew, setLoginAsNew] = useState(true);
  /** Opens Ranks on the fan's own picks. The number makes each tap count as a new request. */
  const [picksAsked, setPicksAsked] = useState(0);
  const [answerLogin, setAnswerLogin] = useState<((session: Session | null) => void) | null>(null);
  const game = useMemo(() => gameFromEvents(match.balls), [match.balls]);

  const [news, closeNews] = useCatchUp(match.balls.at(-1)?.seq ?? 0, match.connection === 'live');

  const token = session?.token;
  const loadMine = useCallback(async () => {
    if (!token) return setMine([]);
    try {
      setMine(await api.myPredictions(token));
    } catch (error) {
      // The token expired or the account is gone.
      if (error instanceof RequestError && error.status === 401) setSession(null);
    }
  }, [token, setSession]);

  // Results are ready the moment an over ends. Also catch up after a reconnect.
  const waiting = useRef(false);
  waiting.current = mine.some((p) => p.points === null && !p.void);
  useEffect(() => { void loadMine(); }, [loadMine]);
  useEffect(() => { if (waiting.current) void loadMine(); }, [match.lastOver, match.connection, loadMine]);

  /**
   * The session, asking the fan to log in first if needed. Whatever they were
   * doing then simply continues, so a tapped prediction or typed message is not lost.
   */
  const requireLogin = useCallback((asNew = true): Promise<Session | null> => {
    if (session) return Promise.resolve(session);
    setLoginAsNew(asNew);
    return new Promise((resolve) => { setAnswerLogin(() => resolve); });
  }, [session]);

  const closeLogin = (result: Session | null) => {
    if (result) setSession(result);
    answerLogin?.(result);
    setAnswerLogin(null);
  };

  const predict = useCallback(async (over: NextOver, bucket: Bucket) => {
    const s = await requireLogin();
    if (!s) return;
    await api.predict(s.token, { ...over, bucket });
    setMine(await api.myPredictions(s.token));
  }, [requireLogin]);

  const showPicks = () => {
    setPicksAsked((n) => n + 1);
    setTab('ranks');
    // On a phone the tabs are below the scoreboard.
    requestAnimationFrame(() => document.getElementById('tab-ranks')?.scrollIntoView({ block: 'start' }));
  };

  if (match.phase === 'loading') {
    return (
      <main className="full" aria-busy="true">
        <p role="status">Taking you to the ground…</p>
        <div className="skeleton board-skeleton" /><div className="skeleton" /><div className="skeleton" />
      </main>
    );
  }
  if (match.phase === 'failed' || !game) {
    return (
      <main className="full" role="alert">
        <h1>We can't reach the match</h1>
        <p>We keep trying in the background. Check your connection if this lasts more than a minute.</p>
        <button className="primary" onClick={() => location.reload()}>Try again now</button>
      </main>
    );
  }

  const panels = {
    live: <Feed match={match} onExplain={() => setGlossary(true)} />,
    card: <><MatchGraph balls={match.balls} /><Scorecard game={game} /></>,
    chat: <Chat messages={match.chat} userId={session?.user.id} requireLogin={requireLogin} />,
    ranks: <Ranks key={picksAsked} rows={match.leaderboard} mine={mine} game={match.balls.at(-1)!.game} startOnPicks={picksAsked > 0}
      session={session} requireLogin={requireLogin} />,
    ask: <Ask />,
  };

  return (
    <>
      <header className="top">
        <h1>Krikbuzz <span>Live</span></h1>
        <p className="online">{match.online > 0 && `${match.online.toLocaleString('en-IN')} watching`}</p>
        {session
          ? <button onClick={() => setSession(null)} aria-label={`Log out ${session.user.name}`}>Log out</button>
          : <button onClick={() => void requireLogin(false)}>Log in</button>}
      </header>
      <main className="layout" data-tab={tab}>
        <div className="stage">
          <Scoreboard match={match} game={game} />
          {news && <CatchUpCard news={news} onClose={closeNews} />}
          <Predict match={match} mine={mine} loggedIn={session !== null} userId={session?.user.id}
            onPredict={predict} onShowPicks={showPicks} />
          {session?.user.role === 'admin' && <AdminBar token={session.token} />}
        </div>
        <Tabs tabs={TABS} current={tab} onChange={(id) => { setPicksAsked(0); setTab(id); }} panels={panels} />
      </main>
      <Announcer match={match} />
      {answerLogin && <AuthDialog startAsNew={loginAsNew} onClose={() => closeLogin(null)} onDone={closeLogin} />}
      {glossary && <Glossary onClose={() => setGlossary(false)} />}
    </>
  );
}

function AdminBar({ token }: { token: string }) {
  const [note, setNote] = useState('');
  return (
    <div className="admin">
      <button onClick={() => {
        api.simulate(token, 6).then(() => setNote('Six quick balls on the way.'), (e: Error) => setNote(e.message));
      }}>Bowl 6 quick balls</button>
      <span role="status">{note || 'Admin only'}</span>
    </div>
  );
}
