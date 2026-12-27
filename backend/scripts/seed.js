// Creates demo restaurants and a rider near a point, through the public API:
// npm run seed -- --lat 12.97 --lng 77.59 [--url https://api.example.com]
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';

const RESTAURANTS = 3;
const SPREAD_DEGREES = 0.02; // about 2 km

const { values } = parseArgs({
  // Node reads a separate "-33.8" as an option, so southern and western points need `=`.
  options: {
    lat: { type: 'string' },
    lng: { type: 'string' },
    url: { type: 'string', default: 'http://localhost:3000' },
  },
});
const near = { lat: Number.parseFloat(values.lat), lng: Number.parseFloat(values.lng) };
if (Number.isNaN(near.lat) || Number.isNaN(near.lng)) {
  throw new Error('Usage: npm run seed -- --lat=12.97 --lng=77.59');
}

const tag = randomBytes(3).toString('hex');
const password = randomBytes(6).toString('hex');
const scatter = (value) => value + (Math.random() * 2 - 1) * SPREAD_DEGREES;

async function register(name, body) {
  const email = `${name}-${tag}@example.com`;
  const res = await fetch(`${values.url}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Could not create ${email}: ${await res.text()}`);
  const { id } = await res.json();
  return { 'shown as': id.slice(0, 8).toUpperCase(), role: body.role, email, password };
}

const accounts = await Promise.all([
  ...Array.from({ length: RESTAURANTS }, (_, i) =>
    register(`restaurant${i + 1}`, {
      role: 'restaurant',
      location: { lat: scatter(near.lat), lng: scatter(near.lng) },
    }),
  ),
  register('rider', { role: 'rider', capacity: 2 }),
]);
console.table(accounts);
