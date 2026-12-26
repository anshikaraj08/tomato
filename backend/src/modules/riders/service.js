import { redis } from '../../lib/redis.js';

const GEO_KEY = 'riders:geo';
const SEEN_KEY = 'riders:seen';
const ONLINE_MS = 60_000;
// Longer than ONLINE_MS, so cleanup never races a rider who is merely late.
const STALE_MS = 2 * ONLINE_MS;
const STALE_BATCH = 1_000;

// A pipeline resolves even when a command in it failed.
function unwrap(results) {
  const failed = results.find(([err]) => err);
  if (failed) throw failed[0];
  return results.map(([, value]) => value);
}

export async function recordLocations(riders) {
  if (riders.length === 0) return;
  const now = Date.now();
  const pipeline = redis
    .pipeline()
    .geoadd(GEO_KEY, ...riders.flatMap(({ id, lat, lng }) => [lng, lat, id]))
    .zadd(SEEN_KEY, ...riders.flatMap(({ id }) => [now, id]));
  for (const { id, lat, lng } of riders) {
    pipeline.publish(`rider:${id}`, JSON.stringify({ lat, lng }));
  }
  unwrap(await pipeline.exec());
}

export async function getLocation(riderId) {
  const [position] = await redis.geopos(GEO_KEY, riderId);
  return position && { lng: Number(position[0]), lat: Number(position[1]) };
}

// Ids of online riders, nearest first.
export async function findNearby({ lat, lng }, radiusKm) {
  const ids = await redis.geosearch(
    GEO_KEY,
    'FROMLONLAT',
    lng,
    lat,
    'BYRADIUS',
    radiusKm,
    'km',
    'ASC',
  );
  if (ids.length === 0) return [];
  const seen = await redis.zmscore(SEEN_KEY, ...ids);
  const cutoff = Date.now() - ONLINE_MS;
  return ids.filter((_, i) => Number(seen[i]) >= cutoff);
}

export async function removeStaleRiders() {
  const cutoff = Date.now() - STALE_MS;
  let stale;
  do {
    stale = await redis.zrangebyscore(SEEN_KEY, 0, cutoff, 'LIMIT', 0, STALE_BATCH);
    if (stale.length) {
      unwrap(
        await redis
          .pipeline()
          .zrem(GEO_KEY, ...stale)
          .zrem(SEEN_KEY, ...stale)
          .exec(),
      );
    }
  } while (stale.length === STALE_BATCH);
}
