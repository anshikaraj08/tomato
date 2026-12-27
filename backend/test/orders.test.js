import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';
import { STATUSES } from '../src/modules/orders/transitions.js';
import {
  admin,
  app,
  call,
  createActors,
  orderBody,
  paymentFor,
  placeOrder,
  readyOrder,
  sendEvent,
  setStatus,
} from './helpers.js';

let customer, stranger, restaurant, otherRestaurant, rider, root, near;

before(async () => {
  await migrate();
  const actors = await createActors({ riders: 1, restaurants: 2, customers: 2 });
  [customer, stranger] = actors.customers;
  [restaurant, otherRestaurant] = actors.restaurants;
  [rider] = actors.riders;
  near = actors.near;
  root = await admin();
});
after(() => app.close());

const create = (key, body = orderBody(restaurant, near), user = customer) =>
  call(user, 'POST', '/api/orders', body, key ? { 'idempotency-key': key } : {});

test('the server computes the total', async () => {
  const { status, body } = await create(randomUUID());
  assert.equal(status, 201);
  assert.equal(body.total, 300);
  assert.equal(body.status, 'PLACED');
  assert.equal(body.paid, false);
});

test('20 parallel creates with one key make one order', async () => {
  const key = randomUUID();
  const results = await Promise.all(Array.from({ length: 20 }, () => create(key)));
  assert.ok(results.every((r) => r.status === 201));
  assert.equal(new Set(results.map((r) => r.body.id)).size, 1);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM orders WHERE idempotency_key = ${key}`;
  assert.equal(n, 1);
});

test('a key is refused with a different body, and belongs to one customer', async () => {
  const key = randomUUID();
  const first = await create(key);
  const changed = {
    ...orderBody(restaurant, near),
    items: [{ name: 'Salad', quantity: 1, price: 5 }],
  };
  assert.equal((await create(key, changed)).status, 422);
  const other = await create(key, undefined, stranger);
  assert.equal(other.status, 201);
  assert.notEqual(other.body.id, first.body.id);
});

test('bad creates are refused', async () => {
  assert.equal((await create(null)).status, 400);
  assert.equal((await create(randomUUID(), undefined, restaurant)).status, 403);
  assert.equal((await create(randomUUID(), undefined, null)).status, 401);
  assert.equal((await create(randomUUID(), orderBody({ id: randomUUID() }, near))).status, 404);
  const [item] = orderBody(restaurant, near).items;
  const unstorable = ['a\0b', '\ud800'].map((name) => ({ items: [{ ...item, name }] }));
  for (const patch of [
    ...unstorable,
    { items: [] },
    { total: 1 },
    { dropoff: { lat: 91, lng: 0 } },
  ]) {
    const body = { ...orderBody(restaurant, near), ...patch };
    assert.equal((await create(randomUUID(), body)).status, 400);
  }
});

test('only the parties and an admin can read an order', async () => {
  const order = await placeOrder(customer, restaurant, near);
  const read = (user) => call(user, 'GET', `/api/orders/${order.id}`);
  for (const user of [customer, restaurant, root]) assert.equal((await read(user)).status, 200);
  for (const user of [stranger, otherRestaurant, rider])
    assert.equal((await read(user)).status, 403);
  assert.equal((await call(customer, 'GET', `/api/orders/${randomUUID()}`)).status, 404);
  assert.equal((await call(customer, 'GET', '/api/orders/not-an-id')).status, 400);
});

test('lists are scoped to the caller and paginate without gaps', async () => {
  const { customers, restaurants } = await createActors({ customers: 2, restaurants: 1 });
  const placed = [];
  for (let i = 0; i < 5; i++) placed.unshift(await placeOrder(customers[0], restaurants[0], near));
  await placeOrder(customers[1], restaurants[0], near);
  const seen = [];
  let cursor = '';
  do {
    const { body } = await call(customers[0], 'GET', `/api/orders?limit=2${cursor}`);
    seen.push(...body.orders.map((o) => o.id));
    cursor = body.next_cursor && `&cursor=${body.next_cursor}`;
  } while (cursor);
  assert.deepEqual(
    seen,
    placed.map((o) => o.id),
  );
  assert.equal((await call(restaurants[0], 'GET', '/api/orders')).body.orders.length, 6);
  assert.equal((await call(root, 'GET', '/api/orders?limit=101')).status, 400);
});

test('every transition outside the table is refused', async () => {
  const legal = {
    PLACED: ['ACCEPTED', 'CANCELLED'],
    ACCEPTED: ['READY', 'CANCELLED'],
    READY: ['PICKED_UP', 'CANCELLED'],
    PICKED_UP: ['DELIVERED'],
    DELIVERED: [],
    CANCELLED: [],
  };
  const order = await placeOrder(customer, restaurant, near);
  for (const from of STATUSES) {
    await sql`UPDATE orders SET status = ${from}, paid_at = now(), rider_id = ${rider.id}
      WHERE id = ${order.id}`;
    for (const to of STATUSES.filter((s) => !legal[from].includes(s))) {
      const res = await setStatus(root, order, to);
      assert.equal(res.code, 'ILLEGAL_TRANSITION', `${from} to ${to}`);
      assert.equal(res.status, 409);
    }
  }
});

test('payment comes before acceptance, and a rider before pickup', async () => {
  const order = await placeOrder(customer, restaurant, near);
  assert.equal((await setStatus(restaurant, order, 'ACCEPTED')).code, 'ORDER_UNPAID');
  assert.equal((await setStatus(root, order, 'ACCEPTED')).code, 'ORDER_UNPAID');
  await sendEvent(paymentFor(order));
  assert.equal((await setStatus(customer, order, 'ACCEPTED')).status, 403);
  assert.equal((await setStatus(otherRestaurant, order, 'ACCEPTED')).status, 403);
  assert.equal((await setStatus(restaurant, order, 'ACCEPTED')).body.status, 'ACCEPTED');
  assert.equal((await setStatus(restaurant, order, 'READY')).body.status, 'READY');
  assert.equal((await setStatus(root, order, 'PICKED_UP')).code, 'NO_RIDER');
  const events = await sql`SELECT type FROM order_events WHERE order_id = ${order.id} ORDER BY id`;
  assert.deepEqual(
    events.map((e) => e.type).filter((type) => type !== 'NO_RIDER'),
    ['PLACED', 'PAID', 'ACCEPTED', 'READY'],
  );
});

test('cancellation depends on role and status', async () => {
  const placed = await placeOrder(customer, restaurant, near);
  assert.equal((await setStatus(customer, placed, 'CANCELLED')).status, 200);
  const accepted = await placeOrder(customer, restaurant, near);
  await sendEvent(paymentFor(accepted));
  await setStatus(restaurant, accepted, 'ACCEPTED');
  assert.equal((await setStatus(customer, accepted, 'CANCELLED')).status, 403);
  assert.equal((await setStatus(restaurant, accepted, 'CANCELLED')).status, 200);
  const ready = await readyOrder(customer, restaurant, near);
  assert.equal((await setStatus(restaurant, ready, 'CANCELLED')).status, 403);
  assert.equal((await setStatus(root, ready, 'CANCELLED')).status, 200);
});

test('parallel identical transitions succeed once', async () => {
  const order = await placeOrder(customer, restaurant, near);
  await sendEvent(paymentFor(order));
  const results = await Promise.all(
    Array.from({ length: 10 }, () => setStatus(restaurant, order, 'ACCEPTED')),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 9);
});
