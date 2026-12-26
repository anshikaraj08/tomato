// Drives a running server over HTTP with moving riders and paced orders, then checks that no
// order went to two riders and no rider exceeded capacity. The server needs EVAL_HOOKS_ENABLED.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { config } from '../src/config.js';
import { sign } from '../src/modules/payments/signature.js';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: `http://localhost:${config.PORT}` },
    orders: { type: 'string', default: '200' },
    riders: { type: 'string', default: '100' },
    seconds: { type: 'string', default: '60' }, // time over which orders arrive
    ignore: { type: 'string', default: '0.05' }, // share of offers riders let expire
  },
});
const [orderCount, riderCount, seconds, ignore] = [
  values.orders,
  values.riders,
  values.seconds,
  values.ignore,
].map(Number);

const CAPACITY = 2;
const NEAR = { lat: 12.9716, lng: 77.5946 };
const PING_MS = 5_000;
const POLL_MS = 1_000;
const GRACE_MS = 90_000;
const STEP_DEGREES = 0.0005; // about 55 m per ping

const latencies = { ping: [], offered: [], accepted: [] };
const problems = [];
const orders = new Map();
let delivered = 0;
let running = true;

async function call(user, method, path, body, headers = {}) {
  const res = await fetch(values.url + path, {
    method,
    headers: {
      ...(user && { authorization: `Bearer ${user.token}` }),
      ...(body && { 'content-type': 'application/json' }),
      ...headers,
    },
    body: typeof body === 'object' ? JSON.stringify(body) : body,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.json() };
}

async function must(...args) {
  const res = await call(...args);
  if (res.status >= 300) {
    throw new Error(`${args[1]} ${args[2]}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

const report = (err) => problems.push(err.message);
const between = (min, max) => min + Math.random() * (max - min);

async function placeOrder(customer, restaurant) {
  const order = await must(
    customer,
    'POST',
    '/api/orders',
    {
      restaurant_id: restaurant.id,
      items: [{ name: 'Tomato soup', quantity: 1, price: 19_900 }],
      dropoff: { lat: NEAR.lat + between(-0.02, 0.02), lng: NEAR.lng + between(-0.02, 0.02) },
    },
    { 'idempotency-key': randomUUID() },
  );
  orders.set(order.id, { customer, riders: new Set() });

  const event = JSON.stringify({
    id: `evt_${randomUUID()}`,
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: order.total },
  });
  await must(null, 'POST', '/api/payments/webhook', event, {
    'content-type': 'application/json',
    'x-signature': sign(config.PAYMENT_WEBHOOK_SECRET, event),
  });
  await must(restaurant, 'POST', `/api/orders/${order.id}/status`, { status: 'ACCEPTED' });
  orders.get(order.id).readyAt = Date.now();
  await must(restaurant, 'POST', `/api/orders/${order.id}/status`, { status: 'READY' });
}

async function deliver(rider, orderId) {
  await sleep(between(2_000, 6_000));
  await must(rider, 'POST', `/api/orders/${orderId}/status`, { status: 'PICKED_UP' });
  await sleep(between(3_000, 8_000));
  // Counted down before the request, because the server may free the slot before replying.
  rider.held--;
  await must(rider, 'POST', `/api/orders/${orderId}/status`, { status: 'DELIVERED' });
  delivered++;
}

async function handleOffer(rider, { offer_id: offerId, order_id: orderId }) {
  const order = orders.get(orderId);
  order.offeredAt ??= Date.now();
  if (Math.random() < ignore) return;
  await sleep(between(200, 1_500));
  const res = await call(rider, 'POST', `/api/riders/${rider.id}/offers/${offerId}/accept`);
  if (res.status !== 200) return report(new Error(`accept: ${JSON.stringify(res.body)}`));
  order.acceptedAt = Date.now();
  order.riders.add(rider.id);
  rider.held++;
  if (rider.held > CAPACITY) report(new Error(`CAPACITY VIOLATION: rider ${rider.id}`));
  if (order.riders.size > 1) report(new Error(`DOUBLE ASSIGNMENT: order ${orderId}`));
  await deliver(rider, orderId);
}

async function every(ms, task) {
  await sleep(Math.random() * ms);
  while (running) {
    const next = Date.now() + ms;
    await task().catch(report);
    await sleep(Math.max(0, next - Date.now()));
  }
}

function runRider(rider) {
  Object.assign(rider, {
    held: 0,
    seen: new Set(),
    lat: NEAR.lat + between(-0.02, 0.02),
    lng: NEAR.lng + between(-0.02, 0.02),
  });
  const ping = async () => {
    rider.lat += between(-STEP_DEGREES, STEP_DEGREES);
    rider.lng += between(-STEP_DEGREES, STEP_DEGREES);
    const start = performance.now();
    await must(rider, 'POST', `/api/riders/${rider.id}/location`, {
      lat: rider.lat,
      lng: rider.lng,
    });
    latencies.ping.push(performance.now() - start);
  };
  const poll = async () => {
    const { offers } = await must(rider, 'GET', `/api/riders/${rider.id}/offers`);
    for (const offer of offers.filter((o) => !rider.seen.has(o.offer_id))) {
      rider.seen.add(offer.offer_id);
      handleOffer(rider, offer).catch(report);
    }
  };
  return [every(PING_MS, ping), every(POLL_MS, poll)];
}

const summarize = (list) => {
  const sorted = list.toSorted((a, b) => a - b);
  const at = (p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
  return sorted.length ? { p50: at(0.5), p95: at(0.95), max: at(1) } : null;
};

const actors = await must(null, 'POST', '/api/eval/actors', {
  riders: riderCount,
  restaurants: 20,
  customers: 50,
  near: NEAR,
  rider_capacity: CAPACITY,
});
const riderLoops = actors.riders.flatMap(runRider);

await Promise.all(
  Array.from({ length: orderCount }, async (_, i) => {
    await sleep((i * seconds * 1000) / orderCount);
    await placeOrder(actors.customers[i % 50], actors.restaurants[i % 20]).catch(report);
  }),
);
const deadline = Date.now() + GRACE_MS;
while (delivered < orderCount && Date.now() < deadline) await sleep(250);
running = false;
await Promise.all(riderLoops);

// The server's own final view must agree with what each rider was told.
await Promise.all(
  [...orders].map(async ([id, { customer, riders }]) => {
    const order = await must(customer, 'GET', `/api/orders/${id}`);
    if (order.status !== 'DELIVERED') report(new Error(`${id} ended as ${order.status}`));
    else if (!riders.has(order.rider_id))
      report(new Error(`DOUBLE ASSIGNMENT: ${id} rider differs`));
  }),
);

for (const { readyAt, offeredAt, acceptedAt } of orders.values()) {
  if (offeredAt) latencies.offered.push(offeredAt - readyAt);
  if (acceptedAt) latencies.accepted.push(acceptedAt - readyAt);
}
const count = (text) => problems.filter((p) => p.startsWith(text)).length;
console.log(
  JSON.stringify(
    {
      orders: orders.size,
      delivered,
      riders: riderCount,
      double_assignments: count('DOUBLE ASSIGNMENT'),
      capacity_violations: count('CAPACITY VIOLATION'),
      problems: problems.length,
      ms_ready_to_offer_seen: summarize(latencies.offered),
      ms_ready_to_accepted: summarize(latencies.accepted),
      ms_ping: summarize(latencies.ping),
    },
    null,
    2,
  ),
);
for (const problem of problems.slice(0, 20)) console.error(problem);
process.exitCode = problems.length || delivered !== orderCount ? 1 : 0;
