/**
 * The contest's realtime test, run by us first.
 *
 *   npm run loadtest -- https://your-app.example 50 60
 *                       address                  fans seconds
 *
 * Fans connect and a fifth of them keep dropping their connection. The test
 * passes if every fan got every ball, in order, once, and within a second.
 */
import WebSocket from 'ws';

const [base = 'http://localhost:8080', fanCount = '50', seconds = '60'] = process.argv.slice(2);
const FANS = Number(fanCount);
const wsBase = base.replace(/^http/, 'ws').replace(/\/$/, '');

interface Arrival { seq: number; at: number; bowledAt: number; live: boolean }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Fan {
  readonly arrivals: Arrival[] = [];
  private socket!: WebSocket;
  private liveFrom = Infinity;
  constructor(private last: number | null) {}

  connect(): Promise<void> {
    const since = this.last === null ? '' : `&since=${this.last}`;
    const socket = new WebSocket(`${wsBase}/ws?matchId=demo${since}`);
    this.socket = socket;
    return new Promise((resolve, reject) => {
      socket.on('error', reject);
      socket.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'hello') { this.liveFrom = m.lastSeq; this.last ??= m.lastSeq; resolve(); }
        if (m.type !== 'ball') return;
        this.last = m.seq;
        this.arrivals.push({ seq: m.seq, at: Date.now(), bowledAt: Date.parse(m.at), live: m.seq > this.liveFrom });
      });
    });
  }
  drop() { this.socket.removeAllListeners('message'); this.socket.terminate(); }
}

// Everyone starts from the same ball, so everyone should end with the same list.
const probe = new Fan(null);
await probe.connect();
const start = (await (await fetch(`${base.replace(/\/$/, '')}/api/matches/demo`)).json() as any).match.lastSeq as number;
probe.drop();

const fans = Array.from({ length: FANS }, () => new Fan(start));
await Promise.all(fans.map((f) => f.connect()));
console.log(`${FANS} fans connected, watching for ${seconds} seconds`);

const end = Date.now() + Number(seconds) * 1000;
await Promise.all(fans.filter((_, i) => i % 5 === 0).map(async (fan, i) => {
  while (Date.now() < end - 6000) {
    await wait(3000 + i * 317);
    fan.drop();
    await wait(1000 + i * 411);
    await fan.connect();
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
const delay = stats(live.map((a) => a.at - a.bowledAt));
const spread = stats(live.map((a) => a.at - firstSeen.get(a.seq)!));
const times = [...firstSeen.values()].sort((a, b) => a - b);
const gaps = stats(times.slice(1).map((t, i) => t - times[i]!));

console.log(`balls: ${expected.length}, live deliveries: ${live.length}`);
console.log('ms from bowled to received  ', delay);
console.log('ms between first and last fan', spread);
console.log('ms between balls            ', gaps);
console.log(`fans with a gap, repeat or wrong order: ${broken.length}`);
const pass = expected.length > 0 && broken.length === 0 && delay.max! < 1000 && gaps.max! < 3000;
console.log(pass ? 'PASS' : 'FAIL');
process.exit(pass ? 0 : 1);
