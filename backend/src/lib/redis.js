import { Redis } from 'ioredis';
import { config } from '../config.js';

const COMMAND_TIMEOUT_MS = 5_000;

export const redis = new Redis(config.REDIS_URL, { commandTimeout: COMMAND_TIMEOUT_MS });
