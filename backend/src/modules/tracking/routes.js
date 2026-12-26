import { orderParams } from '../orders/schema.js';
import { getOrder } from '../orders/service.js';
import { closeStreams, openStream } from './service.js';

export async function trackingRoutes(app) {
  app.get(
    '/api/orders/:id/track',
    {
      config: { roles: ['customer', 'admin'] },
      schema: {
        description:
          'Server-sent events: snapshot, status, location and eta. Closes on DELIVERED or CANCELLED.',
        params: orderParams,
      },
    },
    async (request, reply) => {
      await getOrder(request.params.id, request.user);
      const stream = await openStream(request.params.id, request.log);
      return reply
        .headers({
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache, no-transform',
          'x-accel-buffering': 'no', // tells proxies not to buffer
        })
        .send(stream);
    },
  );

  // Open streams would otherwise hold up shutdown.
  app.addHook('preClose', async () => closeStreams());
}
