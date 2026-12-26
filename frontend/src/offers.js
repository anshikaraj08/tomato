const OFFER_SECONDS = 30;

// The offers response has no expiry, so time is counted from when each offer was first seen.
// It can run a little long; the server has the final say.
export function trackOffers(seen, offers, now) {
  return new Map(offers.map(({ offer_id: id }) => [id, seen.get(id) ?? now]));
}

// `now` comes from a one-second clock, so it can be slightly older than `firstSeen`.
export const secondsLeft = (firstSeen, now) =>
  Math.min(OFFER_SECONDS, Math.max(0, Math.ceil(OFFER_SECONDS - (now - firstSeen) / 1000)));
