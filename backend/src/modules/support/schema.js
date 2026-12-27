import { z } from 'zod';
import { userText } from '../../lib/text.js';
import { STATUSES } from '../orders/transitions.js';

export const REASONS = [
  'PAYMENT_PENDING',
  'RESTAURANT_SLOW',
  'NO_RIDER_AVAILABLE',
  'OFFERS_EXPIRED',
  'RIDER_SLOW',
  'NOT_LATE',
];

export const askBody = z.strictObject({
  order_id: z.guid(),
  question: userText(1000),
});

export const askResponse = z.object({
  answer: z.string(),
  source: z.enum(['ai', 'template']),
  facts: z.object({
    order_id: z.string(),
    status: z.enum(STATUSES),
    paid: z.boolean(),
    eta_minutes: z.number().int().nullable(),
    delay_reason: z.enum(REASONS),
    minutes_late: z.number().int(),
  }),
});

export const delaysQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  cursor: z.guid().optional(),
});

export const delaysResponse = z.object({
  reasons: z.array(
    z.object({
      reason: z.enum(REASONS),
      count: z.number().int(),
      orders: z.array(
        z.object({
          id: z.string(),
          status: z.enum(STATUSES),
          minutes_late: z.number().int(),
        }),
      ),
    }),
  ),
  next_cursor: z.string().nullable(),
});
