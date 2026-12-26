import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { migrate } from '../src/lib/migrate.js';
import { redis } from '../src/lib/redis.js';
import { findNearby, removeStaleRiders } from '../src/modules/riders/service.js';
import { app, call, createActors, somewhere } from './helpers.js';

before(() => migrate());
after(() => app.close());

const ping = (rider, location, id = rider.id) =>
  call(rider, 'POST', `/api/riders/${id}/location`, location);

const lastSeen = (rider, secondsAgo) =>
  redis.zadd('riders:seen', Date.now() - secondsAgo * 1000, rider.id);

test('nearest first, within the radius, online only', async () => {
  const { riders } = await createActors({ riders: 4 }, somewhere());
  const spot = somewhere();
  const offsets = [0.02, 0.005, 0.01, 0.5];
  for (const [i, offset] of offsets.entries()) {
    assert.equal((await ping(riders[i], { ...spot, lat: spot.lat + offset })).status, 200);
  }
  const [far, near, middle] = riders.map((r) => r.id);
  assert.deepEqual(await findNearby(spot, 5), [near, middle, far]);

  await lastSeen(riders[1], 61);
  assert.deepEqual(await findNearby(spot, 5), [middle, far]);
  await lastSeen(riders[1], 121);
  await removeStaleRiders();
  assert.deepEqual(await redis.geopos('riders:geo', near), [null]);

  await ping(riders[1], spot);
  assert.deepEqual(await findNearby(spot, 5), [near, middle, far]);
});

test('a rider can only report their own valid position', async () => {
  const { riders, customers } = await createActors({ riders: 2, customers: 1 });
  const here = somewhere();
  assert.equal((await ping(riders[0], here, riders[1].id)).status, 403);
  assert.equal((await ping(customers[0], here)).status, 403);
  assert.equal((await ping(riders[0], { lat: 200, lng: 0 })).status, 400);
  assert.equal((await ping(riders[0], { ...here, speed: 1 })).status, 400);
});
