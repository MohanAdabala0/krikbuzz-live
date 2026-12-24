import type { IncomingMessage } from 'node:http';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { clientIp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { resetDatabase, startServer, type TestServer } from './helpers.js';

const settings = (env: Record<string, string>) => loadConfig({
  DATABASE_URL: 'postgres://unused', JWT_SECRET: 'test-secret-that-is-long-enough-123456', ...env,
});
const from = (headers: Record<string, string>) =>
  ({ socket: { remoteAddress: '10.0.0.1' }, headers }) as unknown as IncomingMessage;
const faked = { 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '203.0.113.9, 198.51.100.7' };

describe("the visitor's address", () => {
  it('ignores headers when no proxy is expected', () => {
    expect(clientIp(from(faked), settings({}))).toBe('10.0.0.1');
  });
  it('recognises Railway and reads the header it fills in', () => {
    const railway = settings({ RAILWAY_ENVIRONMENT_NAME: 'production', CLIENT_IP_HEADER: '', TRUST_PROXY_HOPS: '1' });
    expect(clientIp(from({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '198.51.100.7, 10.9.9.9' }), railway))
      .toBe('198.51.100.7');
    expect(clientIp(from({ 'x-real-ip': 'not an address' }), railway)).toBe('10.0.0.1');
    expect(clientIp(from({}), railway)).toBe('10.0.0.1');
  });
  it('counts proxies from the end, so an invented first entry is ignored', () => {
    expect(clientIp(from(faked), settings({ TRUST_PROXY_HOPS: '1' }))).toBe('198.51.100.7');
  });
});

describe('limits per visitor', () => {
  let server: TestServer | undefined;
  beforeAll(resetDatabase);
  afterEach(() => server?.close());

  it('gives two visitors behind the same proxy separate allowances', async () => {
    server = await startServer({ CLIENT_IP_HEADER: 'X-Real-IP' }, { runDemo: false });
    const left = async (ip: string) => {
      const response = await fetch(`${server!.http}/api/health`, { headers: { 'x-real-ip': ip } });
      return Number(response.headers.get('x-ratelimit-remaining'));
    };
    expect(await left('198.51.100.1')).toBe(599);
    expect(await left('198.51.100.1')).toBe(598);
    expect(await left('198.51.100.2')).toBe(599);
  });
});
