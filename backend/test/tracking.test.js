import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';
import { redis } from '../src/lib/redis.js';
import { offerOrder } from '../src/modules/dispatch/service.js';
import { recordLocations } from '../src/modules/riders/service.js';
import { etaSeconds } from '../src/modules/tracking/eta.js';
import {
  admin,
  app,
  call,
  createActors,
  paymentFor,
  placeOrder,
  readyOrder,
  sendEvent,
  setStatus,
} from './helpers.js';

let url, root;
before(async () => {
  await migrate();
  url = await app.listen({ host: '127.0.0.1', port: 0 });
  root = await admin();
});
after(() => app.close());

async function track(order, user) {
  const abort = new AbortController();
  const res = await fetch(`${url}/api/orders/${order.id}/track`, {
    headers: { authorization: `Bearer ${user.token}` },
    signal: abort.signal,
  });
  const events = [];
  const done = (async () => {
    let buffer = '';
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      const parts = buffer.split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const [, event, data] = /^event: (\w+)\ndata: (.*)$/.exec(part) ?? [];
        if (event) events.push({ event, data: JSON.parse(data) });
      }
    }
  })().catch((err) => {
    if (err.name !== 'AbortError') throw err;
  });
  const waitFor = async (match) => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const found = events.find(match);
      if (found) return found.data;
      await sleep(10);
    }
    throw new Error(`event not seen, got ${JSON.stringify(events)}`);
  };
  return { res, events, done, waitFor, close: () => abort.abort() };
}

async function setup(prepare) {
  const actors = await createActors({
    riders: 1,
    restaurants: 1,
    customers: 2,
    rider_capacity: 2,
  });
  const [spot] = await sql`SELECT lat, lng FROM restaurants
    WHERE user_id = ${actors.restaurants[0].id}`;
  await recordLocations([{ id: actors.riders[0].id, ...spot }]);
  const order = await prepare(actors.customers[0], actors.restaurants[0], actors.near);
  return { ...actors, order, customer: actors.customers[0], rider: actors.riders[0], spot };
}

const ping = (rider, location) => call(rider, 'POST', `/api/riders/${rider.id}/location`, location);
const subscribers = async (channel) => (await redis.pubsub('NUMSUB', channel))[1];

test('a customer follows an order from placement to delivery', async () => {
  const { order, customer, restaurants, rider, near, spot } = await setup(placeOrder);
  const stream = await track(order, customer);
  assert.equal(stream.res.headers.get('content-type'), 'text/event-stream');
  const snapshot = await stream.waitFor((e) => e.event === 'snapshot');
  assert.equal(snapshot.status, 'PLACED');
  assert.equal(snapshot.location, null);

  await sendEvent(paymentFor(order));
  await setStatus(restaurants[0], order, 'ACCEPTED');
  await setStatus(restaurants[0], order, 'READY');
  await stream.waitFor((e) => e.data.status === 'READY');
  await ping(rider, spot);
  await sleep(50);
  assert.ok(!stream.events.some((e) => e.event === 'location'), 'hidden before assignment');

  const offer = await offerOrder(order.id);
  await call(rider, 'POST', `/api/riders/${rider.id}/offers/${offer.id}/accept`);
  await stream.waitFor((e) => e.event === 'location');
  await setStatus(rider, order, 'PICKED_UP');
  await stream.waitFor((e) => e.data.status === 'PICKED_UP');

  const start = stream.events.length;
  for (const share of [0.25, 0.5, 0.75]) {
    await ping(rider, {
      lat: spot.lat + (near.lat - spot.lat) * share,
      lng: spot.lng + (near.lng - spot.lng) * share,
    });
  }
  await setStatus(rider, order, 'DELIVERED');
  await stream.done;

  const etas = stream.events
    .slice(start)
    .filter((e) => e.event === 'eta' && e.data.eta_seconds !== null)
    .map((e) => e.data.eta_seconds);
  assert.ok(etas.length >= 3);
  assert.deepEqual(
    etas,
    etas.toSorted((a, b) => b - a),
    'ETA falls as the rider approaches',
  );
  const statuses = stream.events.filter((e) => e.event === 'status').map((e) => e.data.status);
  assert.deepEqual(statuses, ['ACCEPTED', 'READY', 'READY', 'PICKED_UP', 'DELIVERED']);
  await sleep(50);
  assert.equal(await subscribers(`order:${order.id}`), 0);
  assert.equal(await subscribers(`rider:${rider.id}`), 0);
});

test('only the customer and an admin can track', async () => {
  const { order, customers, restaurants } = await setup(placeOrder);
  for (const user of [customers[1], restaurants[0]]) {
    const res = await call(user, 'GET', `/api/orders/${order.id}/track`);
    assert.equal(res.status, 403);
  }
  const stream = await track(order, root);
  await stream.waitFor((e) => e.event === 'snapshot');
  stream.close();
});

test('disconnected viewers leave no subscription, and others keep theirs', async () => {
  const { order, customer } = await setup(placeOrder);
  const viewers = await Promise.all(Array.from({ length: 20 }, () => track(order, customer)));
  await Promise.all(viewers.map((v) => v.waitFor((e) => e.event === 'snapshot')));
  assert.equal(await subscribers(`order:${order.id}`), 1);
  for (const viewer of viewers.slice(1)) viewer.close();
  await sleep(100);
  await setStatus(customer, order, 'CANCELLED');
  await viewers[0].done;
  assert.equal(viewers[0].events.at(-2).data.status, 'CANCELLED');
  await sleep(100);
  assert.equal(await subscribers(`order:${order.id}`), 0);
});

test('a finished order sends its snapshot and closes', async () => {
  const { order, customer } = await setup(readyOrder);
  await setStatus(root, order, 'CANCELLED');
  const stream = await track(order, customer);
  await stream.done;
  assert.equal(stream.events.length, 1);
  assert.equal(stream.events[0].data.status, 'CANCELLED');
  assert.equal(stream.events[0].data.eta_seconds, null);
});

test('a batched ETA includes the earlier stop until it is delivered', async () => {
  const { order, customers, restaurants, rider, near } = await setup(readyOrder);
  const second = await readyOrder(customers[1], restaurants[0], near);
  for (const { id } of [order, second]) {
    const offer = await offerOrder(id);
    assert.equal(offer.rider_id, rider.id);
    await call(rider, 'POST', `/api/riders/${rider.id}/offers/${offer.id}/accept`);
  }
  const stream = await track(second, customers[1]);
  const before = await stream.waitFor((e) => e.event === 'snapshot');
  await setStatus(rider, order, 'PICKED_UP');
  await setStatus(rider, order, 'DELIVERED');
  const later = await stream.waitFor((e) => e.event === 'eta');
  assert.equal(before.eta_seconds - later.eta_seconds, 120, 'one stop fewer at the same address');
  stream.close();
});

test('the ETA uses the larger of preparation and rider travel', () => {
  const base = { restaurant: { lat: 0, lng: 0 }, dropoff: { lat: 0.02, lng: 0 }, rider: null };
  const at = (extra) => etaSeconds({ ...base, ...extra }, 1_000_000);
  const cooking = at({ status: 'ACCEPTED', acceptedAt: 1_000_000 });
  assert.equal(cooking - at({ status: 'READY' }), 900);
  assert.equal(at({ status: 'ACCEPTED', acceptedAt: 700_000 }), cooking - 300);
  assert.ok(at({ status: 'READY', rider: { lat: 0.1, lng: 0 } }) > at({ status: 'READY' }));
  assert.equal(at({ status: 'DELIVERED' }), null);
});
