import { sql } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';

export async function recordPayment({ id: eventId, type, data }) {
  if (type !== 'payment.succeeded') return;
  await sql.begin(async (tx) => {
    const [order] = await tx`
      SELECT total, paid_at FROM orders WHERE id = ${data.order_id} FOR UPDATE`;
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');

    const [recorded] = await tx`
      INSERT INTO payment_events (id, order_id, amount)
      VALUES (${eventId}, ${data.order_id}, ${data.amount})
      ON CONFLICT (id) DO NOTHING RETURNING id`;
    if (!recorded) return;

    // Throwing rolls the event back, so a corrected retry with the same id still works.
    if (Number(order.total) !== data.amount) {
      throw new AppError(400, 'AMOUNT_MISMATCH', 'The amount does not match the order total');
    }
    if (order.paid_at) return;
    await tx`UPDATE orders SET paid_at = now(), updated_at = now() WHERE id = ${data.order_id}`;
    await tx`INSERT INTO order_events (order_id, type) VALUES (${data.order_id}, 'PAID')`;
  });
}
