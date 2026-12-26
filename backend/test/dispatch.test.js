import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';
import { expireOffer, NoRiderError, offerOrder } from '../src/modules/dispatch/service.js';
import { startDispatcher } from '../src/modules/dispatch/worker.js';
import { recordLocations } from '../src/modules/riders/service.js';
import { admin, app, assertLoads, call, createActors, readyOrder, setStatus } from './helpers.js';

let root;
before(async () => {
  await migrate();
  root = await admin();
});
after(() => app.close());

const parallel = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const offersOf = async (rider) =>
  (await call(rider, 'GET', `/api/riders/${rider.id}/offers`)).body.offers;
const accept = (rider, offerId) =>
  call(rider, 'POST', `/api/riders/${rider.id}/offers/${offerId}/accept`);
const attempt = (orderId) =>
  offerOrder(orderId).catch((err) => {
    if (!(err instanceof NoRiderError)) throw err;
    return undefined;
  });
const overdue = (offer) =>
  sql`UPDATE offers SET expires_at = clock_timestamp() WHERE id = ${offer.id}`;

async function setup(riders, orders = 1, capacity = 1) {
  const actors = await createActors({
    riders,
    restaurants: 1,
    customers: 1,
    rider_capacity: capacity,
  });
  const ready = await parallel(orders, () =>
    readyOrder(actors.customers[0], actors.restaurants[0], actors.near),
  );
  // Actors are scattered; park the riders by the restaurant so the first radius reaches them.
  const [spot] = await sql`SELECT lat, lng FROM restaurants
    WHERE user_id = ${actors.restaurants[0].id}`;
  await recordLocations(actors.riders.map(({ id }) => ({ id, ...spot })));
  return { ...actors, orders: ready, order: ready[0] };
}

test('parallel workers make one offer for one order', async () => {
  const { riders, order } = await setup(5);
  const made = (await parallel(20, () => attempt(order.id))).filter(Boolean);
  assert.equal(made.length, 1);
  await assertLoads(riders);
  const listed = (await Promise.all(riders.map(offersOf))).flat();
  assert.deepEqual(listed, [{ offer_id: made[0].id, order_id: order.id }]);
});

test('the nearest free rider is chosen', async () => {
  const { riders, restaurants, order } = await setup(3);
  const [spot] = await sql`SELECT lat, lng FROM restaurants WHERE user_id = ${restaurants[0].id}`;
  await recordLocations(
    [0.01, 0.001, 0.005].map((d, i) => ({ id: riders[i].id, lat: spot.lat + d, lng: spot.lng })),
  );
  assert.equal((await offerOrder(order.id)).rider_id, riders[1].id);
});

test('many orders never exceed one rider capacity', async () => {
  const { riders, orders } = await setup(1, 12, 2);
  await Promise.all(orders.map((order) => attempt(order.id)));
  // A skipped row lock may leave a slot free for a moment, so fill up with one more round.
  for (const order of orders) await attempt(order.id);
  // Counted in the database, because during a surge a call may serve an older order instead.
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM offers
    WHERE order_id IN ${sql(orders.map((order) => order.id))}`;
  assert.equal(n, 2);
  assert.equal((await offersOf(riders[0])).length, 2);
  await assertLoads(riders);
});

test('a surge serves the oldest waiting order first', async () => {
  const { riders, orders } = await setup(1, 4);
  const byAge = await sql`SELECT id FROM orders WHERE id IN ${sql(orders.map((o) => o.id))}
    ORDER BY updated_at`;
  await assert.rejects(offerOrder(byAge.at(-1).id), NoRiderError);
  assert.deepEqual(
    (await offersOf(riders[0])).map((o) => o.order_id),
    [byAge[0].id],
  );
});

test('a large backlog elsewhere does not hide the local surge', async () => {
  const { riders, orders } = await setup(1, 3);
  const { restaurants, customers } = await createActors({ restaurants: 1, customers: 1 });
  await sql`INSERT INTO orders (customer_id, restaurant_id, status, items, total, dropoff_lat,
      dropoff_lng, paid_at, idempotency_key, body_hash, updated_at)
    SELECT ${customers[0].id}, ${restaurants[0].id}, 'READY', '[]', 0, 0, 0, now(), n::text, '',
      now() - interval '1 hour' FROM generate_series(1, 600) n`;
  try {
    const byAge = await sql`SELECT id FROM orders WHERE id IN ${sql(orders.map((o) => o.id))}
      ORDER BY updated_at`;
    await assert.rejects(offerOrder(byAge.at(-1).id), NoRiderError);
    assert.equal((await offersOf(riders[0]))[0].order_id, byAge[0].id);
  } finally {
    await sql`DELETE FROM orders WHERE customer_id = ${customers[0].id}`;
  }
});

test('a surge widens the search at once', async () => {
  const { riders, restaurants, orders } = await setup(1, 2);
  const [spot] = await sql`SELECT lat, lng FROM restaurants WHERE user_id = ${restaurants[0].id}`;
  await recordLocations([{ id: riders[0].id, lat: spot.lat + 0.15, lng: spot.lng }]); // 17 km away
  await Promise.all(orders.map((order) => attempt(order.id)));
  await attempt(orders[0].id);
  assert.equal((await offersOf(riders[0])).length, 1);
});

test('a second order on the same route joins the rider already collecting', async () => {
  const { riders, restaurants, customers, near, order } = await setup(2, 1, 2);
  const [spot] = await sql`SELECT lat, lng FROM restaurants WHERE user_id = ${restaurants[0].id}`;
  const first = await offerOrder(order.id);
  const carrier = riders.find((r) => r.id === first.rider_id);
  const idle = riders.find((r) => r !== carrier);
  await accept(carrier, first.id);
  // The idle rider is closer, so only batching can explain choosing the carrier.
  await recordLocations([
    { id: carrier.id, lat: spot.lat + 0.01, lng: spot.lng },
    { id: idle.id, ...spot },
  ]);
  const faraway = { lat: near.lat + 0.1, lng: near.lng };
  const elsewhere = await readyOrder(customers[0], restaurants[0], faraway);
  assert.equal((await offerOrder(elsewhere.id)).rider_id, idle.id);
  const sameRoute = await readyOrder(customers[0], restaurants[0], near);
  assert.equal((await offerOrder(sameRoute.id)).rider_id, carrier.id);
  const third = await readyOrder(customers[0], restaurants[0], near);
  assert.equal((await offerOrder(third.id)).rider_id, idle.id, 'a full rider is never chosen');
  await assertLoads(riders);
});

test('parallel accepts assign once and repeats succeed', async () => {
  const { riders, order } = await setup(2);
  const offer = await offerOrder(order.id);
  const owner = riders.find((r) => r.id === offer.rider_id);
  const other = riders.find((r) => r.id !== offer.rider_id);
  const results = await parallel(10, () => accept(owner, offer.id));
  assert.ok(results.every((r) => r.status === 200 && r.body.order_id === order.id));
  assert.equal((await accept(other, offer.id)).status, 403);
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM order_events
    WHERE order_id = ${order.id} AND type = 'ASSIGNED'`;
  assert.equal(n, 1);
  await assertLoads(riders);
});

test('an offer past its time is refused before any expiry job runs', async () => {
  const { riders, order } = await setup(2);
  const offer = await offerOrder(order.id);
  const owner = riders.find((r) => r.id === offer.rider_id);
  await overdue(offer);
  assert.equal((await accept(owner, offer.id)).code, 'OFFER_EXPIRED');
  assert.deepEqual(await offersOf(owner), []);
  await parallel(5, () => expireOffer(offer.id));
  await assertLoads(riders);
  const next = await offerOrder(order.id);
  assert.notEqual(next.rider_id, owner.id, 'the next rider gets the order');
});

test('accept against expiry has exactly one winner', async () => {
  const { riders, orders } = await setup(20, 20);
  const outcomes = await Promise.all(
    orders.map(async (order, i) => {
      const offer = await attempt(order.id);
      if (!offer) return null;
      await sql`UPDATE offers SET expires_at = clock_timestamp() + ${`${i * 2} ms`}::interval
        WHERE id = ${offer.id}`;
      const rider = riders.find((r) => r.id === offer.rider_id);
      const [accepted] = await Promise.all([
        sleep(i).then(() => accept(rider, offer.id)),
        ...[5, 10, 20, 40, 60].map((ms) => sleep(ms).then(() => expireOffer(offer.id))),
      ]);
      const [row] = await sql`SELECT f.status, o.rider_id FROM offers f
        JOIN orders o ON o.id = f.order_id WHERE f.id = ${offer.id}`;
      assert.equal(row.status, accepted.status === 200 ? 'ACCEPTED' : 'EXPIRED');
      assert.equal(row.rider_id, accepted.status === 200 ? rider.id : null);
      return accepted.status;
    }),
  );
  assert.ok(outcomes.some(Boolean));
  await assertLoads(riders);
});

test('accept against cancel leaves no slot behind', async () => {
  const { riders, orders } = await setup(10, 10);
  await Promise.all(
    orders.map(async (order) => {
      const offer = await attempt(order.id);
      const rider = riders.find((r) => r.id === offer?.rider_id);
      const [cancelled] = await Promise.all([
        setStatus(root, order, 'CANCELLED'),
        offer && accept(rider, offer.id),
      ]);
      assert.equal(cancelled.status, 200);
    }),
  );
  const loads = await sql`SELECT load FROM riders WHERE user_id IN ${sql(riders.map((r) => r.id))}`;
  assert.ok(loads.every((r) => r.load === 0));
});

test('the worker assigns, expires and re-offers, and delivery frees the slot', async () => {
  const errors = [];
  const stop = startDispatcher({ error: (...args) => errors.push(args) });
  try {
    const until = async (check) => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const result = await check();
        if (result) return result;
        await sleep(50);
      }
      throw new Error('timed out');
    };
    const { riders, order, restaurants, customers, near } = await setup(2);
    const offered = (skip) =>
      until(async () => {
        for (const rider of riders.filter((r) => r !== skip)) {
          const [offer] = await offersOf(rider);
          if (offer) return { rider, offer };
        }
      });
    const first = await offered();
    // Overdue with its job still 30 seconds away: only the sweeper can notice in time.
    await sql`UPDATE offers SET expires_at = clock_timestamp() WHERE id = ${first.offer.offer_id}`;
    await expireOffer(first.offer.offer_id);
    const second = await offered(first.rider);
    assert.equal((await accept(second.rider, second.offer.offer_id)).status, 200);
    for (const status of ['PICKED_UP', 'DELIVERED']) {
      assert.equal((await setStatus(second.rider, order, status)).status, 200);
    }
    await assertLoads(riders);

    // Simulates a crash between commit and enqueue: the order is READY but no job was queued.
    const lost = await readyOrder(customers[0], restaurants[0], near);
    await until(async () => (await offered()).offer.order_id === lost.id);
    assert.deepEqual(errors, []);
  } finally {
    await stop();
  }
});
