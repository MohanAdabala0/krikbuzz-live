import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { brokenRule } from '../chat/moderation.js';
import type { Db } from '../db/pool.js';
import { ApiError, parse } from '../errors.js';
import { checkPassword, hashPassword } from './passwords.js';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

const TOKEN_LIFETIME = '24h';
const ISSUER = 'krikbuzz-live';
const MAX_FAILURES = 10;
const LOCK_MINUTES = 15;

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z.string().min(8, 'must be at least 8 characters').max(128);
// Unknown fields, such as "role", are dropped here and never reach the database.
const signupBody = z.object({
  email,
  password,
  // No control or invisible characters: they can make one name imitate another.
  name: z.string().trim().min(1).max(40).regex(/^[^\p{C}]+$/u, 'has characters that are not allowed'),
});
const loginBody = z.object({ email, password: z.string().min(1).max(128) });

/**
 * Limits password guesses for each email and address together. A try is
 * counted before the password is checked, so guesses sent at the same moment
 * cannot slip past the limit. The count is in the database, shared by all servers.
 */
class LoginAttempts {
  constructor(private readonly db: Db) {}

  private key(email: string, ip: string): Buffer {
    return createHash('sha256').update(`${email}|${ip}`).digest();
  }
  async count(email: string, ip: string): Promise<void> {
    const { rows } = await this.db.query<{ tries: number }>(
      `INSERT INTO login_attempts AS a (key, tries, until) VALUES ($1, 1, now() + make_interval(mins => $2))
       ON CONFLICT (key) DO UPDATE SET
         tries = CASE WHEN a.until > now() THEN a.tries + 1 ELSE 1 END,
         until = CASE WHEN a.until > now() THEN a.until ELSE excluded.until END
       RETURNING tries`, [this.key(email, ip), LOCK_MINUTES]);
    if (rows[0]!.tries > MAX_FAILURES) {
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`);
    }
  }
  /** After a correct password. Also throws away counts that have run out. */
  async clear(email: string, ip: string): Promise<void> {
    await this.db.query('DELETE FROM login_attempts WHERE key = $1 OR until <= now()', [this.key(email, ip)]);
  }
}

export class Auth {
  private readonly key: Uint8Array;
  private readonly attempts: LoginAttempts;

  constructor(private readonly db: Db, secret: string) {
    this.key = new TextEncoder().encode(secret);
    this.attempts = new LoginAttempts(db);
  }

  private async issueToken(user: User): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id).setIssuer(ISSUER).setIssuedAt().setExpirationTime(TOKEN_LIFETIME)
      .sign(this.key);
  }

  async signup(body: unknown) {
    const input = parse(signupBody, body);
    // Names appear in chat and on the leaderboard, so they follow the chat rules.
    if (brokenRule(input.name)) throw new ApiError(422, 'NAME_BLOCKED', 'Please choose a different name.');
    const { rows } = await this.db.query<User>(
      `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING id, email, name, role`,
      [input.email, input.name, await hashPassword(input.password)]);
    const user = rows[0];
    if (!user) throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
    return { token: await this.issueToken(user), user };
  }

  async login(body: unknown, ip: string) {
    const input = parse(loginBody, body);
    await this.attempts.count(input.email, ip);
    const { rows } = await this.db.query<User & { password_hash: string }>(
      'SELECT id, email, name, role, password_hash FROM users WHERE email = $1', [input.email]);
    const found = rows[0];
    if (!(await checkPassword(found?.password_hash ?? null, input.password)) || !found) {
      // The same words whether the email or the password was wrong.
      throw new ApiError(401, 'BAD_CREDENTIALS', 'Wrong email or password.');
    }
    await this.attempts.clear(input.email, ip);
    const { password_hash: _secret, ...user } = found;
    return { token: await this.issueToken(user), user };
  }

  /**
   * Works out who is calling. The token only proves the user id. The role is
   * read from the database every time, so a token can never grant admin.
   */
  async requireUser(request: FastifyRequest): Promise<User> {
    const denied = () => new ApiError(401, 'NOT_LOGGED_IN', 'Please log in.');
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) throw denied();
    let id: string | undefined;
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'], issuer: ISSUER });
      id = payload.sub;
    } catch {
      throw denied();
    }
    const { rows } = await this.db.query<User>('SELECT id, email, name, role FROM users WHERE id = $1', [id]);
    if (!rows[0]) throw denied();
    return rows[0];
  }

  async requireAdmin(request: FastifyRequest): Promise<User> {
    const user = await this.requireUser(request);
    if (user.role !== 'admin') throw new ApiError(403, 'ADMIN_ONLY', 'Only an admin can do this.');
    return user;
  }

  /** The only way to become an admin: the server's own settings. */
  async ensureAdmin(adminEmail: string, adminPassword: string): Promise<void> {
    await this.db.query(
      `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Match admin', $2, 'admin')
       ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin'`,
      [adminEmail.toLowerCase(), await hashPassword(adminPassword)]);
  }
}

export function authRoutes(app: FastifyInstance, auth: Auth, clientIp: (request: IncomingMessage) => string): void {
  const limit = { config: { rateLimit: { max: 100, timeWindow: '1 minute' } } };
  app.post('/api/auth/signup', limit, async (request, reply) =>
    reply.code(201).send(await auth.signup(request.body)));
  app.post('/api/auth/login', limit, async (request) => auth.login(request.body, clientIp(request.raw)));
  app.get('/api/auth/me', async (request) => ({ user: await auth.requireUser(request) }));
}
