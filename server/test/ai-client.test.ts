import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Ai } from '../src/ai/client.js';
import { FakeAi } from './fake-ai.js';
import { call, resetDatabase, startServer, type TestServer } from './helpers.js';

let server: TestServer;
let service: FakeAi;
beforeAll(resetDatabase);
beforeEach(async () => {
  service = await new FakeAi().start();
  server = await startServer({}, { runDemo: false, providers: [service.provider()] });
});
afterEach(async () => { await server.close(); service.stop(); });

const schema = z.object({ ok: z.boolean() });
const ask = (ai: Ai, tries: number) =>
  ai.json({ purpose: 'commentary', system: '', data: {}, schema, timeoutMs: 1_000, maxTokens: 10, tries });
const client = () => new Ai(server.db, server.app.log, [service.provider()], { commentary: 100, ask: 0, moderation: 0, summary: 0 });

describe('the AI client', () => {
  it('asks once more when the service is overloaded', async () => {
    service.reply = () => (service.calls.length === 1 ? 503 : { ok: true });
    const ai = client();
    expect(await ask(ai, 2)).toEqual({ ok: true });
    expect(ai.report().sinceStart).toEqual({ commentary: { 'refused, 503': 1, answered: 1 } });
  });
  it('gives up after its tries, and leaves the service alone after three failures in a row', async () => {
    service.reply = () => 503;
    const ai = client();
    expect(await ask(ai, 2)).toBeNull();
    expect(await ask(ai, 2)).toBeNull();
    expect(await ask(ai, 2)).toBeNull();
    expect(service.calls).toHaveLength(3);
    expect(ai.report().sinceStart.commentary).toEqual({ 'refused, 503': 3, 'skipped, resting': 1 });
  });
  it('does not let one slow answer stop the next request', async () => {
    service.reply = () => (service.calls.length === 1 ? 'hang' : { ok: true });
    const ai = client();
    expect(await ask(ai, 1)).toBeNull();
    expect(await ask(ai, 1)).toEqual({ ok: true });
  });
  it('asks even when the time left is not a whole number of milliseconds', async () => {
    service.reply = () => ({ ok: true });
    const answer = await client().json({
      purpose: 'commentary', system: '', data: {}, schema, timeoutMs: 999.5, maxTokens: 10,
    });
    expect(answer).toEqual({ ok: true });
  });
  it('does not push a service that says we asked too often', async () => {
    service.reply = () => 429;
    expect(await ask(client(), 2)).toBeNull();
    expect(service.calls).toHaveLength(1);
  });
  it('shows counts to anyone, and nothing else', async () => {
    service.reply = () => ({ lookups: ['score'], player: null });
    await call(server, 'POST', '/api/matches/demo/ask', { question: 'my secret question' });
    const { status, body } = await call(server, 'GET', '/api/ai');
    expect(status).toBe(200);
    expect(JSON.stringify(body)).not.toMatch(/secret|key/);
  });
});
