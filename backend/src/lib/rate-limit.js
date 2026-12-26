import { AppError } from './errors.js';
import { redis } from './redis.js';

const WINDOW_SECONDS = 60;

// Fixed one-minute windows. If Redis is down the request is allowed: limits protect the service,
// they are not an access check.
export async function limitRate(subject, max, request, reply) {
  const now = Math.floor(Date.now() / 1000);
  const key = `rate:${subject}:${Math.floor(now / WINDOW_SECONDS)}`;
  let count;
  try {
    [[, count]] = await redis.pipeline().incr(key).expire(key, WINDOW_SECONDS).exec();
  } catch (err) {
    request.log.error({ err }, 'rate limit unavailable');
    return;
  }
  if (count > max) {
    reply.header('retry-after', WINDOW_SECONDS - (now % WINDOW_SECONDS));
    throw new AppError(429, 'RATE_LIMITED', 'Too many requests, try again shortly');
  }
}
