import { Queue } from 'bullmq';
import { config } from '../config.js';

export const QUEUE_NAME = 'dispatch';
export const connection = { url: config.REDIS_URL };

export const dispatchQueue = new Queue(QUEUE_NAME, {
  connection,
  // Finished jobs are removed so their ids can be reused; the sweeper picks up anything failed.
  defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
});
