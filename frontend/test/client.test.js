import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { createApi } from '../src/api/client.js';
import { readEvents } from '../src/api/events.js';

const answers = {
  '/ok': [200, '{"ok":true}'],
  '/invalid': [
    400,
    '{"error":{"code":"VALIDATION_ERROR","message":"Request is invalid","details":[{"path":"body.items","message":"Too small"}]}}',
  ],
  '/expired': [401, '{"error":{"code":"UNAUTHENTICATED","message":"Expired","details":[]}}'],
  '/proxy': [502, '<html>Bad gateway</html>'],
};

describe('api client', () => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req);
    const [status, body] = answers[req.url];
    res.writeHead(status).end(body);
  });
  let url;
  before(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    server.closeAllConnections();
    server.close();
  });

  test('sends the token in the header only', async () => {
    assert.deepEqual(await createApi(url, { token: 'abc' }).get('/ok'), { ok: true });
    assert.equal(requests.at(-1).headers.authorization, 'Bearer abc');
    assert.equal(requests.at(-1).url, '/ok');
  });

  test('turns the shared error format into an error', async () => {
    await assert.rejects(createApi(url).post('/invalid', {}), {
      status: 400,
      code: 'VALIDATION_ERROR',
      details: [{ path: 'body.items', message: 'Too small' }],
    });
  });

  test('copes with an answer in another format, and with no server', async () => {
    await assert.rejects(createApi(url).get('/proxy'), { status: 502, code: 'UNEXPECTED' });
    await assert.rejects(createApi('http://127.0.0.1:1').get('/ok'), { code: 'UNREACHABLE' });
  });

  test('signs out on 401 only when signed in', async () => {
    let count = 0;
    const onSignedOut = () => count++;
    await assert.rejects(createApi(url, { onSignedOut }).get('/expired'));
    assert.equal(count, 0);
    await assert.rejects(createApi(url, { token: 'abc', onSignedOut }).get('/expired'));
    assert.equal(count, 1);
  });
});

describe('event stream reader', () => {
  const streamOf = (chunks, close = true) =>
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (close) controller.close();
      },
    });
  const collect = async (stream, silenceMs = 1000) => {
    const events = [];
    for await (const event of readEvents(stream, silenceMs)) events.push(event);
    return events;
  };

  test('reads events split at any byte and ignores heartbeats', async () => {
    const bytes = new TextEncoder().encode(
      ': ping\n\nevent: status\ndata: {"status":"READY","note":"é🍅"}\n\nevent: eta\ndata: {"eta_seconds":5}\n\n',
    );
    const expected = [
      { event: 'status', data: { status: 'READY', note: 'é🍅' } },
      { event: 'eta', data: { eta_seconds: 5 } },
    ];
    for (const size of [1, 7, bytes.length]) {
      const chunks = [];
      for (let i = 0; i < bytes.length; i += size) chunks.push(bytes.slice(i, i + size));
      assert.deepEqual(await collect(streamOf(chunks)), expected);
    }
  });

  test('gives up on a silent connection', async () => {
    await assert.rejects(collect(streamOf([], false), 20), /silent/);
  });
});
