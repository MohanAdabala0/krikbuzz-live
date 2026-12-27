import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/pool.js';

export interface Provider {
  name: string;
  /** Address of an OpenAI-style "chat completions" endpoint. Gemini and Groq both offer one. */
  url: string;
  key: string;
  model: string;
}

export type Purpose = 'commentary' | 'ask' | 'moderation' | 'summary';
export type DailyLimits = Record<Purpose, number>;

interface Request<T extends z.ZodType> {
  purpose: Purpose;
  system: string;
  /** Always sent as data in its own message, never mixed into the instructions. */
  data: unknown;
  schema: T;
  /** For all providers together. */
  timeoutMs: number;
  maxTokens: number;
  /** How often to ask one provider when it is overloaded or slow. The tries share the time. */
  tries?: number;
}

/** Google starts a new day of free requests at midnight in California, so we count in the same days. */
const TODAY = `(now() AT TIME ZONE 'America/Los_Angeles')::date`;

/** One slow answer is normal. This many failures in a row means the service is down. */
const FAILURES_BEFORE_REST = 3;

/** Just the part of a provider's reply that we use. */
const reply = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).partial().optional(),
});

/**
 * The only door to AI models. It returns checked data, or null if AI is
 * unavailable for any reason. It never throws, so every caller must have a
 * plan for null, and no AI problem can break the app.
 */
export class Ai {
  /** Providers that failed recently are left alone until this time. */
  private readonly restingUntil = new Map<string, number>();
  private readonly failuresInARow = new Map<string, number>();
  /** What came of each request since this server started. Counts only, so it is safe to show anyone. */
  private readonly outcomes: Record<string, Record<string, number>> = {};

  constructor(
    private readonly db: Db,
    private readonly log: FastifyBaseLogger,
    private readonly providers: readonly Provider[],
    private readonly limits: DailyLimits,
  ) {}

  get enabled(): boolean { return this.providers.length > 0; }

  /** The last few commentary lines that failed the fact check, so anyone can see what it catches. */
  private readonly thrownAway: { line: string; what: string; wrong: string }[] = [];

  showThrownAway(example: { line: string; what: string; wrong: string }): void {
    this.thrownAway.push(example);
    if (this.thrownAway.length > 12) this.thrownAway.shift();
  }

  report() {
    return { model: this.providers[0]?.model ?? null, sinceStart: this.outcomes, thrownAway: this.thrownAway };
  }

  count(purpose: Purpose, outcome: string): void {
    const counts = (this.outcomes[purpose] ??= {});
    counts[outcome] = (counts[outcome] ?? 0) + 1;
  }

  async json<T extends z.ZodType>(request: Request<T>): Promise<z.infer<T> | null> {
    const ready = this.providers.filter((p) => (this.restingUntil.get(p.name) ?? 0) <= Date.now());
    if (ready.length === 0) {
      if (this.enabled) this.count(request.purpose, 'skipped, resting');
      return null;
    }
    try {
      if (!(await this.withinBudget(request.purpose))) {
        this.count(request.purpose, 'skipped, daily limit');
        return null;
      }
    } catch (err) {
      this.log.warn({ err }, 'could not check the AI budget');
      return null;
    }
    const deadline = Date.now() + request.timeoutMs;
    for (const [i, provider] of ready.entries()) {
      // Share what is left of the time, so a slow first choice leaves room for the backup.
      const share = (deadline - Date.now()) / (ready.length - i);
      const tries = request.tries ?? 1;
      for (let attempt = 1; attempt <= tries; attempt += 1) {
        const result = await this.ask(provider, request, share / tries);
        if (result !== 'busy') {
          if (result !== null) return result;
          break;
        }
        const failures = (this.failuresInARow.get(provider.name) ?? 0) + 1;
        this.failuresInARow.set(provider.name, failures);
        if (failures >= FAILURES_BEFORE_REST) {
          this.rest(provider, 15);
          break;
        }
        if (attempt < tries) await new Promise((r) => setTimeout(r, 200));
      }
    }
    return null;
  }

  private async ask<T extends z.ZodType>(p: Provider, r: Request<T>, timeoutMs: number): Promise<z.infer<T> | 'busy' | null> {
    try {
      const { $schema: _unused, ...schema } = z.toJSONSchema(r.schema);
      const response = await fetch(p.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
        // Whole milliseconds only: Node refuses to start a timer of 499.5.
        signal: AbortSignal.timeout(Math.max(1, Math.floor(timeoutMs))),
        body: JSON.stringify({
          model: p.model,
          reasoning_effort: 'low',
          max_completion_tokens: r.maxTokens,
          messages: [
            { role: 'system', content: r.system },
            { role: 'user', content: JSON.stringify(r.data) },
          ],
          response_format: { type: 'json_schema', json_schema: { name: r.purpose, strict: true, schema } },
        }),
      });
      if (!response.ok) {
        this.count(r.purpose, `refused, ${response.status}`);
        this.log.warn({ provider: p.name, purpose: r.purpose, status: response.status }, 'AI request refused');
        await response.body?.cancel();
        if (response.status >= 500) return 'busy';
        const wait = Number(response.headers.get('retry-after'));
        this.rest(p, response.status === 429 ? Math.min(3600, wait > 0 ? wait : 30) : 15);
        return null;
      }
      this.failuresInARow.delete(p.name);
      const { choices, usage } = reply.parse(await response.json());
      this.recordTokens(r.purpose, usage?.prompt_tokens ?? 0, usage?.completion_tokens ?? 0);
      const answer = r.schema.parse(JSON.parse(choices[0]!.message.content));
      this.count(r.purpose, 'answered');
      return answer;
    } catch (error) {
      const name = (error as Error).name;
      // The name only. The full error could repeat a fan's message into the logs.
      this.log.warn({ provider: p.name, purpose: r.purpose, reason: name }, 'AI request failed');
      const unusable = name === 'ZodError' || name === 'SyntaxError';
      this.count(r.purpose, unusable ? 'unusable answer' : name === 'TimeoutError' ? 'too slow' : 'no connection');
      return unusable ? null : 'busy';
    }
  }

  private rest(provider: Provider, seconds: number): void {
    this.restingUntil.set(provider.name, Date.now() + seconds * 1000);
  }

  /** Counts this request and says whether today's allowance still covers it. */
  private async withinBudget(purpose: Purpose): Promise<boolean> {
    const { rows } = await this.db.query<{ requests: number }>(
      `INSERT INTO ai_usage (day, purpose, requests) VALUES (${TODAY}, $1, 1)
       ON CONFLICT (day, purpose) DO UPDATE SET requests = ai_usage.requests + 1 RETURNING requests`, [purpose]);
    return rows[0]!.requests <= this.limits[purpose];
  }

  private recordTokens(purpose: Purpose, input: number, output: number): void {
    this.db.query(
      `UPDATE ai_usage SET tokens_in = tokens_in + $2, tokens_out = tokens_out + $3
       WHERE day = ${TODAY} AND purpose = $1`, [purpose, input, output],
    ).catch((err: unknown) => this.log.warn({ err }, 'could not record AI usage'));
  }
}
