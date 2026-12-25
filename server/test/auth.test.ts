import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, call, resetDatabase, startServer, type TestServer } from './helpers.js';

let server: TestServer;
beforeAll(async () => {
  await resetDatabase();
  server = await startServer({}, { runDemo: false });
});
afterAll(() => server.close());

const fan = { email: 'Fan@Example.com', password: 'a-good-password', name: 'Asha' };

describe('sign up and log in', () => {
  it('creates a fan and returns a token without leaking the password hash', async () => {
    const { status, body } = await call(server, 'POST', '/api/auth/signup', fan);
    expect(status).toBe(201);
    expect(body.token).toEqual(expect.any(String));
    expect(body.user).toEqual({ id: expect.any(String), email: 'fan@example.com', name: 'Asha', role: 'fan' });
  });
  it('ignores a role sent by the visitor', async () => {
    const { body } = await call(server, 'POST', '/api/auth/signup',
      { ...fan, email: 'sneaky@example.com', role: 'admin' });
    expect(body.user.role).toBe('fan');
  });
  it('refuses a second account for the same email in any letter case', async () => {
    expect((await call(server, 'POST', '/api/auth/signup', { ...fan, email: 'FAN@example.com' })).status).toBe(409);
  });
  it.each([
    ['bad email', { ...fan, email: 'nope' }],
    ['short password', { ...fan, email: 'x@example.com', password: 'short' }],
    ['no name', { ...fan, email: 'x@example.com', name: ' ' }],
    ['invisible characters in the name', { ...fan, email: 'x@example.com', name: 'Ash\u200ba' }],
  ])('refuses %s', async (_why, body) => {
    expect((await call(server, 'POST', '/api/auth/signup', body)).status).toBe(400);
  });
  it('logs in, and gives one answer for a wrong email or password', async () => {
    const good = await call(server, 'POST', '/api/auth/login', { email: fan.email, password: fan.password });
    expect(good.status).toBe(200);
    expect(good.body.user).not.toHaveProperty('password_hash');
    const wrongPassword = await call(server, 'POST', '/api/auth/login', { email: fan.email, password: 'wrong' });
    const wrongEmail = await call(server, 'POST', '/api/auth/login', { email: 'who@example.com', password: 'wrong' });
    expect(wrongPassword.status).toBe(401);
    expect(wrongEmail).toEqual(wrongPassword);
  });
  it('stops password guessing after ten failures', async () => {
    const guess = () => call(server, 'POST', '/api/auth/login', { email: 'target@example.com', password: 'guess' });
    for (let i = 0; i < 10; i++) expect((await guess()).status).toBe(401);
    expect((await guess()).status).toBe(429);
  });
  it('counts guesses sent at the same moment, and across two servers', async () => {
    const other = await startServer({}, { runDemo: false });
    const guesses = await Promise.all(Array.from({ length: 16 }, (_, i) => call(
      i % 2 ? server : other, 'POST', '/api/auth/login', { email: 'burst@example.com', password: 'guess' })));
    await other.close();
    expect(guesses.filter((g) => g.status === 401)).toHaveLength(10);
    expect(guesses.filter((g) => g.status === 429)).toHaveLength(6);
  });
  it('starts counting again after a correct password', async () => {
    const forgetful = { ...fan, email: 'forgetful@example.com' };
    await call(server, 'POST', '/api/auth/signup', forgetful);
    const login = (password: string) => call(server, 'POST', '/api/auth/login', { email: forgetful.email, password });
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 9; i++) expect((await login('wrong')).status).toBe(401);
      expect((await login(forgetful.password)).status).toBe(200);
    }
  });
});

describe('roles', () => {
  const simulate = (token?: string) => call(server, 'POST', '/api/matches/demo/simulate', {}, token);
  const login = async (who: { email: string; password: string }) =>
    (await call(server, 'POST', '/api/auth/login', who)).body.token as string;

  it('lets only an admin simulate', async () => {
    expect((await simulate()).status).toBe(401);
    expect((await simulate(await login(fan))).status).toBe(403);
    expect((await simulate(await login(ADMIN))).status).toBe(202);
  });
  it('refuses tampered and unsigned tokens', async () => {
    const [header, payload] = (await login(ADMIN)).split('.') as [string, string];
    const none = Buffer.from('{"alg":"none"}').toString('base64url');
    expect((await simulate(`${header}.${payload}.AAAA`)).status).toBe(401);
    expect((await simulate(`${none}.${payload}.`)).status).toBe(401);
  });
  it('takes admin away immediately, even with an old token', async () => {
    const token = await login(ADMIN);
    await server.db.query("UPDATE users SET role = 'fan' WHERE email = $1", [ADMIN.email]);
    expect((await simulate(token)).status).toBe(403);
  });
});
