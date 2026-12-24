import type { AddressInfo } from 'node:net';
import pg from 'pg';
import WebSocket from 'ws';
import type { BallEvent, HelloEvent } from '../../shared/events.js';
import { createApp, type RunningApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const BASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://krikbuzz:krikbuzz@localhost:5432/krikbuzz_test';
/** Each test worker has its own database, so test files can run side by side. */
const DATABASE_NAME = `${new URL(BASE_URL).pathname.slice(1)}_${process.env.VITEST_POOL_ID ?? '0'}`;
const DATABASE_URL = Object.assign(new URL(BASE_URL), { pathname: `/${DATABASE_NAME}` }).href;
export const ADMIN = { email: 'admin@example.com', password: 'correct-horse-battery' };

/** Starts this worker with an empty database. Only ever touches names like krikbuzz_test_1. */
export async function resetDatabase(): Promise<void> {
  if (!/^\w+_test_\d+$/.test(DATABASE_NAME)) throw new Error(`${DATABASE_NAME} is not a test database`);
  const client = new pg.Client(BASE_URL);
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${DATABASE_NAME} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${DATABASE_NAME}`);
  await client.end();
}

export interface TestServer extends RunningApp {
  http: string;
  ws: string;
}

export async function startServer(
  env: Record<string, string> = {}, options: Parameters<typeof createApp>[1] = {},
): Promise<TestServer> {
  const running = await createApp(loadConfig({
    DATABASE_URL, JWT_SECRET: 'test-secret-that-is-long-enough-123456', LOG_LEVEL: 'silent',
    BALL_INTERVAL_MS: '20', ADMIN_EMAIL: ADMIN.email, ADMIN_PASSWORD: ADMIN.password, ...env,
  }), options);
  await running.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = running.app.server.address() as AddressInfo;
  return { ...running, http: `http://127.0.0.1:${port}`, ws: `ws://127.0.0.1:${port}` };
}

export async function call(
  server: TestServer, method: string, url: string, body?: unknown, token?: string,
): Promise<{ status: number; body: any }> {
  const response = await fetch(server.http + url, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: await response.json() };
}

/** A fan's phone: collects everything it is sent. */
export class Phone {
  readonly balls: BallEvent[] = [];
  readonly messages: any[] = [];
  hello: HelloEvent | null = null;
  readonly socket: WebSocket;
  readonly opened: Promise<void>;

  constructor(server: { ws: string }, since?: number, matchId = 'demo') {
    const query = since === undefined ? '' : `&since=${since}`;
    this.socket = new WebSocket(`${server.ws}/ws?matchId=${matchId}${query}`);
    this.socket.on('message', (raw) => {
      const message = JSON.parse(String(raw));
      this.messages.push(message);
      if (message.type === 'hello') this.hello = message;
      if (message.type === 'ball') this.balls.push(message);
    });
    this.opened = new Promise((resolve, reject) => {
      this.socket.on('open', resolve);
      this.socket.on('error', reject);
    });
  }
  get seqs() { return this.balls.map((b) => b.seq); }
  get lastSeq() { return this.balls.at(-1)?.seq ?? 0; }
  drop() { this.socket.terminate(); }
}

export async function until(check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

export const range = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
