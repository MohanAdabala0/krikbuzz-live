import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { brokenRule, brokenStrictRule } from '../src/chat/moderation.js';
import { FakeAi } from './fake-ai.js';
import { call, Phone, resetDatabase, startServer, type TestServer, until } from './helpers.js';

describe('word rules', () => {
  it.each(['what the fuck', 'FUUUCK', 'f u c k you', 'f.u.c.k', 'sh1t bowling', 'shit!', 'b1tch!!', 'tu chutiya hai', 'Bhen chod nahi, bhenchod', 'kill yourself', 'fück'])(
    'blocks %s', (text) => expect(brokenRule(text)).toBe(true));
  it.each(['what a killer shot!', 'Mumbai are getting smashed', 'he bowled a class spell', 'assassin of a bowler',
    'he is a six hitting machine', 'great catch, good over', '100 up in 10 overs!', 'I am on a roll', 'cocktail of yorkers'])(
    'allows %s', (text) => expect(brokenRule(text)).toBe(false));
  it.each(['I will find your house', 'I will hurt your family', 'you worthless beggar', 'join at bets.com'])(
    'also blocks %s while AI is unavailable', (text) => expect(brokenStrictRule(text)).toBe(true));
  it.each(['that bowler got smashed, killer over!', 'Mumbai will find a way', 'come on Mumbai!'])(
    'still allows %s while AI is unavailable', (text) => expect(brokenStrictRule(text)).toBe(false));
});

describe('chat', () => {
  let server: TestServer;
  let n = 0;
  let token: string;
  const ai = new FakeAi();
  const say = (text: unknown, t: string | undefined = token) =>
    call(server, 'POST', '/api/matches/demo/chat', { text }, t);

  beforeAll(async () => {
    await resetDatabase();
    await ai.start();
    server = await startServer({}, { runDemo: false, providers: [ai.provider()] });
  });
  afterAll(async () => { await server.close(); ai.stop(); });
  beforeEach(async () => {
    n += 1;
    ai.reply = ({ data }) => ({ allowed: !data.message.includes('meanie') });
    token = (await call(server, 'POST', '/api/auth/signup',
      { email: `fan${n}@example.com`, password: 'a-good-password', name: `Fan ${n}` })).body.token;
  });

  it('delivers an allowed message to everyone watching, and keeps it for later', async () => {
    const phone = new Phone(server);
    await phone.opened;
    const { status, body } = await say('  Great   start! ');
    expect(status).toBe(201);
    expect(body.message).toMatchObject({ text: 'Great start!', name: `Fan ${n}` });
    expect(body.message).not.toHaveProperty('email');
    await until(() => phone.messages.some((m) => m.type === 'chat' && m.message.id === body.message.id));
    const history = await call(server, 'GET', '/api/matches/demo/chat');
    expect(history.body.messages.at(-1)).toEqual(body.message);
    phone.drop();
  });

  it('blocks abuse with 422 and never shows it', async () => {
    const phone = new Phone(server);
    await phone.opened;
    expect((await say('you fucking idiot')).status).toBe(422);
    expect((await say('you are a meanie')).status).toBe(422);
    expect((await say('nice shot')).status).toBe(201);
    await until(() => phone.messages.some((m) => m.type === 'chat'));
    expect(phone.messages.filter((m) => m.type === 'chat').map((m) => m.message.text)).toEqual(['nice shot']);
    expect(JSON.stringify((await call(server, 'GET', '/api/matches/demo/chat')).body)).not.toMatch(/idiot|meanie/);
    phone.drop();
  });

  it('allows five messages in ten seconds, even when ten arrive together', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => say(`message ${i}`)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(5);
  });

  it('refuses strangers, empty messages and very long ones', async () => {
    expect((await call(server, 'POST', '/api/matches/demo/chat', { text: 'hi' })).status).toBe(401);
    expect((await say('  \u200b ')).status).toBe(400);
    expect((await say('x'.repeat(301))).status).toBe(400);
    expect((await say({ $ne: 1 })).status).toBe(400);
  });

  // Last, because a failed AI service is then left alone for a while.
  it('falls back to stricter word rules when AI is down', async () => {
    ai.reply = () => 503;
    expect((await say('what a match')).status).toBe(201);
    expect((await say('you are an idiot')).status).toBe(422);
    expect((await say('join www.free-tips.com')).status).toBe(422);
  });
  it('shows newcomers only recent messages', async () => {
    const { body } = await say('about the last game');
    const shown = async () => (await call(server, 'GET', '/api/matches/demo/chat')).body.messages.map((m: any) => m.text);
    expect(await shown()).toContain('about the last game');
    await server.db.query("UPDATE chat_messages SET created_at = now() - interval '4 hours' WHERE id = $1", [body.message.id]);
    // The list may be remembered for a second.
    await until(async () => !(await shown()).includes('about the last game'));
  });
});
