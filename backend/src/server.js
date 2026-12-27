import { buildApp } from './app.js';
import { config } from './config.js';
import { migrate } from './lib/migrate.js';
import { ensureDemoAccounts } from './modules/auth/demo.js';
import { ensureAdmin } from './modules/auth/service.js';
import { startDispatcher } from './modules/dispatch/worker.js';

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
  await ensureAdmin();
  if (config.DEMO_ENABLED) await ensureDemoAccounts();
  const stopDispatcher = startDispatcher(app.log);
  app.addHook('preClose', stopDispatcher);
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (err) {
  app.log.fatal({ err }, 'startup failed');
  await shutdown(1);
}
