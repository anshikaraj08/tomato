import { AppError } from '../../lib/errors.js';
import { orderParams, orderResponse } from '../orders/schema.js';
import { getOrder } from '../orders/service.js';
import { recordPayment } from './service.js';

// Stands in for a payment page. Registered only when DEMO_ENABLED is on.
export async function demoPaymentRoutes(app) {
  app.post(
    '/api/orders/:id/pay',
    {
      config: { roles: ['customer'] },
      schema: {
        description: 'Demo only: marks the order paid without taking money.',
        params: orderParams,
        response: { 200: orderResponse },
      },
    },
    async (request) => {
      const { id, status, total } = await getOrder(request.params.id, request.user);
      if (status === 'CANCELLED') {
        throw new AppError(409, 'ORDER_CANCELLED', 'The order was cancelled');
      }
      await recordPayment({
        id: `demo_${id}`,
        type: 'payment.succeeded',
        data: { order_id: id, amount: total },
      });
      return getOrder(id, request.user);
    },
  );
}
