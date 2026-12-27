import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { describe, test } from 'node:test';

const load = (env) =>
  new Promise((resolve) => {
    execFile(process.execPath, ['src/config.js'], { env, timeout: 20_000 }, (error, _out, stderr) =>
      resolve({ failed: error !== null, stderr }),
    );
  });

const valid = {
  DATABASE_URL: 'postgres://u@localhost/db',
  REDIS_URL: 'redis://localhost',
  JWT_SECRET: randomBytes(32).toString('hex'),
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD: randomBytes(16).toString('hex'),
  PAYMENT_WEBHOOK_SECRET: randomBytes(24).toString('hex'),
  GROQ_API_KEY: randomBytes(16).toString('hex'),
  GROQ_MODEL: 'stub',
  GROQ_URL: 'https://groq.invalid',
};

describe('config', { concurrency: true }, () => {
  test('valid environment loads', async () => {
    assert.equal((await load(valid)).failed, false);
  });

  test('a missing variable stops startup and is named', async () => {
    const { failed, stderr } = await load({ ...valid, JWT_SECRET: '' });
    assert.equal(failed, true);
    assert.match(stderr, /JWT_SECRET/);
  });

  test('a CORS origin with a path or wildcard stops startup', async () => {
    for (const CORS_ORIGINS of ['*', 'https://site.example/app']) {
      assert.equal((await load({ ...valid, CORS_ORIGINS })).failed, true);
    }
  });

  test('the demo needs its own password', async () => {
    const { failed, stderr } = await load({ ...valid, DEMO_ENABLED: 'true' });
    assert.equal(failed, true);
    assert.match(stderr, /DEMO_PASSWORD/);
  });

  test('an invalid value is never printed', async () => {
    const { failed, stderr } = await load({ ...valid, DATABASE_URL: 'mysql://u:hunter2@host/db' });
    assert.equal(failed, true);
    assert.match(stderr, /DATABASE_URL/);
    assert.doesNotMatch(stderr, /hunter2/);
  });
});
