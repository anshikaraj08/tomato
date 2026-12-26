import { setInterval } from 'node:timers/promises';
import { Worker } from 'bullmq';
import { connection, QUEUE_NAME } from '../../lib/queue.js';
import { removeStaleRiders } from '../riders/service.js';
import { expireOffer, NoRiderError, offerOrder, sweep } from './service.js';

const CONCURRENCY = 8;
const SWEEP_MS = 3_000;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 5_000;

const HANDLERS = {
  dispatch: (job) => offerOrder(job.data.orderId, job.attemptsMade),
  expire: (job) => expireOffer(job.data.offerId),
};

export function startDispatcher(log) {
  const worker = new Worker(QUEUE_NAME, (job) => HANDLERS[job.name](job), {
    connection,
    concurrency: CONCURRENCY,
    settings: {
      backoffStrategy: (attempts) => Math.min(FIRST_RETRY_MS * 2 ** (attempts - 1), MAX_RETRY_MS),
    },
  });
  worker.on('error', (err) => log.error({ err }, 'dispatch worker error'));
  worker.on('failed', (job, err) => {
    if (!(err instanceof NoRiderError)) log.error({ err, job: job?.id }, 'dispatch job failed');
  });

  const stopping = new AbortController();
  const sweeper = (async () => {
    for await (const _ of setInterval(SWEEP_MS, null, { signal: stopping.signal })) {
      await Promise.all([sweep(), removeStaleRiders()]).catch((err) =>
        log.error({ err }, 'sweep failed'),
      );
    }
  })().catch((err) => {
    if (err.name !== 'AbortError') throw err;
  });

  return async () => {
    stopping.abort();
    await Promise.all([worker.close(), sweeper]);
  };
}
