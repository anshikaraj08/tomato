import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { issueToken } from '../src/lib/auth.js';
import { sql } from '../src/lib/db.js';
import { sign } from '../src/modules/payments/signature.js';

export const app = buildApp({ evalHooks: true, demo: true });

export async function call(user, method, url, payload, headers = {}) {
  const res = await app.inject({
    method,
    url,
    payload,
    headers: { ...(user && { authorization: `Bearer ${user.token}` }), ...headers },
  });
  return { status: res.statusCode, body: res.json(), code: res.json().error?.code };
}

// A random spot per test keeps riders of other tests out of range.
export const somewhere = () => ({ lat: Math.random() * 120 - 60, lng: Math.random() * 340 - 170 });

export async function createActors(counts, near = somewhere()) {
  const { status, body } = await call(null, 'POST', '/api/eval/actors', { near, ...counts });
  assert.equal(status, 201);
  return { ...body, near };
}

export async function admin() {
  const [{ id }] = await sql`INSERT INTO users (role) VALUES ('admin') RETURNING id`;
  return { id, token: await issueToken({ id, role: 'admin' }) };
}

export const orderBody = (restaurant, near) => ({
  restaurant_id: restaurant.id,
  items: [{ name: 'Tomato soup', quantity: 2, price: 150 }],
  dropoff: near,
});

export async function placeOrder(customer, restaurant, near) {
  const headers = { 'idempotency-key': randomUUID() };
  const res = await call(customer, 'POST', '/api/orders', orderBody(restaurant, near), headers);
  assert.equal(res.status, 201);
  return res.body;
}

export function sendEvent(event, signature) {
  const raw = typeof event === 'string' ? event : JSON.stringify(event);
  return call(null, 'POST', '/api/payments/webhook', raw, {
    'content-type': 'application/json',
    'x-signature': signature ?? sign(config.PAYMENT_WEBHOOK_SECRET, raw),
  });
}

export const paymentFor = (order, overrides = {}) => ({
  id: `evt_${randomUUID()}`,
  type: 'payment.succeeded',
  data: { order_id: order.id, amount: order.total, ...overrides },
});

export const setStatus = (user, order, status) =>
  call(user, 'POST', `/api/orders/${order.id}/status`, { status });

export async function readyOrder(customer, restaurant, near) {
  const order = await placeOrder(customer, restaurant, near);
  assert.equal((await sendEvent(paymentFor(order))).status, 200);
  for (const status of ['ACCEPTED', 'READY']) {
    assert.equal((await setStatus(restaurant, order, status)).status, 200);
  }
  return order;
}

// Load must equal live offers plus undelivered accepted orders, and never exceed capacity.
export async function assertLoads(riders) {
  const rows = await sql`
    SELECT r.load, r.capacity, count(f.id)::int AS held FROM riders r
    LEFT JOIN offers f ON f.rider_id = r.user_id AND (f.status = 'PENDING' OR (f.status = 'ACCEPTED'
      AND EXISTS (SELECT 1 FROM orders o WHERE o.id = f.order_id AND o.status <> 'DELIVERED')))
    WHERE r.user_id IN ${sql(riders.map((rider) => rider.id))} GROUP BY r.user_id`;
  for (const { load, capacity, held } of rows) {
    assert.equal(load, held);
    assert.ok(load <= capacity);
  }
}
