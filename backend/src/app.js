import Fastify from 'fastify';
import { config } from './config.js';
import { sql } from './lib/db.js';
import { dispatchQueue } from './lib/queue.js';
import { redis } from './lib/redis.js';

const HEALTH_TIMEOUT_MS = 3_000;

const isUp = (check) =>
  Promise.race([
    check.then(() => true),
    new Promise((resolve) => setTimeout(resolve, HEALTH_TIMEOUT_MS, false).unref()),
  ]);

export function buildApp() {
  const app = Fastify({ logger: { level: config.LOG_LEVEL } });

  // Without a listener these clients print connection errors outside the structured log.
  redis.on('error', (err) => app.log.error({ err }, 'redis error'));
  dispatchQueue.on('error', (err) => app.log.error({ err }, 'queue error'));

  app.get('/health', async (request, reply) => {
    const logDown = (err) => {
      request.log.error({ err }, 'health check failed');
      return false;
    };
    const [postgres, redisUp] = await Promise.all([
      isUp(sql`SELECT 1`).catch(logDown),
      isUp(redis.ping()).catch(logDown),
    ]);
    const ok = postgres && redisUp;
    return reply
      .code(ok ? 200 : 503)
      .send({ status: ok ? 'ok' : 'down', postgres, redis: redisUp });
  });

  app.addHook('onClose', async () => {
    await dispatchQueue.close();
    redis.disconnect();
    await sql.end({ timeout: 5 });
  });

  return app;
}
