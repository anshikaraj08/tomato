import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { config } from './config.js';
import { guardRoutes } from './lib/auth.js';
import { closeBus } from './lib/bus.js';
import { sql } from './lib/db.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { dispatchQueue } from './lib/queue.js';
import { redis } from './lib/redis.js';
import { demoAuthRoutes } from './modules/auth/demo.js';
import { authRoutes } from './modules/auth/routes.js';
import { evalRoutes } from './modules/eval/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { demoPaymentRoutes } from './modules/payments/demo.js';
import { paymentRoutes } from './modules/payments/routes.js';
import { restaurantRoutes } from './modules/restaurants/routes.js';
import { riderRoutes } from './modules/riders/routes.js';
import { supportRoutes } from './modules/support/routes.js';
import { trackingRoutes } from './modules/tracking/routes.js';

const HEALTH_TIMEOUT_MS = 3_000;
const BODY_LIMIT_BYTES = 100_000;

const health = z.object({
  status: z.enum(['ok', 'down']),
  postgres: z.boolean(),
  redis: z.boolean(),
});

const isUp = (check) =>
  Promise.race([
    check.then(() => true),
    new Promise((resolve) => setTimeout(resolve, HEALTH_TIMEOUT_MS, false).unref()),
  ]);

async function healthRoutes(app) {
  app.get(
    '/health',
    { config: { public: true }, schema: { response: { 200: health, 503: health } } },
    async (request, reply) => {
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
    },
  );
}

export function buildApp({
  evalHooks = config.EVAL_HOOKS_ENABLED,
  demo = config.DEMO_ENABLED,
} = {}) {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    bodyLimit: BODY_LIMIT_BYTES,
    frameworkErrors: errorHandler,
  });

  // Without a listener these clients print connection errors outside the structured log.
  redis.on('error', (err) => app.log.error({ err }, 'redis error'));
  dispatchQueue.on('error', (err) => app.log.error({ err }, 'queue error'));

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  app.register(cors, {
    origin: config.CORS_ORIGINS,
    methods: ['GET', 'POST'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
  });
  app.register(swagger, {
    openapi: {
      info: { title: 'Tomato Live', version: '1.0.0' },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });

  app.register(async (api) => {
    guardRoutes(api);
    api.get('/', { config: { public: true }, schema: { hide: true } }, (_request, reply) =>
      reply.redirect('/docs'),
    );
    api.register(healthRoutes);
    api.register(authRoutes);
    api.register(orderRoutes);
    api.register(paymentRoutes);
    api.register(restaurantRoutes);
    api.register(riderRoutes);
    api.register(trackingRoutes);
    api.register(supportRoutes);
    if (demo) {
      api.register(demoAuthRoutes);
      api.register(demoPaymentRoutes);
    }
    if (evalHooks) api.register(evalRoutes);
  });

  app.addHook('onClose', async () => {
    await dispatchQueue.close();
    closeBus();
    redis.disconnect();
    await sql.end({ timeout: 5 });
  });

  return app;
}
