import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { config } from '../src/config.js';
import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';
import { sign } from '../src/modules/payments/signature.js';
import { app, call, createActors, paymentFor, placeOrder, sendEvent } from './helpers.js';

const secret = config.PAYMENT_WEBHOOK_SECRET;
const now = () => Math.floor(Date.now() / 1000);
let actors, order;

before(async () => {
  await migrate();
  actors = await createActors({ restaurants: 1, customers: 1 });
});
beforeEach(async () => {
  order = await placeOrder(actors.customers[0], actors.restaurants[0], actors.near);
});
after(() => app.close());

const isPaid = async () =>
  (await call(actors.customers[0], 'GET', `/api/orders/${order.id}`)).body.paid;

test('a signed event marks the order paid', async () => {
  assert.equal((await sendEvent(paymentFor(order))).status, 200);
  assert.equal(await isPaid(), true);
});

test('forged, tampered, stale and missing signatures are refused', async () => {
  const event = JSON.stringify(paymentFor(order));
  const good = sign(secret, event);
  const attempts = [
    [event, sign(randomBytes(24).toString('hex'), event)],
    [`${event} `, good],
    [event, sign(secret, event, now() - 301)],
    [event, sign(secret, event, now() + 302)],
    [event, good.replace(/t=\d+/, `t=${now() - 5}`)],
    [event, 'nonsense'],
    [event, ''],
  ];
  for (const [body, signature] of attempts) {
    const res = await sendEvent(body, signature);
    assert.equal(res.status, 401);
    assert.equal(res.code, 'INVALID_SIGNATURE');
  }
  assert.equal(await isPaid(), false);
  assert.equal((await sendEvent(event, sign(secret, event, now() - 290))).status, 200);
});

test('repeats, even in parallel, are accepted once', async () => {
  const event = paymentFor(order);
  const results = await Promise.all(Array.from({ length: 10 }, () => sendEvent(event)));
  assert.ok(results.every((r) => r.status === 200));
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM order_events
    WHERE order_id = ${order.id} AND type = 'PAID'`;
  assert.equal(n, 1);
});

test('a wrong amount is refused, and a corrected retry works', async () => {
  const wrong = paymentFor(order, { amount: order.total - 1 });
  assert.equal((await sendEvent(wrong)).code, 'AMOUNT_MISMATCH');
  assert.equal(await isPaid(), false);
  assert.equal((await sendEvent({ ...paymentFor(order), id: wrong.id })).status, 200);
  assert.equal(await isPaid(), true);
});

test('unknown orders, malformed bodies and other event types change nothing', async () => {
  assert.equal((await sendEvent(paymentFor(order, { order_id: randomUUID() }))).status, 404);
  assert.equal((await sendEvent('{')).status, 400);
  assert.equal((await sendEvent({ id: 'x' })).status, 400);
  assert.equal((await sendEvent({ ...paymentFor(order), type: 'payment.failed' })).status, 200);
  assert.equal(await isPaid(), false);
});
