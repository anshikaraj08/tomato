import { EventEmitter } from 'node:events';
import { redis } from './redis.js';

// One Redis connection serves every subscriber in this process, however many viewers there are.
const listeners = new EventEmitter().setMaxListeners(0);
const subscriber = redis.duplicate();
subscriber.on('error', (err) => redis.emit('error', err));
subscriber.on('message', (channel, message) => listeners.emit(channel, JSON.parse(message)));

// Not awaited by callers: the change is already committed, and viewers resync on reconnect.
export const publish = (channel, message) =>
  redis.publish(channel, JSON.stringify(message)).catch((err) => redis.emit('error', err));

export async function subscribe(channel, listener) {
  listeners.on(channel, listener);
  // Repeating SUBSCRIBE is harmless, and waiting for it means the channel is live on return.
  await subscriber.subscribe(channel);
}

export async function unsubscribe(channel, listener) {
  listeners.off(channel, listener);
  if (listeners.listenerCount(channel) > 0) return;
  await subscriber.unsubscribe(channel);
  // Someone may have subscribed while that was in flight.
  if (listeners.listenerCount(channel) > 0) await subscriber.subscribe(channel);
}

export const closeBus = () => subscriber.disconnect();
