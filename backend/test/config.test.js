import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, test } from 'node:test';

const load = (env) =>
  new Promise((resolve) => {
    execFile(process.execPath, ['src/config.js'], { env, timeout: 20_000 }, (error, _out, stderr) =>
      resolve({ failed: error !== null, stderr }),
    );
  });

const valid = { DATABASE_URL: 'postgres://u@localhost/db', REDIS_URL: 'redis://localhost' };

describe('config', { concurrency: true }, () => {
  test('valid environment loads', async () => {
    assert.equal((await load(valid)).failed, false);
  });

  test('a missing variable stops startup and is named', async () => {
    const { failed, stderr } = await load({ REDIS_URL: valid.REDIS_URL });
    assert.equal(failed, true);
    assert.match(stderr, /DATABASE_URL/);
  });

  test('an invalid value is never printed', async () => {
    const { failed, stderr } = await load({ ...valid, DATABASE_URL: 'mysql://u:hunter2@host/db' });
    assert.equal(failed, true);
    assert.match(stderr, /DATABASE_URL/);
    assert.doesNotMatch(stderr, /hunter2/);
  });
});
