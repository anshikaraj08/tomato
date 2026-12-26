const MINUTE = 60_000;

// Time allowed for each stage. Together they make up the delivery promise.
const BUDGET = {
  payment: 3 * MINUTE,
  restaurant: 17 * MINUTE,
  assignment: 2 * MINUTE,
  rider: 23 * MINUTE,
};
export const PROMISE_MINUTES =
  Object.values(BUDGET).reduce((sum, budget) => sum + budget, 0) / MINUTE;

// `events` are the order's {type, at} rows, with `at` in milliseconds.
export function explainDelay(events, now = Date.now()) {
  const time = (type) => events.find((event) => event.type === type)?.at;
  const start = time('PLACED');
  const end = time('DELIVERED') ?? time('CANCELLED') ?? now;
  const late = end - start - PROMISE_MINUTES * MINUTE;
  if (late <= 0) return { reason: 'NOT_LATE', minutes_late: 0 };

  const marks = [start, time('PAID'), time('READY'), time('ASSIGNED'), end].map((at) => at ?? end);
  const overrun = Object.values(BUDGET).map((budget, i) => marks[i + 1] - marks[i] - budget);
  const worst = overrun.indexOf(Math.max(...overrun));
  const assignment = time('OFFER_EXPIRED') ? 'OFFERS_EXPIRED' : 'NO_RIDER_AVAILABLE';
  return {
    reason: ['PAYMENT_PENDING', 'RESTAURANT_SLOW', assignment, 'RIDER_SLOW'][worst],
    minutes_late: Math.ceil(late / MINUTE),
  };
}
