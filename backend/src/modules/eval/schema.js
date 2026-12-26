import { z } from 'zod';
import { locationSchema } from '../../lib/geo.js';

const MAX_ACTORS = 5_000;
const count = z.number().int().min(0).max(MAX_ACTORS).default(0);

export const actorsBody = z.strictObject({
  riders: count,
  restaurants: count,
  customers: count,
  near: locationSchema,
  rider_capacity: z.number().int().min(1).max(100).default(2),
});

const actor = z.object({ id: z.uuid(), token: z.string() });

export const actorsResponse = z.object({
  riders: z.array(actor.extend({ capacity: z.number().int() })),
  restaurants: z.array(actor),
  customers: z.array(actor),
});
