import { buildApp } from './app.js';
import { config } from './config.js';
import { migrate } from './lib/migrate.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = buildApp();

async function shutdown(code) {
  setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
  await app.close();
  process.exit(code);
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => {
    app.log.info({ signal }, 'shutting down');
    shutdown(0);
  });
}

try {
  app.log.info({ applied: await migrate() }, 'migrations done');
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (err) {
  app.log.fatal({ err }, 'startup failed');
  await shutdown(1);
}
