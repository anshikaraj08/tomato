import { distanceKm } from '../../lib/geo.js';

const ROAD_FACTOR = 1.4;
const SPEED_KMH = 20;
const STOP_SECONDS = 120;
const PREP_SECONDS = 15 * 60;

const travelSeconds = (from, to) => ((distanceKm(from, to) * ROAD_FACTOR) / SPEED_KMH) * 3600;

// Every drop on the way, each with its stop, ending at this order's own.
const routeSeconds = (from, drops) =>
  drops.reduce(
    (sum, drop, i) => sum + travelSeconds(i ? drops[i - 1] : from, drop) + STOP_SECONDS,
    0,
  );

// `rider` is the rider's last position or null. `stops` are drop-offs the rider makes first.
export function etaSeconds(
  { status, acceptedAt, restaurant, dropoff, rider, stops = [] },
  now = Date.now(),
) {
  if (status === 'DELIVERED' || status === 'CANCELLED') return null;
  if (status === 'PICKED_UP') {
    return Math.round(routeSeconds(rider ?? restaurant, [...stops, dropoff]));
  }
  let prep = 0;
  if (status === 'PLACED') prep = PREP_SECONDS;
  if (status === 'ACCEPTED') {
    prep = Math.max(0, PREP_SECONDS - (now - acceptedAt) / 1000);
  }
  const arrival = rider ? travelSeconds(rider, restaurant) : 0;
  return Math.round(
    Math.max(prep, arrival) + STOP_SECONDS + routeSeconds(restaurant, [...stops, dropoff]),
  );
}
