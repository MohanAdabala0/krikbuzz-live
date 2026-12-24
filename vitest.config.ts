import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts'],
    // Database tests share one Postgres, so files run one after another.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
