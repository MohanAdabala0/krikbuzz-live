import { z } from 'zod';

// Hosts often define an unused variable as an empty string. Treat that as "not set".
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  PORT: z.coerce.number().int().min(0).default(8080),
  BALL_INTERVAL_MS: z.coerce.number().int().min(10).default(2500),
  REDIS_URL: optional(z.string()),
  CLIENT_IP_HEADER: optional(z.string().toLowerCase()),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  ADMIN_EMAIL: optional(z.email()),
  ADMIN_PASSWORD: optional(z.string().min(12)),
  // AI is optional. Without a key the app still works, using templates and word rules.
  GEMINI_API_KEY: optional(z.string()),
  GEMINI_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GROQ_API_KEY: optional(z.string()),
  GROQ_MODEL: z.string().default('openai/gpt-oss-20b'),
  /** "watched" writes AI commentary only while a fan is connected. "always" never pauses. */
  AI_COMMENTARY: z.enum(['watched', 'always']).default('watched'),
  /** Gemini's free tier allows about 500 requests a day in all. This leaves some for questions, chat and summaries. */
  AI_DAILY_COMMENTARY: z.coerce.number().int().min(0).default(350),
  AI_DAILY_ASK: z.coerce.number().int().min(0).default(2000),
  AI_DAILY_MODERATION: z.coerce.number().int().min(0).default(5000),
  /** Older games lose their ball by ball record, to save disk space. 0 means nothing is ever deleted. */
  KEEP_GAMES: z.coerce.number().int().min(0)
    .refine((n) => n === 0 || n >= 10, 'must be 0, or 10 or more').default(500),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof schema>;

/** Stops the server at startup, with a clear reason, if a setting is missing or unsafe. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // Railway sets RAILWAY_ENVIRONMENT_NAME on every server, and puts the visitor's address in X-Real-IP.
  const CLIENT_IP_HEADER = env.CLIENT_IP_HEADER || (env.RAILWAY_ENVIRONMENT_NAME ? 'x-real-ip' : '');
  const parsed = schema.safeParse({ ...env, CLIENT_IP_HEADER });
  if (parsed.success) return parsed.data;
  // Name the setting and the problem, never the value: it may be a secret.
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Bad configuration:\n${problems.join('\n')}`);
}
