import { createHash } from 'node:crypto';
import { publish } from '../../lib/bus.js';
import { sql } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { enqueueDispatch, releaseSlot, withdrawOffer } from '../dispatch/service.js';
import { assertTransition } from './transitions.js';

const toOrder = (row) => ({
  id: row.id,
  status: row.status,
  total: Number(row.total),
  paid: row.paid_at !== null,
  customer_id: row.customer_id,
  restaurant_id: row.restaurant_id,
  rider_id: row.rider_id,
  items: row.items,
  dropoff: { lat: row.dropoff_lat, lng: row.dropoff_lng },
  created_at: row.created_at.toISOString(),
  updated_at: row.updated_at.toISOString(),
});

function assertParty(order, user) {
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  const parties = [order.customer_id, order.restaurant_id, order.rider_id];
  if (user.role !== 'admin' && !parties.includes(user.id)) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this order');
  }
}

export async function createOrder(customerId, idempotencyKey, body) {
  // The validated body always has the same key order, so equal requests hash equally.
  const bodyHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const total = body.items.reduce((sum, item) => sum + item.quantity * item.price, 0);

  const row = await sql
    .begin(async (tx) => {
      const [created] = await tx`
        INSERT INTO orders (customer_id, restaurant_id, items, total, dropoff_lat, dropoff_lng,
          idempotency_key, body_hash)
        VALUES (${customerId}, ${body.restaurant_id}, ${tx.json(body.items)}, ${total},
          ${body.dropoff.lat}, ${body.dropoff.lng}, ${idempotencyKey}, ${bodyHash})
        ON CONFLICT (customer_id, idempotency_key) DO NOTHING RETURNING *`;
      if (created) {
        await tx`INSERT INTO order_events (order_id, type, actor_id)
          VALUES (${created.id}, 'PLACED', ${customerId})`;
        return created;
      }
      const [existing] = await tx`SELECT * FROM orders
        WHERE customer_id = ${customerId} AND idempotency_key = ${idempotencyKey}`;
      return existing;
    })
    .catch((err) => {
      if (err.constraint_name === 'orders_restaurant_id_fkey') {
        throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found');
      }
      throw err;
    });

  if (row.body_hash !== bodyHash) {
    throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This key was used with a different body');
  }
  return toOrder(row);
}

export async function getOrder(id, user) {
  const [row] = await sql`SELECT * FROM orders WHERE id = ${id}`;
  assertParty(row, user);
  return toOrder(row);
}

const OWNER_COLUMN = { customer: 'customer_id', restaurant: 'restaurant_id', rider: 'rider_id' };

export async function listOrders(user, { limit, cursor }) {
  const own = user.role === 'admin' ? sql`true` : sql`${sql(OWNER_COLUMN[user.role])} = ${user.id}`;
  const older = cursor
    ? sql`AND (created_at, id) < (SELECT created_at, id FROM orders WHERE id = ${cursor})`
    : sql``;
  const rows = await sql`SELECT * FROM orders WHERE ${own} ${older}
    ORDER BY created_at DESC, id DESC LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  return {
    orders: page.map(toOrder),
    next_cursor: rows.length > limit ? page.at(-1).id : null,
  };
}

export async function changeStatus(id, to, user) {
  const updated = await sql.begin(async (tx) => {
    const [order] = await tx`SELECT * FROM orders WHERE id = ${id} FOR UPDATE`;
    assertParty(order, user);
    assertTransition(order, to, user.role);
    const [row] = await tx`
      UPDATE orders SET status = ${to}, updated_at = now() WHERE id = ${id} RETURNING *`;
    await tx`INSERT INTO order_events (order_id, type, actor_id) VALUES (${id}, ${to}, ${user.id})`;
    if (to === 'DELIVERED') await releaseSlot(tx, order.rider_id);
    if (to === 'CANCELLED') await withdrawOffer(tx, id);
    return row;
  });
  publish(`order:${id}`, { status: to, rider_id: updated.rider_id });
  if (updated.rider_id) publish(`route:${updated.rider_id}`, {});
  if (to === 'READY') enqueueDispatch(id);
  return toOrder(updated);
}
