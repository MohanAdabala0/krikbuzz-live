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
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  ADMIN_EMAIL: optional(z.email()),
  ADMIN_PASSWORD: optional(z.string().min(12)),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof schema>;

/** Stops the server at startup, with a clear reason, if a setting is missing or unsafe. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = schema.safeParse(env);
  if (parsed.success) return parsed.data;
  // Name the setting and the problem, never the value: it may be a secret.
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Bad configuration:\n${problems.join('\n')}`);
}
