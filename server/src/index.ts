import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig(process.env);
const running = await createApp(config);
await running.app.listen({ port: config.PORT, host: '0.0.0.0' });

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    running.app.log.info({ signal }, 'shutting down');
    // If something hangs, leave anyway. The next start resumes from the last saved ball.
    setTimeout(() => process.exit(1), 10_000).unref();
    void running.close().then(() => process.exit(0));
  });
}
