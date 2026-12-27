import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bucket, LeaderboardRow } from '../../shared/events.js';
import { gameFromEvents } from '../../shared/cricket/game.js';
import { api, type MyPrediction, type NextOver, RequestError, type Session } from './api.js';
import { Announcer } from './components/Announcer.js';
import { Ask, type Exchange } from './components/Ask.js';
import { AuthDialog } from './components/AuthDialog.js';
import { CatchUpCard } from './components/CatchUpCard.js';
import { Chat } from './components/Chat.js';
import { Feed } from './components/Feed.js';
import { Glossary } from './components/Glossary.js';
import { MatchGraph } from './components/MatchGraph.js';
import { runsRange } from './components/MyPicks.js';
import { Predict } from './components/Predict.js';
import { ProfileButton, ProfileDialog } from './components/Profile.js';
import { inviteCode, Ranks } from './components/Ranks.js';
import { Story } from './components/Story.js';
import { Results } from './components/Results.js';
import { Scoreboard } from './components/Scoreboard.js';
import { Scorecard } from './components/Scorecard.js';
import { Tabs } from './components/Tabs.js';
import { useCatchUp } from './useCatchUp.js';
import { useMatch } from './useMatch.js';
import { useSession } from './useSession.js';
import { useSpokenCommentary } from './useSpokenCommentary.js';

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
  const [place, setPlace] = useState<LeaderboardRow | null>(null);
  const [profile, setProfile] = useState(false);
  /** A short message at the bottom of the screen, gone after a few seconds. */
  const [toast, setToast] = useState('');
  const [glossary, setGlossary] = useState(false);
  /** Kept here, so the conversation is still there after a look at another tab. */
  const [asked, setAsked] = useState<Exchange[]>([]);
  const [results, setResults] = useState(false);
  /** Set while the login box is open. Called with the session, or null if the fan closed it. */
  const [loginAsNew, setLoginAsNew] = useState(true);
  const [loginFor, setLoginFor] = useState('');
  /** Opens Ranks on the fan's own picks. The number makes each tap count as a new request. */
  const [picksAsked, setPicksAsked] = useState(0);
  const [answerLogin, setAnswerLogin] = useState<((session: Session | null) => void) | null>(null);
  const [sound, toggleSound] = useSpokenCommentary(match.balls);
  const game = useMemo(() => gameFromEvents(match.balls), [match.balls]);

  const [news, closeNews] = useCatchUp(match.balls.at(-1)?.seq ?? 0, match.connection === 'live');

  const token = session?.token;
  const loadMine = useCallback(async () => {
    if (!token) { setMine([]); return setPlace(null); }
    try {
      const { predictions, standing } = await api.mine(token);
      setMine(predictions);
      setPlace(standing);
    } catch (error) {
      if (!(error instanceof RequestError && error.status === 401)) return;
      // The token expired or the account is gone.
      setSession(null);
      setToast('You were logged out. Please log in again.');
    }
  }, [token, setSession]);
  // The table is newer, but it holds only the first 20 fans.
  const standing = match.leaderboard.find((r) => r.userId === session?.user.id) ?? place;

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 5_000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Results are ready the moment an over ends. Also catch up after a reconnect.
  const waiting = useRef(false);
  waiting.current = mine.some((p) => p.points === null && !p.void);
  useEffect(() => { void loadMine(); }, [loadMine]);
  useEffect(() => { if (waiting.current) void loadMine(); }, [match.lastOver, match.connection, loadMine]);

  /**
   * The session, asking the fan to log in first if needed. Whatever they were
   * doing then simply continues, so a tapped prediction or typed message is not lost.
   */
  const requireLogin = useCallback((asNew = true, reason = ''): Promise<Session | null> => {
    if (session) return Promise.resolve(session);
    setLoginAsNew(asNew);
    setLoginFor(reason);
    return new Promise((resolve) => { setAnswerLogin(() => resolve); });
  }, [session]);

  const closeLogin = (result: Session | null) => {
    if (result) {
      setSession(result);
      setToast(`You're in, ${result.user.name}. Pick, chat and climb the table.`);
    }
    answerLogin?.(result);
    setAnswerLogin(null);
  };

  const predict = useCallback(async (over: NextOver, bucket: Bucket) => {
    const wasLoggedIn = session !== null;
    const s = await requireLogin(true,
      `Your pick, ${runsRange(bucket)} runs, is saved as soon as you're in, if over ${over.over} hasn't started by then.`);
    if (!s) return;
    try {
      await api.predict(s.token, { ...over, bucket });
    } catch (error) {
      if (!wasLoggedIn && error instanceof RequestError && error.code === 'OVER_LOCKED') {
        throw new RequestError(409, error.code, `Over ${over.over} began before you were in. Pick again for the next one.`);
      }
      throw error;
    }
    const latest = await api.mine(s.token);
    setMine(latest.predictions);
    setPlace(latest.standing);
  }, [requireLogin, session]);

  const logOut = () => {
    setProfile(false);
    setToast(`Goodbye, ${session?.user.name}. ${standing ? `Your ${standing.points} points are safe` : 'Your account is safe'} until you come back.`);
    setSession(null);
  };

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
    card: <><Scorecard game={game} balls={match.balls} /><MatchGraph balls={match.balls} />
      <Story balls={match.balls} complete={game.second?.complete ?? false} /></>,
    chat: <Chat messages={match.chat} userId={session?.user.id} requireLogin={requireLogin} />,
    ranks: <Ranks key={picksAsked} rows={match.leaderboard} mine={mine} game={match.balls.at(-1)!.game} startOnPicks={picksAsked > 0}
      session={session} requireLogin={requireLogin} />,
    ask: <Ask log={asked} setLog={setAsked} />,
  };

  return (
    <>
      <header className="top" data-user={session !== null}>
        <h1>Krikbuzz <span>Live</span></h1>
        <p className="online">{match.online > 0 && `${match.online.toLocaleString('en-IN')} watching`}</p>
        {session
          ? <ProfileButton name={session.user.name} points={standing?.points ?? 0} onClick={() => setProfile(true)} />
          : <button className="primary" onClick={() => void requireLogin(false)}>Log in</button>}
      </header>
      <main className="layout" data-tab={tab}>
        <div className="stage">
          {session?.user.role === 'admin' && <AdminBar token={session.token} />}
          <Scoreboard match={match} game={game} sound={sound} onToggleSound={toggleSound}
            onShowResults={() => setResults(true)} />
          {news && <CatchUpCard news={news} onClose={closeNews} />}
          <Predict match={match} mine={mine} loggedIn={session !== null} standing={standing}
            onPredict={predict} onShowPicks={showPicks} />
        </div>
        <Tabs tabs={TABS} current={tab} onChange={(id) => { setPicksAsked(0); setTab(id); }} panels={panels} />
      </main>
      <Announcer match={match} />
      {answerLogin && <AuthDialog reason={loginFor} startAsNew={loginAsNew} onClose={() => closeLogin(null)} onDone={closeLogin} />}
      {profile && session && (
        <ProfileDialog user={session.user} standing={standing} waiting={mine.some((p) => p.points === null && !p.void)}
          onClose={() => setProfile(false)} onShowPicks={() => { setProfile(false); showPicks(); }} onLogOut={logOut} />
      )}
      <div className="toast" role="status">{toast && <p>{toast}</p>}</div>
      {results && <Results latest={`${match.balls.at(-1)!.game} ${match.previousResult}`} onClose={() => setResults(false)} />}
      {glossary && <Glossary onClose={() => setGlossary(false)} />}
    </>
  );
}

/** The admin's one power: to bowl a few balls early. Only an admin sees it, and the server checks again. */
function AdminBar({ token }: { token: string }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(''), 5_000);
    return () => clearTimeout(timer);
  }, [note]);

  async function bowl() {
    setBusy(true);
    await api.simulate(token, 6).then(() => setNote('Six quick balls on the way.'), (e: Error) => setNote(e.message));
    setBusy(false);
  }
  return (
    <section className="admin" aria-label="Admin controls">
      <p><b>Admin</b><span role="status">{note || 'Speed up the match'}</span></p>
      <button className="primary" onClick={() => void bowl()} disabled={busy}>Bowl 6 quick balls</button>
    </section>
  );
}
