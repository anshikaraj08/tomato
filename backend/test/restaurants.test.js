import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config.js';
import { app, call, createActors } from './helpers.js';

const ORIGIN = config.CORS_ORIGINS[0];

describe('restaurants and CORS', () => {
  let actors;
  before(async () => {
    actors = await createActors({ customers: 1, restaurants: 3, riders: 1 });
  });
  after(() => app.close());

  const nearby = (user, { lat, lng }) =>
    call(user, 'GET', `/api/restaurants?lat=${lat}&lng=${lng}`);

  test('lists nearby restaurants, closest first, with no private fields', async () => {
    const { status, body } = await nearby(actors.customers[0], actors.near);
    assert.equal(status, 200);
    const ids = body.restaurants.map((r) => r.id);
    for (const { id } of actors.restaurants) assert.ok(ids.includes(id));
    const distances = body.restaurants.map((r) => r.distance_km);
    assert.deepEqual(
      distances,
      distances.toSorted((a, b) => a - b),
    );
    assert.deepEqual(Object.keys(body.restaurants[0]).sort(), ['distance_km', 'id', 'location']);
  });

  test('leaves out restaurants beyond the radius', async () => {
    const { body } = await nearby(actors.customers[0], {
      lat: actors.near.lat + 1,
      lng: actors.near.lng,
    });
    const ids = body.restaurants.map((r) => r.id);
    for (const { id } of actors.restaurants) assert.ok(!ids.includes(id));
  });

  test('a rider can read one restaurant location', async () => {
    const [{ id }] = actors.restaurants;
    const { status, body } = await call(actors.riders[0], 'GET', `/api/restaurants/${id}`);
    assert.equal(status, 200);
    assert.equal(body.id, id);
    const missing = await call(actors.riders[0], 'GET', `/api/restaurants/${actors.riders[0].id}`);
    assert.equal(missing.code, 'RESTAURANT_NOT_FOUND');
  });

  test('refuses anonymous callers and bad coordinates', async () => {
    assert.equal((await nearby(null, actors.near)).status, 401);
    for (const lat of ['', 'abc', 99]) {
      assert.equal((await nearby(actors.customers[0], { lat, lng: 0 })).status, 400);
    }
  });

  const preflight = (origin) =>
    app.inject({
      method: 'OPTIONS',
      url: '/api/orders',
      headers: { origin, 'access-control-request-method': 'POST' },
    });

  test('CORS allows only listed origins', async () => {
    const allowed = await preflight(ORIGIN);
    assert.equal(allowed.statusCode, 204);
    assert.equal(allowed.headers['access-control-allow-origin'], ORIGIN);
    assert.match(allowed.headers['access-control-allow-headers'], /Idempotency-Key/);

    const other = await preflight('https://evil.example');
    assert.equal(other.headers['access-control-allow-origin'], undefined);
  });

  test('errors reach an allowed origin too', async () => {
    const res = await app.inject({ url: '/api/orders', headers: { origin: ORIGIN } });
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers['access-control-allow-origin'], ORIGIN);
  });
});
