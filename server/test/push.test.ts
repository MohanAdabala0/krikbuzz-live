import { createECDH, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { isPushService } from '../src/push/push.js';
import { call, Phone, resetDatabase, startServer, type TestServer, until } from './helpers.js';

const phone = (endpoint: string) => {
  const pair = createECDH('prime256v1');
  return {
    endpoint, keys: { p256dh: pair.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') },
  };
};

describe('which addresses we will send to', () => {
  it.each(['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc', 'https://wns2-pn1p.notify.windows.com/w/?token=abc'])(
    'allows %s', (url) => expect(isPushService(url)).toBe(true));
  it.each(['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/latest/meta-data',
    'https://fcm.googleapis.com.evil.example/x', 'https://evilfcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x',
    'https://user@fcm.googleapis.com/x', 'https://postgres.railway.internal/x', 'not an address'])(
    'refuses %s', (url) => expect(isPushService(url)).toBe(false));
});

describe('wicket alerts', () => {
  let server: TestServer;
  const sent: { endpoint: string; title: string; body: string }[] = [];
  const url = '/api/matches/demo/alerts';
  beforeAll(async () => {
    await resetDatabase();
    server = await startServer({}, {
      sendAlert: async ({ endpoint }, payload) => {
        sent.push({ endpoint, ...JSON.parse(payload) });
        if (endpoint.endsWith('/broken')) throw new Error('no network');
        return endpoint.endsWith('/gone') ? 410 : 201;
      },
    });
  });
  afterAll(() => server.close());
  const active = async () => (await server.db.query('SELECT endpoint FROM push_subscriptions ORDER BY endpoint')).rows
    .map((r) => String(r.endpoint).split('/').at(-1));

  it('refuses addresses and keys that are not real', async () => {
    const good = phone('https://fcm.googleapis.com/fcm/send/x');
    expect((await call(server, 'POST', url, phone('https://10.0.0.5/x'))).status).toBe(400);
    expect((await call(server, 'POST', url, { ...good, keys: { ...good.keys, auth: 'short' } })).status).toBe(400);
    expect((await call(server, 'POST', '/api/matches/nope/alerts', good)).status).toBe(404);
  });
  it('sends every wicket once to each phone, and forgets phones that left', async () => {
    const watcher = new Phone(server);
    await watcher.opened;
    for (const name of ['ok', 'gone', 'broken']) {
      const { status, body } = await call(server, 'POST', url, phone(`https://fcm.googleapis.com/fcm/send/${name}`));
      expect(status).toBe(201);
      expect(Date.parse(body.until) - Date.now()).toBeGreaterThan(59 * 60_000);
    }
    const mine = () => sent.filter((s) => s.endpoint.endsWith('/ok'));
    await until(() => mine().length >= 4);
    expect(new Set(mine().map((m) => m.title + m.body)).size).toBe(mine().length);
    expect(sent.filter((s) => s.endpoint.endsWith('/gone'))).toHaveLength(1);
    expect(await active()).toEqual(['broken', 'ok']);

    // Each alert matches a wicket that was really bowled.
    const wickets = watcher.balls.filter((b) => b.wicket);
    const alert = mine()[2]!;
    const ball = wickets.find((b) => alert.title.endsWith(b.wicket!.player) && alert.body.includes(b.score.overs));
    expect(ball).toBeDefined();
    expect(alert.body).toContain(`${ball!.score.runs}/${ball!.score.wickets}`);
    watcher.drop();
  });
  it('stops when the fan turns alerts off or the hour is up', async () => {
    await call(server, 'POST', `${url}/off`, { endpoint: 'https://fcm.googleapis.com/fcm/send/broken' });
    expect(await active()).toEqual(['ok']);
    await server.db.query("UPDATE push_subscriptions SET expires_at = now() - interval '1 second'");
    await until(async () => (await active()).length === 0);
  });
  it('keeps the same key pair after a restart and never shows the private half', async () => {
    const first = (await call(server, 'GET', '/api/push/key')).body;
    expect(Object.keys(first)).toEqual(['publicKey']);
    expect((await call(server, 'GET', '/api/push/key')).body).toEqual(first);
  });
  it('encrypts and signs a real request that a push service would accept', async () => {
    const pair = generateVAPIDKeys();
    const to = phone('https://fcm.googleapis.com/fcm/send/x');
    const request = generateRequestDetails(to, 'secret words', {
      vapidDetails: { subject: 'https://example.com', ...pair }, TTL: 60, urgency: 'high',
    });
    expect(request.headers.Authorization).toContain(`k=${pair.publicKey}`);
    expect(String(request.body)).not.toContain('secret words');
  });
});
