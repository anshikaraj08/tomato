// Mock payment provider: node --env-file=.env scripts/pay.js <order_id> <amount> [base_url]
import { randomUUID } from 'node:crypto';
import { config } from '../src/config.js';
import { sign } from '../src/modules/payments/signature.js';

const [orderId, amount, baseUrl = `http://localhost:${config.PORT}`] = process.argv.slice(2);
const body = JSON.stringify({
  id: `evt_${randomUUID()}`,
  type: 'payment.succeeded',
  data: { order_id: orderId, amount: Number(amount) },
});
const res = await fetch(`${baseUrl}/api/payments/webhook`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-signature': sign(config.PAYMENT_WEBHOOK_SECRET, body),
  },
  body,
  signal: AbortSignal.timeout(10_000),
});
console.log(res.status, await res.text());
process.exitCode = res.ok ? 0 : 1;
