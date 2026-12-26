import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKeyring } from '../src/idempotency.js';
import { secondsLeft, trackOffers } from '../src/offers.js';
import { applyEvent, isPermanent, retryDelay } from '../src/tracking.js';

test('a retry reuses the idempotency key, a changed or new order does not', () => {
  let n = 0;
  const keyring = createKeyring(() => ++n);
  assert.equal(keyring.keyFor({ quantity: 1 }), 1);
  assert.equal(keyring.keyFor({ quantity: 1 }), 1);
  assert.equal(keyring.keyFor({ quantity: 2 }), 2);
  keyring.clear();
  assert.equal(keyring.keyFor({ quantity: 2 }), 3);
});

test('an offer counts down from when it was first seen', () => {
  const first = trackOffers(new Map(), [{ offer_id: 'a' }], 1000);
  const second = trackOffers(first, [{ offer_id: 'a' }, { offer_id: 'b' }], 11_000);
  assert.equal(secondsLeft(second.get('a'), 11_000), 20);
  assert.equal(secondsLeft(second.get('b'), 11_000), 30);
  assert.equal(secondsLeft(second.get('a'), 99_000), 0);
  assert.equal(secondsLeft(second.get('b'), 10_500), 30);
  assert.deepEqual([...trackOffers(second, [{ offer_id: 'b' }], 12_000).keys()], ['b']);
});

test('stream events build up the tracked order, and delivery hides the rider', () => {
  const events = [
    { event: 'snapshot', data: { status: 'READY', rider_id: null, location: null } },
    { event: 'status', data: { status: 'READY', rider_id: 'r' } },
    { event: 'location', data: { lat: 1, lng: 2 } },
    { event: 'eta', data: { eta_seconds: 60 } },
  ];
  const state = events.reduce(applyEvent, null);
  assert.deepEqual(state, {
    status: 'READY',
    rider_id: 'r',
    location: { lat: 1, lng: 2 },
    eta_seconds: 60,
  });
  const done = applyEvent(state, { event: 'status', data: { status: 'DELIVERED', rider_id: 'r' } });
  assert.equal(done.location, null);
});

test('reconnects back off, and stop only when retrying cannot help', () => {
  assert.deepEqual([0, 1, 10].map(retryDelay), [1000, 2000, 15_000]);
  assert.equal(isPermanent({ status: 403 }), true);
  for (const status of [0, 429, 503, undefined]) assert.equal(isPermanent({ status }), false);
});
