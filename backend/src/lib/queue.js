import { Queue } from 'bullmq';
import { config } from '../config.js';

export const dispatchQueue = new Queue('dispatch', {
  connection: { url: config.REDIS_URL },
  defaultJobOptions: { removeOnComplete: true, removeOnFail: 1000 },
});
