import { PassThrough } from 'node:stream';
import { subscribe, unsubscribe } from '../../lib/bus.js';
import { sql } from '../../lib/db.js';
import { STATUSES } from '../orders/transitions.js';
import { getLocation } from '../riders/service.js';
import { etaSeconds } from './eta.js';

const HEARTBEAT_MS = 15_000;
const MAX_BUFFERED_BYTES = 64 * 1024;
const FINAL = ['DELIVERED', 'CANCELLED'];

const streams = new Set();

// Only ever grows during an order's life, so it exposes repeated or out-of-date messages.
const progress = ({ status, rider_id }) => STATUSES.indexOf(status) * 2 + (rider_id ? 1 : 0);

// Drop-offs of orders the same rider took earlier and still carries.
async function loadStops(orderId, riderId) {
  return sql`
    SELECT o.dropoff_lat AS lat, o.dropoff_lng AS lng
    FROM orders o JOIN offers f ON f.order_id = o.id AND f.status = 'ACCEPTED'
    WHERE o.rider_id = ${riderId} AND o.status IN ('READY', 'PICKED_UP')
      AND f.created_at < (SELECT created_at FROM offers
        WHERE order_id = ${orderId} AND status = 'ACCEPTED')
    ORDER BY f.created_at`;
}

async function loadState(orderId) {
  const [row] = await sql`
    SELECT o.status, o.rider_id, o.dropoff_lat, o.dropoff_lng, r.lat, r.lng,
      (SELECT created_at FROM order_events WHERE order_id = o.id AND type = 'ACCEPTED') AS accepted
    FROM orders o JOIN restaurants r ON r.user_id = o.restaurant_id WHERE o.id = ${orderId}`;
  const visible = row.rider_id && !FINAL.includes(row.status);
  const [rider, stops] = visible
    ? await Promise.all([getLocation(row.rider_id), loadStops(orderId, row.rider_id)])
    : [null, []];
  return {
    status: row.status,
    rider_id: row.rider_id,
    acceptedAt: row.accepted?.getTime(),
    restaurant: { lat: row.lat, lng: row.lng },
    dropoff: { lat: row.dropoff_lat, lng: row.dropoff_lng },
    rider,
    stops,
  };
}

export const getEta = async (orderId) => etaSeconds(await loadState(orderId));

function etaEvent(state) {
  const seconds = etaSeconds(state);
  return {
    eta_seconds: seconds,
    estimated_delivery_at:
      seconds === null ? null : new Date(Date.now() + seconds * 1000).toISOString(),
  };
}

// The caller must already have checked access to the order.
export async function openStream(orderId, log) {
  const stream = new PassThrough();
  const send = (event, data) => {
    if (stream.writableEnded || stream.destroyed) return;
    stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // A client that stopped reading is dropped, and can reconnect to a fresh snapshot.
    if (stream.writableLength > MAX_BUFFERED_BYTES) stream.destroy();
  };
  const orderChannel = `order:${orderId}`;
  const early = [];
  let state = null;
  let riderId = null;

  const onLocation = (location) => {
    state.rider = location;
    send('location', location);
    send('eta', etaEvent(state));
  };
  // The rider took or finished another order, so the stops before this one may have changed.
  const onRoute = () => {
    queue = queue.then(refreshStops).catch(fail);
  };
  const refreshStops = async () => {
    const stops = await loadStops(orderId, riderId);
    if (stops.length === state.stops.length) return;
    state.stops = stops;
    send('eta', etaEvent(state));
  };
  const leaveRider = () =>
    Promise.all([
      unsubscribe(`rider:${riderId}`, onLocation),
      unsubscribe(`route:${riderId}`, onRoute),
    ]);
  const watchRider = async () => {
    if (riderId || !state.rider_id) return;
    riderId = state.rider_id;
    await Promise.all([
      subscribe(`rider:${riderId}`, onLocation),
      subscribe(`route:${riderId}`, onRoute),
    ]);
    // The client may have left while the subscriptions were being made.
    if (stream.destroyed) await leaveRider();
  };
  const apply = async (update) => {
    if (progress(update) <= progress(state)) return;
    const assigned = !state.rider_id && update.rider_id;
    if (update.status === 'ACCEPTED') state.acceptedAt = Date.now();
    Object.assign(state, update);
    send('status', update);
    if (FINAL.includes(state.status)) {
      send('eta', etaEvent(state));
      stream.end();
      return;
    }
    if (assigned) {
      await watchRider();
      const [location, stops] = await Promise.all([
        getLocation(state.rider_id),
        loadStops(orderId, state.rider_id),
      ]);
      state.stops = stops;
      if (location) return onLocation(location);
    }
    send('eta', etaEvent(state));
  };
  // Updates run one at a time, so events keep their order.
  let queue = Promise.resolve();
  const fail = (err) => {
    log.error({ err }, 'tracking stream failed');
    stream.destroy();
  };
  const onOrder = (update) => {
    if (!state) early.push(update);
    else queue = queue.then(() => apply(update)).catch(fail);
  };

  const heartbeat = setInterval(() => stream.write(': ping\n\n'), HEARTBEAT_MS);
  const cleanup = () => {
    clearInterval(heartbeat);
    streams.delete(stream);
    Promise.all([unsubscribe(orderChannel, onOrder), riderId && leaveRider()]).catch((err) =>
      log.warn({ err }, 'unsubscribe failed'),
    );
  };
  stream.once('close', cleanup);
  stream.once('end', () => clearInterval(heartbeat));
  streams.add(stream);

  try {
    // Subscribe before reading, so nothing that happens in between is lost.
    await subscribe(orderChannel, onOrder);
    const initial = await loadState(orderId);
    state = initial;
    const { status, rider_id, rider } = state;
    send('snapshot', { order_id: orderId, status, rider_id, location: rider, ...etaEvent(state) });
    if (FINAL.includes(status)) {
      stream.end();
    } else {
      await watchRider();
      early.forEach(onOrder);
    }
  } catch (err) {
    stream.destroy();
    throw err;
  }
  return stream;
}

export function closeStreams() {
  for (const stream of streams) stream.end();
}
