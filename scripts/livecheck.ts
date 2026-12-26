/**
 * Checks every contract endpoint on a running site, the way the contest would.
 *
 *   npm run livecheck -- https://your-app.example
 *
 * It creates one fan account called "Test fan" and sends one chat message.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { overAfter } from '../shared/cricket/overs.js';

const base = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
let failed = 0;

function check(name: string, ok: boolean, detail: unknown = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  -> ${JSON.stringify(detail).slice(0, 300)}`}`);
}

async function call(method: string, path: string, body?: unknown, token?: string, headers: Record<string, string> = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...headers,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await response.json().catch(() => null);
  return { status: response.status, data, headers: response.headers };
}

const demo = '/api/matches/demo';

const health = await call('GET', '/api/health');
check('health', health.status === 200 && health.data?.status === 'ok', health);

const account = { email: `test-${randomUUID()}@example.com`, password: randomUUID(), name: 'Test fan' };
const signup = await call('POST', '/api/auth/signup', { ...account, role: 'admin' });
check('signup returns token and user', Boolean(signup.data?.token && signup.data?.user), signup);
check('signup cannot choose the admin role', signup.data?.user?.role === 'fan', signup.data?.user);
check('second signup is refused', (await call('POST', '/api/auth/signup', account)).status === 409);
const login = await call('POST', '/api/auth/login', account);
check('login returns token and user', Boolean(login.data?.token && login.data?.user), login);
check('wrong password is refused', (await call('POST', '/api/auth/login', { ...account, password: 'wrong' })).status === 401);
const token = login.data?.token as string;

const list = await call('GET', '/api/matches');
check('match list has demo', list.data?.matches?.some((m: any) => m.id === 'demo'), list);
const { data: { match } } = await call('GET', demo);

const since = Math.max(0, match.lastSeq - 10);
const { data: { balls } } = await call('GET', `${demo}/balls?since=${since}`);
check('balls are after since, in order, no gaps', balls.length > 0 && balls.every((b: any, i: number) => b.seq === since + 1 + i), balls.map((b: any) => b.seq));

const seqs = await new Promise<number[]>((resolve, reject) => {
  const got: number[] = [];
  const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
  socket.on('error', reject);
  socket.on('message', (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === 'ball') got.push(m.seq);
  });
  setTimeout(() => { socket.close(); resolve(got); }, 7_000);
});
check('websocket replays, then stays live', seqs.length > 10 && seqs.every((s, i) => s === since + 1 + i), seqs);

const { data: { match: now } } = await call('GET', demo);
// An over can start while we check, so guess the over after the next one. It is open too.
const open = now.nextOver && overAfter(now.nextOver);
if (open) {
  const guess = (over: object, bucket = '6-10', t: string | undefined = token) =>
    call('POST', `${demo}/predictions`, { ...open, ...over, bucket }, t);
  const refused = await call('POST', `${demo}/predictions`, { ...open, bucket: '6-10' });
  check('prediction needs a login', refused.status === 401, refused);
  const first = await guess({});
  check('prediction for an open over', first.status === 201, first);
  const again = await guess({}, '11+');
  check('second prediction is refused', again.status === 409, again);
  const unknown = await guess({}, '7-9');
  check('unknown bucket is refused', unknown.status === 400, unknown);
  if (now.nextOver.over > 1) {
    const late = await guess({ ...now.nextOver, over: now.nextOver.over - 1 });
    check('started over is locked', late.status === 409, late);
  }
} else console.log('skip predictions: this is the end of a game');
check('leaderboard', Array.isArray((await call('GET', `${demo}/leaderboard`)).data?.leaderboard));

const say = (text: string) => call('POST', `${demo}/chat`, { text }, token);
check('chat needs a login', (await call('POST', `${demo}/chat`, { text: 'hi' })).status === 401);
const said = await say('Hello from the live check');
check('chat message', said.status === 201, said);
check('abuse gets 422', (await say('you are a bastard')).status === 422);
const burst = await Promise.all(Array.from({ length: 6 }, () => say('you are a bastard')));
check('sixth message in ten seconds gets 429', burst.some((r) => r.status === 429), burst.map((r) => r.status));

const top = await call('POST', `${demo}/ask`, { question: 'who is the top scorer?' });
check('ask answers', top.status === 200 && top.data?.answered === true, top.data);
console.log(`     "${top.data?.answer}"`);
const weather = await call('POST', `${demo}/ask`, { question: 'what is the weather in Delhi?' });
check('ask refuses what the data cannot say', weather.data?.answered === false, weather.data);

const missed = await call('GET', `${demo}/catch-up?since=${Math.max(0, now.lastSeq - 40)}`);
check('catch-up', missed.status === 200 && missed.data?.balls >= 40, missed);
check('win chance on every ball', balls.every((b: any) => b.winChance >= 0 && b.winChance <= 1));
const made = await call('POST', `${demo}/leagues`, { name: 'Live check' }, token);
check('start a league', made.status === 201, made);
const league = `/api/leagues/${made.data?.league?.id}`;
check('league table is for members', (await call('GET', `${league}/leaderboard`)).status === 401
  && (await call('GET', `${league}/leaderboard`, undefined, token)).status === 200);
check('leave the league', (await call('POST', `${league}/leave`, {}, token)).status === 200);
check('alerts have a key', (await call('GET', '/api/push/key')).data?.publicKey?.length === 87);
const { body: past } = await call('GET', `${demo}/results`);
const newest = past.results?.[0];
check('last matches, and the details of one', past.results?.length > 0
  && (await call('GET', `${demo}/results/${newest.game}`)).body.balls?.at(-1)?.score.runs === newest.teams[1].runs);

const inward = { endpoint: 'https://169.254.169.254/', keys: { p256dh: 'x', auth: 'x' } };
check('alerts refuse an address that is not a push service', (await call('POST', `${demo}/alerts`, inward)).status === 400);

check('simulate without a login', (await call('POST', `${demo}/simulate`, {})).status === 401);
check('simulate as a fan', (await call('POST', `${demo}/simulate`, {}, token)).status === 403);

// If an invented address were believed, every one of these would have a full allowance.
// Several tries, because our own requests may leave through more than one real address.
const left: number[] = [];
let limit = 0;
for (let i = 1; i <= 10; i++) {
  const invented = `203.0.113.${Math.ceil(Math.random() * 250)}`;
  const r = await call('GET', '/api/health', undefined, undefined, {
    'x-forwarded-for': invented, 'x-real-ip': invented,
  });
  limit = Number(r.headers.get('x-ratelimit-limit'));
  left.push(Number(r.headers.get('x-ratelimit-remaining')));
}
check('a faked address does not reset the rate limit', left.some((n) => n < limit - 1), left);

const recent = (await call('GET', `${demo}/balls?since=${Math.max(0, now.lastSeq - 30)}`)).data.balls as any[];
const count = (source: string) => recent.filter((b) => b.commentary?.source === source).length;
console.log(`info commentary on recent balls: ${count('ai')} by AI, ${count('auto')} by template`);

console.log(failed === 0 ? 'PASS' : `FAIL: ${failed} checks`);
process.exit(failed === 0 ? 0 : 1);
