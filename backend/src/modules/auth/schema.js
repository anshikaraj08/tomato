import { z } from 'zod';
import { locationSchema } from '../../lib/geo.js';

const MAX_CAPACITY = 10;

const email = z.email().max(254).toLowerCase();
const credentials = { email, password: z.string().min(8).max(128) };

export const registerBody = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('customer'), ...credentials }),
  z.strictObject({ role: z.literal('restaurant'), ...credentials, location: locationSchema }),
  z.strictObject({
    role: z.literal('rider'),
    ...credentials,
    capacity: z.number().int().min(1).max(MAX_CAPACITY).default(1),
  }),
]);

export const loginBody = z.strictObject({ email, password: z.string().min(1).max(128) });

export const session = z.object({ id: z.uuid(), role: z.string(), token: z.string() });
