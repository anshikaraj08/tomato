import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import Fastify from 'fastify';
import { serializerCompiler } from 'fastify-type-provider-zod';
import { SignJWT } from 'jose';
import { buildApp } from '../src/app.js';
import { config } from '../src/config.js';
import { guardRoutes, issueToken } from '../src/lib/auth.js';
import { sql } from '../src/lib/db.js';
import { errorHandler } from '../src/lib/errors.js';
import { migrate } from '../src/lib/migrate.js';
import { redis } from '../src/lib/redis.js';
import { ensureDemoAccounts } from '../src/modules/auth/demo.js';
import { ensureAdmin } from '../src/modules/auth/service.js';

const app = buildApp({ evalHooks: true, demo: true });
const guarded = Fastify();
guarded.setErrorHandler(errorHandler);
guarded.setSerializerCompiler(serializerCompiler);
guarded.register(async (scope) => {
  guardRoutes(scope);
  scope.get('/riders/:id', { config: { roles: ['rider'], self: true } }, () => ({ ok: true }));
});

before(() => migrate());
after(() => Promise.all([app.close(), guarded.close()]));

const password = randomBytes(12).toString('hex');
const newEmail = () => `${randomUUID()}@example.com`;
const post = (url, payload) => app.inject({ method: 'POST', url, payload });
const near = { lat: 12.97, lng: 77.59 };

function assertError(res, status, code) {
  assert.equal(res.statusCode, status, res.body);
  const { error, ...rest } = res.json();
  assert.deepEqual(rest, {});
  assert.deepEqual(Object.keys(error), ['code', 'message', 'details']);
  assert.equal(error.code, code);
}

const visit = (id, token) =>
  guarded.inject({
    url: `/riders/${id}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

test('each role can register and log in', async () => {
  const extras = { customer: {}, restaurant: { location: near }, rider: { capacity: 2 } };
  await Promise.all(
    Object.entries(extras).map(async ([role, extra]) => {
      const email = newEmail();
      const registered = await post('/api/auth/register', { role, email, password, ...extra });
      assert.equal(registered.statusCode, 201, registered.body);
      const loggedIn = await post('/api/auth/login', { email: email.toUpperCase(), password });
      assert.equal(loggedIn.statusCode, 200, loggedIn.body);
      assert.equal(loggedIn.json().id, registered.json().id);
      assert.equal(loggedIn.json().role, role);
    }),
  );
});

test('passwords are stored salted, never in plain text', async () => {
  const emails = [newEmail(), newEmail()];
  await Promise.all(
    emails.map((email) => post('/api/auth/register', { role: 'customer', email, password })),
  );
  const rows = await sql`SELECT password_hash FROM users WHERE email IN ${sql(emails)}`;
  assert.equal(new Set(rows.map((row) => row.password_hash)).size, 2);
  assert.ok(rows.every((row) => !row.password_hash.includes(password)));
});

test('parallel registrations with one email create one user', async () => {
  const body = { role: 'customer', email: newEmail(), password };
  const results = await Promise.all(
    Array.from({ length: 5 }, () => post('/api/auth/register', body)),
  );
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [201, 409, 409, 409, 409]);
});

test('wrong password and unknown email give the same answer', async () => {
  const email = newEmail();
  await post('/api/auth/register', { role: 'customer', email, password });
  const [wrong, unknown] = await Promise.all([
    post('/api/auth/login', { email, password: `${password}x` }),
    post('/api/auth/login', { email: newEmail(), password }),
  ]);
  assertError(wrong, 401, 'INVALID_CREDENTIALS');
  assert.equal(wrong.body, unknown.body);
});

test('an admin comes only from the environment', async () => {
  assertError(
    await post('/api/auth/register', { role: 'admin', email: newEmail(), password }),
    400,
    'VALIDATION_ERROR',
  );
  await ensureAdmin();
  await ensureAdmin();
  const res = await post('/api/auth/login', {
    email: config.ADMIN_EMAIL,
    password: config.ADMIN_PASSWORD,
  });
  assert.equal(res.json().role, 'admin');
});

test('invalid input uses the one error format', async () => {
  const unknownField = { role: 'customer', email: newEmail(), password, is_admin: true };
  assertError(await post('/api/auth/register', unknownField), 400, 'VALIDATION_ERROR');

  const badEmail = await post('/api/auth/login', { email: 'nope', password });
  assertError(badEmail, 400, 'VALIDATION_ERROR');
  assert.equal(badEmail.json().error.details[0].path, 'body.email');

  const headers = { 'content-type': 'application/json' };
  const malformed = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers,
    payload: '{',
  });
  assertError(malformed, 400, 'INVALID_REQUEST');
  assertError(await app.inject('/nope'), 404, 'NOT_FOUND');
  assertError(await app.inject('/%zz'), 400, 'INVALID_REQUEST');
});

test('an unexpected failure hides its cause', async () => {
  const failing = Fastify();
  failing.setErrorHandler(errorHandler);
  failing.get('/', () => {
    throw new Error('secret detail');
  });
  const res = await failing.inject('/');
  assertError(res, 500, 'INTERNAL_ERROR');
  assert.doesNotMatch(res.body, /secret detail/);
});

test('the guard checks role and ownership', async () => {
  const [mine, other] = [randomUUID(), randomUUID()];
  const rider = await issueToken({ id: mine, role: 'rider' });
  const customer = await issueToken({ id: mine, role: 'customer' });
  assert.equal((await visit(mine, rider)).statusCode, 200);
  assertError(await visit(other, rider), 403, 'FORBIDDEN');
  assertError(await visit(mine, customer), 403, 'FORBIDDEN');
});

test('missing, expired, forged and unsigned tokens are refused', async () => {
  const id = randomUUID();
  const sign = (alg, exp, key) =>
    new SignJWT({ role: 'rider' })
      .setProtectedHeader({ alg })
      .setSubject(id)
      .setExpirationTime(exp)
      .sign(new TextEncoder().encode(key));
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const tokens = [
    undefined,
    await sign('HS256', '-1m', config.JWT_SECRET),
    await sign('HS256', '1h', randomBytes(32).toString('hex')),
    await sign('HS512', '1h', config.JWT_SECRET.repeat(2)),
    `${encode({ alg: 'none' })}.${encode({ sub: id, role: 'rider', exp: 9_999_999_999 })}.`,
  ];
  for (const token of tokens) assertError(await visit(id, token), 401, 'UNAUTHENTICATED');
});

test('a route without an access rule stops startup', async () => {
  const careless = Fastify();
  careless.register(async (scope) => {
    guardRoutes(scope);
    scope.get('/open', () => ({}));
  });
  await assert.rejects(async () => careless.ready(), /declares no access rule/);
});

test('eval actors have the exact shape, working tokens and nearby positions', async () => {
  const counts = { riders: 3, restaurants: 2, customers: 2 };
  const res = await post('/api/eval/actors', { ...counts, near, rider_capacity: 2 });
  assert.equal(res.statusCode, 201, res.body);
  const actors = res.json();
  assert.deepEqual(Object.keys(actors), ['riders', 'restaurants', 'customers']);
  for (const [group, n] of Object.entries(counts)) assert.equal(actors[group].length, n);
  assert.deepEqual(Object.keys(actors.riders[0]).sort(), ['capacity', 'id', 'token']);
  assert.deepEqual(Object.keys(actors.customers[0]).sort(), ['id', 'token']);
  assert.equal(actors.riders[0].capacity, 2);

  const [rider] = actors.riders;
  assert.equal((await visit(rider.id, rider.token)).statusCode, 200);
  const [[lng, lat]] = await redis.geopos('riders:geo', rider.id);
  assert.ok(Math.abs(lat - near.lat) < 0.03 && Math.abs(lng - near.lng) < 0.03);
});

test('eval actors can be created in bulk and at the edge of the map', async () => {
  const bulk = await post('/api/eval/actors', {
    riders: 1000,
    restaurants: 100,
    customers: 1000,
    near: { lat: 85.05, lng: 180 },
  });
  assert.equal(bulk.statusCode, 201, bulk.body.slice(0, 300));
  assert.equal(bulk.json().riders.length, 1000);
});

test('eval and demo payment routes do not exist when their flags are off', async () => {
  const locked = buildApp({ evalHooks: false, demo: false });
  const pay = await locked.inject({ method: 'POST', url: `/api/orders/${randomUUID()}/pay` });
  assertError(pay, 404, 'NOT_FOUND');
  const demo = await locked.inject('/api/auth/demo');
  assertError(demo, 404, 'NOT_FOUND');
  const res = await locked.inject({ method: 'POST', url: '/api/eval/actors', payload: { near } });
  assertError(res, 404, 'NOT_FOUND');
});

test('the listed demo accounts can log in, and none is an admin', async () => {
  await ensureDemoAccounts();
  await ensureDemoAccounts(); // every restart runs it again
  const { password: shared, accounts } = (await app.inject('/api/auth/demo')).json();
  assert.deepEqual(
    accounts.map(({ role }) => role),
    ['customer', 'restaurant', 'rider'],
  );
  for (const { role, email } of accounts) {
    const res = await post('/api/auth/login', { email, password: shared });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().role, role);
  }
});

test('a flood of logins is turned away quickly, and logins work again after it', async () => {
  const results = await Promise.all(
    Array.from({ length: 80 }, () => post('/api/auth/login', { email: newEmail(), password })),
  );
  const refused = results.filter((r) => r.statusCode === 503);
  assert.ok(refused.length > 0);
  assertError(refused[0], 503, 'BUSY');
  assert.ok(results.every((r) => [401, 503].includes(r.statusCode)));
  assert.equal((await post('/api/auth/login', { email: newEmail(), password })).statusCode, 401);
});

test('limits are per user and per login, and say when to retry', async () => {
  const [busy, quiet] = [randomUUID(), randomUUID()];
  const minute = Math.floor(Date.now() / 60_000);
  for (const window of [minute, minute + 1]) {
    await redis.set(`rate:user:${busy}:${window}`, config.RATE_LIMIT_PER_MINUTE, 'EX', 120);
  }
  const limited = await visit(busy, await issueToken({ id: busy, role: 'rider' }));
  assertError(limited, 429, 'RATE_LIMITED');
  assert.ok(Number(limited.headers['retry-after']) <= 60);
  assert.equal(
    (await visit(quiet, await issueToken({ id: quiet, role: 'rider' }))).statusCode,
    200,
  );

  const email = newEmail();
  for (const window of [minute, minute + 1]) {
    await redis.set(`rate:login:${email}:${window}`, 10, 'EX', 120);
  }
  assertError(await post('/api/auth/login', { email, password }), 429, 'RATE_LIMITED');
});

test('docs list every route', async () => {
  assert.equal((await app.inject('/docs')).statusCode, 200);
  const spec = (await app.inject('/docs/json')).json();
  assert.deepEqual(Object.keys(spec.paths).sort(), [
    '/api/auth/demo',
    '/api/auth/login',
    '/api/auth/register',
    '/api/eval/actors',
    '/api/ops/delays',
    '/api/orders',
    '/api/orders/{id}',
    '/api/orders/{id}/pay',
    '/api/orders/{id}/status',
    '/api/orders/{id}/track',
    '/api/payments/webhook',
    '/api/restaurants',
    '/api/restaurants/{id}',
    '/api/riders/{id}/location',
    '/api/riders/{id}/offers',
    '/api/riders/{id}/offers/{offerId}/accept',
    '/api/support/ask',
    '/health',
  ]);
  assert.ok(spec.paths['/api/auth/login'].post.requestBody);
});
