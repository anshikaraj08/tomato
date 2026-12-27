import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { buildApp } from '../src/app.js';
import { sql } from '../src/lib/db.js';
import { migrate } from '../src/lib/migrate.js';

const app = buildApp();

before(() => migrate());
after(() => app.close());

test('health reports both stores up', async () => {
  const res = await app.inject('/health');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { status: 'ok', postgres: true, redis: true });
});

test('the root address opens the API docs', async () => {
  const res = await app.inject('/');
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/docs');
});

test('parallel migrations are safe and apply nothing twice', async () => {
  assert.deepEqual(await Promise.all([migrate(), migrate(), migrate()]), [[], [], []]);
});

test('the database refuses a rider load above capacity', async () => {
  const rollback = new Error('rollback');
  await assert.rejects(
    sql.begin(async (tx) => {
      const [user] = await tx`INSERT INTO users (role) VALUES ('rider') RETURNING id`;
      await tx`INSERT INTO riders (user_id, capacity, load) VALUES (${user.id}, 1, 2)`;
      throw rollback;
    }),
    { code: '23514' },
  );
});
