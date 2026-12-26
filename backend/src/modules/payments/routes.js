import { z } from 'zod';
import { config } from '../../config.js';
import { AppError } from '../../lib/errors.js';
import { recordPayment } from './service.js';
import { isValidSignature } from './signature.js';

// Not strict: a provider may add fields to its events over time.
const eventBody = z.object({
  id: z.string().min(1).max(200),
  type: z.string().min(1).max(100),
  data: z.object({ order_id: z.guid(), amount: z.number().int().min(0) }),
});

// Runs before validation, so nothing in the body is parsed until its signature is verified.
async function verifySignature(request) {
  const raw = request.body ?? Buffer.alloc(0);
  if (!isValidSignature(config.PAYMENT_WEBHOOK_SECRET, raw, request.headers['x-signature'])) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'The signature is missing, invalid or stale');
  }
  try {
    request.body = JSON.parse(raw);
  } catch {
    throw new AppError(400, 'INVALID_REQUEST', 'The body is not valid JSON');
  }
}

export async function paymentRoutes(app) {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));

  app.post(
    '/api/payments/webhook',
    {
      config: { public: true },
      preValidation: verifySignature,
      schema: { body: eventBody, response: { 200: z.object({ received: z.literal(true) }) } },
    },
    async (request) => {
      await recordPayment(request.body);
      return { received: true };
    },
  );
}
