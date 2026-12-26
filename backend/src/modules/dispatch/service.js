import { publish } from '../../lib/bus.js';
import { sql } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { distanceKm } from '../../lib/geo.js';
import { dispatchQueue } from '../../lib/queue.js';
import { findNearby } from '../riders/service.js';

const OFFER_SECONDS = 30;
const EXPIRY_MARGIN_MS = 100;
const RADII_KM = [3, 6, 12, 25];
const MAX_ATTEMPTS = 10;
const SWEEP_BATCH = 500;
const BATCH_PICKUP_KM = 0.5;
const BATCH_DROPOFF_KM = 1.5;
const SURGE_RADIUS_KM = 6;
const SURGE_LATITUDE_SPAN = SURGE_RADIUS_KM / 110; // a degree of latitude is at least 110 km

const dropoffOf = (order) => ({ lat: order.dropoff_lat, lng: order.dropoff_lng });

export class NoRiderError extends Error {}

const dispatchJob = (orderId) => ({
  name: 'dispatch',
  data: { orderId },
  opts: { jobId: `dispatch-${orderId}`, attempts: MAX_ATTEMPTS, backoff: { type: 'custom' } },
});
const expiryJob = (offerId, delay = 0) => ({
  name: 'expire',
  data: { offerId },
  opts: { jobId: `expire-${offerId}`, delay },
});

// Not awaited by callers: the change is already committed, and the sweeper requeues lost jobs.
const enqueue = ({ name, data, opts }) =>
  dispatchQueue.add(name, data, opts).catch((err) => dispatchQueue.emit('error', err));

export const enqueueDispatch = (orderId) => enqueue(dispatchJob(orderId));

export const releaseSlot = (tx, riderId) =>
  tx`UPDATE riders SET load = load - 1 WHERE user_id = ${riderId}`;

// The caller holds the order lock.
export async function withdrawOffer(tx, orderId) {
  const [offer] = await tx`UPDATE offers SET status = 'WITHDRAWN'
    WHERE order_id = ${orderId} AND status IN ('PENDING', 'ACCEPTED') RETURNING rider_id`;
  if (offer) await releaseSlot(tx, offer.rider_id);
}

// Riders already collecting close by, with a drop-off close to this one, come first.
async function preferBatches(order, nearby) {
  const current = await sql`
    SELECT o.rider_id, o.dropoff_lat, o.dropoff_lng, r.lat, r.lng
    FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id
    WHERE o.rider_id = ANY(${nearby}::uuid[]) AND o.status = 'READY'`;
  const matches = new Set(
    current
      .filter(
        (other) =>
          distanceKm(order, other) <= BATCH_PICKUP_KM &&
          distanceKm(dropoffOf(order), dropoffOf(other)) <= BATCH_DROPOFF_KM,
      )
      .map((other) => other.rider_id),
  );
  return [...nearby.filter((id) => matches.has(id)), ...nearby.filter((id) => !matches.has(id))];
}

// The oldest waiting order in the area when waiting orders outnumber free slots, else null.
async function findSurge(order) {
  const nearby = await findNearby(order, SURGE_RADIUS_KM);
  const [[{ free }], orders] = await Promise.all([
    sql`SELECT coalesce(sum(capacity - load), 0)::int AS free FROM riders
      WHERE user_id = ANY(${nearby}::uuid[])`,
    sql`SELECT o.id, r.lat, r.lng FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id
      WHERE o.status = 'READY' AND o.rider_id IS NULL
        AND r.lat BETWEEN ${order.lat - SURGE_LATITUDE_SPAN} AND ${order.lat + SURGE_LATITUDE_SPAN}
        AND NOT EXISTS (SELECT 1 FROM offers WHERE order_id = o.id AND status = 'PENDING')
      ORDER BY o.updated_at LIMIT ${SWEEP_BATCH}`,
  ]);
  const waiting = orders.filter((other) => distanceKm(order, other) <= SURGE_RADIUS_KM);
  return waiting.length > free ? waiting[0].id : null;
}

const findWaiting = async (orderId) => {
  const [order] = await sql`
    SELECT o.id, o.dropoff_lat, o.dropoff_lng, r.lat, r.lng,
      (SELECT count(*)::int FROM offers WHERE order_id = o.id) AS tried
    FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id
    WHERE o.id = ${orderId} AND o.status = 'READY' AND o.rider_id IS NULL`;
  return order;
};

// Offers a READY order to the best rider with a free slot. Safe to run any number of times.
// During a surge the oldest waiting order nearby is served first, whichever job is running.
export async function offerOrder(orderId, attempt = 0) {
  const order = await findWaiting(orderId);
  if (!order) return null;
  const oldestId = await findSurge(order);
  if (oldestId && oldestId !== orderId) {
    const oldest = await findWaiting(oldestId);
    if (oldest) await makeOffer(oldest, RADII_KM.length - 1);
  }
  // Each ignored offer also widens the search, so the order moves on to new riders.
  const step = oldestId ? RADII_KM.length - 1 : attempt + order.tried;
  const offer = await makeOffer(order, step, attempt === 0);
  if (offer === undefined) throw new NoRiderError('No rider available');
  return offer;
}

// Resolves to the offer, null when the order no longer needs one, or undefined with no free rider.
async function makeOffer(order, step, recordFailure = false) {
  const orderId = order.id;
  const radius = RADII_KM[Math.min(step, RADII_KM.length - 1)];
  const nearby = await preferBatches(order, await findNearby(order, radius));

  const offer = await sql.begin(async (tx) => {
    const [waiting] = await tx`SELECT id FROM orders
      WHERE id = ${orderId} AND status = 'READY' AND rider_id IS NULL FOR UPDATE`;
    if (!waiting) return null;
    const [live] = await tx`
      SELECT id FROM offers WHERE order_id = ${orderId} AND status IN ('PENDING', 'ACCEPTED')`;
    if (live) return null;

    // Riders who let this order expire come last, then in the given order. SKIP LOCKED means a
    // transaction never waits for a rider row, so two of them cannot deadlock.
    const [rider] = await tx`
      UPDATE riders SET load = load + 1 WHERE user_id = (
        SELECT r.user_id FROM unnest(${nearby}::uuid[]) WITH ORDINALITY AS near (id, rank)
        JOIN riders r ON r.user_id = near.id
        WHERE r.load < r.capacity
        ORDER BY (SELECT count(*) FROM offers x
          WHERE x.order_id = ${orderId} AND x.rider_id = r.user_id), near.rank
        LIMIT 1 FOR NO KEY UPDATE OF r SKIP LOCKED
      ) RETURNING user_id`;
    if (!rider) {
      if (recordFailure) {
        await tx`INSERT INTO order_events (order_id, type) VALUES (${orderId}, 'NO_RIDER')`;
      }
      return undefined;
    }
    const [created] = await tx`
      INSERT INTO offers (order_id, rider_id, expires_at) VALUES (${orderId}, ${rider.user_id},
        clock_timestamp() + make_interval(secs => ${OFFER_SECONDS})) RETURNING id, rider_id`;
    await tx`INSERT INTO order_events (order_id, type, actor_id)
      VALUES (${orderId}, 'OFFERED', ${rider.user_id})`;
    return created;
  });

  if (offer) enqueue(expiryJob(offer.id, OFFER_SECONDS * 1000 + EXPIRY_MARGIN_MS));
  return offer;
}

export async function expireOffer(offerId) {
  const orderId = await sql.begin(async (tx) => {
    const [order] = await tx`SELECT id FROM orders
      WHERE id = (SELECT order_id FROM offers WHERE id = ${offerId}) FOR UPDATE`;
    const [expired] = await tx`UPDATE offers SET status = 'EXPIRED'
      WHERE id = ${offerId} AND status = 'PENDING' AND expires_at <= clock_timestamp()
      RETURNING rider_id`;
    if (!expired) return null;
    await releaseSlot(tx, expired.rider_id);
    await tx`INSERT INTO order_events (order_id, type, actor_id)
      VALUES (${order.id}, 'OFFER_EXPIRED', ${expired.rider_id})`;
    return order.id;
  });
  if (orderId) enqueueDispatch(orderId);
}

export const listOffers = (riderId) =>
  sql`SELECT id AS offer_id, order_id FROM offers
    WHERE rider_id = ${riderId} AND status = 'PENDING' AND expires_at > clock_timestamp()
    ORDER BY created_at`;

export async function acceptOffer(riderId, offerId) {
  const accepted = await sql.begin(async (tx) => {
    const [found] = await tx`SELECT order_id, rider_id FROM offers WHERE id = ${offerId}`;
    if (!found) throw new AppError(404, 'OFFER_NOT_FOUND', 'Offer not found');
    if (found.rider_id !== riderId) {
      throw new AppError(403, 'FORBIDDEN', 'This offer belongs to another rider');
    }
    await tx`SELECT id FROM orders WHERE id = ${found.order_id} FOR UPDATE`;
    // Read only after the order lock is held, so the state and the clock are current.
    const [offer] = await tx`SELECT status, expires_at > clock_timestamp() AS live
      FROM offers WHERE id = ${offerId} FOR UPDATE`;

    const accepted = { offer_id: offerId, order_id: found.order_id, status: 'ACCEPTED' };
    if (offer.status === 'ACCEPTED') return accepted;
    if (offer.status === 'WITHDRAWN') {
      throw new AppError(409, 'OFFER_WITHDRAWN', 'The order was cancelled');
    }
    if (offer.status === 'EXPIRED' || !offer.live) {
      throw new AppError(409, 'OFFER_EXPIRED', 'The offer has expired');
    }
    await tx`UPDATE offers SET status = 'ACCEPTED' WHERE id = ${offerId}`;
    await tx`UPDATE orders SET rider_id = ${riderId}, updated_at = now()
      WHERE id = ${found.order_id}`;
    await tx`INSERT INTO order_events (order_id, type, actor_id)
      VALUES (${found.order_id}, 'ASSIGNED', ${riderId})`;
    return accepted;
  });
  publish(`order:${accepted.order_id}`, { status: 'READY', rider_id: riderId });
  publish(`route:${riderId}`, {});
  return accepted;
}

// Requeues work whose job was lost, for example by a crash between commit and enqueue.
// Waiting orders are sampled at random, so a backlog nobody can serve never hides newer ones.
export async function sweep() {
  const [overdue, waiting] = await Promise.all([
    sql`SELECT id FROM offers WHERE status = 'PENDING' AND expires_at <= now()
      ORDER BY expires_at LIMIT ${SWEEP_BATCH}`,
    sql`SELECT id FROM orders o WHERE status = 'READY' AND rider_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM offers WHERE order_id = o.id AND status = 'PENDING')
      ORDER BY random() LIMIT ${SWEEP_BATCH}`,
  ]);
  const jobs = [
    ...overdue.map(({ id }) => expiryJob(id)),
    ...waiting.map(({ id }) => dispatchJob(id)),
  ];
  if (jobs.length) await dispatchQueue.addBulk(jobs);
}
