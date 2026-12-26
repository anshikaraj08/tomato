import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCE_SECONDS = 300;
const HEADER = /^t=(\d{1,12}),\s*v1=([0-9a-f]{64})$/;

const digest = (secret, timestamp, rawBody) =>
  createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();

const nowSeconds = () => Math.floor(Date.now() / 1000);

export const sign = (secret, rawBody, timestamp = nowSeconds()) =>
  `t=${timestamp},v1=${digest(secret, timestamp, rawBody).toString('hex')}`;

export function isValidSignature(secret, rawBody, header) {
  const [, timestamp, signature] = HEADER.exec(header ?? '') ?? [];
  if (!signature) return false;
  const matches = timingSafeEqual(
    Buffer.from(signature, 'hex'),
    digest(secret, timestamp, rawBody),
  );
  return matches && Math.abs(nowSeconds() - Number(timestamp)) <= TOLERANCE_SECONDS;
}
