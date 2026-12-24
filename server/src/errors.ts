import type { z } from 'zod';

/** An error whose message is safe to show to the person using the app. */
export class ApiError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
  }
}

/** Checks data from outside against a schema, or answers 400 saying which field is wrong. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0]!;
  const field = issue.path.join('.');
  throw new ApiError(400, 'INVALID_INPUT', field ? `${field}: ${issue.message}` : issue.message);
}
