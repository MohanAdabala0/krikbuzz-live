/**
 * The contest's realtime test, run by us first.
 *
 *   npm run loadtest -- https://your-app.example 50 60
 *                       address                  fans seconds
 *
 * Fans connect and a fifth of them keep dropping their connection. The test
 * passes if every fan got every ball, in order, once, and within a second.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import WebSocket from 'ws';

const [base = 'http://localhost:8080', fanCount = '50', seconds = '60'] = process.argv.slice(2);
const FANS = Number(fanCount);
const wsBase = base.replace(/^http/, 'ws').replace(/\/$/, '');

interface Arrival { seq: number; at: number; bowledAt: number; live: boolean; server: string; sinceJoining: number }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Which servers answered. More than one means the work is shared. */
const servers = new Set<string>();
/** Attempts to come back that failed and were repeated. */
const retries: string[] = [];

class Fan {
  readonly arrivals: Arrival[] = [];
  private socket!: WebSocket;
  private liveFrom = Infinity;
  get connected() { return this.joined; }
  private joined = false;
  private joinedAt = 0;
  private server = '';
  private returning: Promise<void> | null = null;
  constructor(private last: number | null) {}

  connect(): Promise<void> {
    const since = this.last === null ? '' : `&since=${this.last}`;
    const socket = new WebSocket(`${wsBase}/ws?matchId=demo${since}`);
    this.socket = socket;
    socket.on('close', () => { if (this.joined && this.socket === socket) { this.joined = false; void this.reconnect(); } });
    return new Promise((resolve, reject) => {
      socket.on('unexpected-response', (_request, response) => reject(new Error(`refused with ${response.statusCode}`)));
      socket.on('error', reject);
      socket.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'hello') { this.joined = true; this.joinedAt = Date.now(); this.server = m.server; servers.add(m.server); this.liveFrom = m.lastSeq; this.last ??= m.lastSeq; resolve(); }
        if (m.type !== 'ball') return;
        this.last = m.seq;
        this.arrivals.push({ seq: m.seq, at: Date.now(), bowledAt: Date.parse(m.at), live: m.seq > this.liveFrom,
          server: this.server, sinceJoining: Date.now() - this.joinedAt });
      });
    });
  }
  drop() { this.joined = false; this.socket.removeAllListeners(); this.socket.on('error', () => {}); this.socket.terminate(); }

  /** Like the real app: keep trying, whatever the reason the connection went away, but only once at a time. */
  reconnect(): Promise<void> {
    return (this.returning ??= (async () => {
      for (;;) {
        try { return await this.connect(); } catch (err) { retries.push((err as Error).message); }
        await wait(500 + Math.random() * 500);
      }
    })().finally(() => { this.returning = null; }));
  }
}

// Everyone starts from the same ball, so everyone should end with the same list.
const probe = new Fan(null);
await probe.connect();
const start = (await (await fetch(`${base.replace(/\/$/, '')}/api/matches/demo`)).json() as any).match.lastSeq as number;
probe.drop();

const fans = Array.from({ length: FANS }, () => new Fan(start));
const refusals: string[] = [];
const noteRefusal = (err: Error) => { refusals.push(err.message); };
// Fifty at a time, so the test's own computer is not the thing being tested.
for (let i = 0; i < FANS; i += 50) await Promise.all(fans.slice(i, i + 50).map((f) => f.connect().catch(noteRefusal)));
if (refusals.length > 0) {
  console.log(`FAIL: ${refusals.length} of ${FANS} fans could not connect: ${[...new Set(refusals)].join(', ')}`);
  process.exit(1);
}
console.log(`${FANS} fans connected, watching for ${seconds} seconds`);
const testerLag = monitorEventLoopDelay({ resolution: 10 });
testerLag.enable();

const end = Date.now() + Number(seconds) * 1000;
await Promise.all(fans.filter((_, i) => i % 5 === 0).map(async (fan, i) => {
  while (Date.now() < end - 6000) {
    await wait(3000 + (i % 10) * 317);
    // A server may have dropped this fan already. Then they are on their way back.
    if (!fan.connected) continue;
    fan.drop();
    await wait(1000 + (i % 10) * 411);
    await fan.reconnect();
  }
}));
await wait(Math.max(0, end - Date.now()));

const final = Math.min(...fans.map((f) => f.arrivals.at(-1)?.seq ?? start));
const expected = Array.from({ length: final - start }, (_, i) => start + 1 + i);
const broken = fans.filter((f) =>
  JSON.stringify(f.arrivals.map((a) => a.seq).filter((s) => s <= final)) !== JSON.stringify(expected));

const live = fans.flatMap((f) => f.arrivals.filter((a) => a.live));
const firstSeen = new Map<number, number>();
for (const a of live) firstSeen.set(a.seq, Math.min(firstSeen.get(a.seq) ?? Infinity, a.at));
const stats = (values: number[]) => {
  const v = values.sort((a, b) => a - b);
  return { median: v[Math.floor(v.length / 2)], p99: v[Math.floor(v.length * 0.99)], max: v.at(-1) };
};
// This one compares two computers' clocks, so on a remote link it can be off by their difference.
// If balls seem to arrive before they were bowled, the clocks differ by at least that much, so take it off.
const clockGap = Math.min(0, ...live.map((a) => a.at - a.bowledAt));
const lateness = (a: Arrival) => a.at - a.bowledAt - clockGap;
const delay = stats(live.map(lateness));
const spread = stats(live.map((a) => a.at - firstSeen.get(a.seq)!));
const times = [...firstSeen.values()].sort((a, b) => a - b);
const gaps = stats(times.slice(1).map((t, i) => t - times[i]!));

console.log(`servers that answered: ${servers.size}`);
console.log(`balls: ${expected.length}, live deliveries: ${live.length}`);
console.log('ms from bowled to received  ', delay);
if (clockGap < 0) console.log(`  the two clocks differ by at least ${-clockGap} ms, so these times are measured from the fastest delivery`);
console.log('ms between first and last fan', spread);
console.log('ms between balls            ', gaps);
const late = live.filter((a) => lateness(a) >= 1000);
console.log(`deliveries over 1 second: ${late.length} of ${live.length}, on ${new Set(late.map((a) => a.seq)).size} different balls`);
for (const a of late.slice(0, 5)) {
  console.log(`  ball ${a.seq}: ${lateness(a)} ms, on server ${a.server}, ${a.sinceJoining} ms after that fan joined`);
}
console.log(`reconnections that needed another try: ${retries.length}${retries.length ? ` (${[...new Set(retries)].join(', ')})` : ''}`);
console.log(`longest pause on the computer running this test: ${Math.round(testerLag.max / 1e6)} ms`);
for (const f of broken.slice(0, 3)) console.log('  example:', f.arrivals.map((a) => a.seq).join(' '));
console.log(`fans with a gap, repeat or wrong order: ${broken.length}`);
const pass = expected.length > 0 && broken.length === 0 && delay.max! < 1000 && gaps.max! < 3000;
console.log(pass ? 'PASS' : 'FAIL');
process.exit(pass ? 0 : 1);
