import { redis } from '../../lib/redis.js';

const GEO_KEY = 'riders:geo';
const SEEN_KEY = 'riders:seen';

export async function recordLocations(riders) {
  if (riders.length === 0) return;
  const now = Date.now();
  const results = await redis
    .pipeline()
    .geoadd(GEO_KEY, ...riders.flatMap(({ id, lat, lng }) => [lng, lat, id]))
    .zadd(SEEN_KEY, ...riders.flatMap(({ id }) => [now, id]))
    .exec();
  // A pipeline resolves even when a command in it failed.
  const failed = results.find(([err]) => err);
  if (failed) throw failed[0];
}
