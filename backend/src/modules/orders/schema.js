import { z } from 'zod';
import { locationSchema } from '../../lib/geo.js';
import { userText } from '../../lib/text.js';
import { STATUSES } from './transitions.js';

const MAX_PRICE = 10_000_000;

const item = z.strictObject({
  name: userText(200),
  quantity: z.number().int().min(1).max(100),
  price: z.number().int().min(0).max(MAX_PRICE),
});

export const createBody = z.strictObject({
  restaurant_id: z.guid(),
  items: z.array(item).min(1).max(50),
  dropoff: locationSchema,
});

export const createHeaders = z.object({ 'idempotency-key': z.string().trim().min(1).max(200) });

export const orderParams = z.strictObject({ id: z.guid() });
export const statusBody = z.strictObject({ status: z.enum(STATUSES) });

export const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.guid().optional(),
});

export const orderResponse = z.object({
  id: z.string(),
  status: z.enum(STATUSES),
  total: z.number().int(),
  paid: z.boolean(),
  customer_id: z.string(),
  restaurant_id: z.string(),
  rider_id: z.string().nullable(),
  items: z.array(z.object({ name: z.string(), quantity: z.number(), price: z.number() })),
  dropoff: z.object({ lat: z.number(), lng: z.number() }),
  created_at: z.string(),
  updated_at: z.string(),
});

export const listResponse = z.object({
  orders: z.array(orderResponse),
  next_cursor: z.string().nullable(),
});
