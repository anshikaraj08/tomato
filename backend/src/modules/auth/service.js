import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { issueToken } from '../../lib/auth.js';
import { sql } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';

const SCRYPT = { N: 2 ** 14, r: 8, p: 5 };
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const scryptAsync = promisify(scrypt);

// Hashing is slow on purpose, so a flood of logins or registrations must not take over the CPU.
const MAX_HASHING = 2;
const MAX_WAITING = 50;
let hashing = 0;
const waiting = [];

async function derive(password, salt) {
  if (hashing < MAX_HASHING) hashing++;
  else if (waiting.length < MAX_WAITING) await new Promise((resolve) => waiting.push(resolve));
  else throw new AppError(503, 'BUSY', 'Too many sign-ins right now, try again shortly');
  try {
    return await scryptAsync(password, salt, KEY_BYTES, SCRYPT);
  } finally {
    const next = waiting.shift();
    if (next)
      next(); // hands this slot over
    else hashing--;
  }
}

export async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password, salt);
  return `${salt.toString('base64')}:${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [salt, key] = stored.split(':').map((part) => Buffer.from(part, 'base64'));
  return timingSafeEqual(key, await derive(password, salt));
}

// Checked when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = await hashPassword(randomBytes(SALT_BYTES).toString('hex'));

const toSession = async ({ id, role }) => ({ id, role, token: await issueToken({ id, role }) });

export async function register({ email, password, role, location, capacity }) {
  const passwordHash = await hashPassword(password);
  const user = await sql.begin(async (tx) => {
    const [created] = await tx`
      INSERT INTO users (role, email, password_hash) VALUES (${role}, ${email}, ${passwordHash})
      ON CONFLICT (email) DO NOTHING RETURNING id, role`;
    if (!created) throw new AppError(409, 'EMAIL_TAKEN', 'This email is already registered');
    if (role === 'restaurant') {
      await tx`INSERT INTO restaurants (user_id, lat, lng)
        VALUES (${created.id}, ${location.lat}, ${location.lng})`;
    } else if (role === 'rider') {
      await tx`INSERT INTO riders (user_id, capacity) VALUES (${created.id}, ${capacity})`;
    }
    return created;
  });
  return toSession(user);
}

export async function login({ email, password }) {
  const [user] = await sql`SELECT id, role, password_hash FROM users WHERE email = ${email}`;
  const matches = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !matches) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  return toSession(user);
}

// Runs at startup. Changing ADMIN_PASSWORD and restarting rotates the password.
export async function ensureAdmin() {
  const passwordHash = await hashPassword(config.ADMIN_PASSWORD);
  const [admin] = await sql`
    INSERT INTO users (role, email, password_hash)
    VALUES ('admin', ${config.ADMIN_EMAIL}, ${passwordHash})
    ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash
    WHERE users.role = 'admin' RETURNING id`;
  if (!admin) throw new Error('ADMIN_EMAIL already belongs to a non-admin user');
}
