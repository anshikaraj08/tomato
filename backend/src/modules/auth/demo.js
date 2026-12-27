import { z } from 'zod';
import { config } from '../../config.js';
import { sql } from '../../lib/db.js';
import { hashPassword } from './service.js';

// Shared by everyone who tries the demo. There is deliberately no admin.
const ACCOUNTS = [
  {
    id: 'de300001-0000-4000-8000-000000000000',
    role: 'customer',
    email: 'demo-customer@example.com',
  },
  {
    id: 'de300002-0000-4000-8000-000000000000',
    role: 'restaurant',
    email: 'demo-restaurant@example.com',
  },
  { id: 'de300003-0000-4000-8000-000000000000', role: 'rider', email: 'demo-rider@example.com' },
];
const [, RESTAURANT, RIDER] = ACCOUNTS;
// Where the website's maps open.
const LOCATION = { lat: 12.9716, lng: 77.5946 };
const CAPACITY = 2;

// Runs at startup. Changing DEMO_PASSWORD and restarting changes the password.
export async function ensureDemoAccounts() {
  const hash = await hashPassword(config.DEMO_PASSWORD);
  const users = ACCOUNTS.map((account) => ({ ...account, password_hash: hash }));
  await sql.begin(async (tx) => {
    await tx`INSERT INTO users ${tx(users)} ON CONFLICT (id)
      DO UPDATE SET email = excluded.email, password_hash = excluded.password_hash`;
    await tx`INSERT INTO restaurants (user_id, lat, lng)
      VALUES (${RESTAURANT.id}, ${LOCATION.lat}, ${LOCATION.lng}) ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO riders (user_id, capacity) VALUES (${RIDER.id}, ${CAPACITY})
      ON CONFLICT DO NOTHING`;
  });
}

const demoResponse = z.object({
  password: z.string(),
  accounts: z.array(z.object({ role: z.string(), email: z.string() })),
});

// Registered only when DEMO_ENABLED is on.
export async function demoAuthRoutes(app) {
  app.get(
    '/api/auth/demo',
    {
      config: { public: true },
      schema: {
        description: 'Demo only: the shared demo logins, public on purpose.',
        response: { 200: demoResponse },
      },
    },
    async () => ({ password: config.DEMO_PASSWORD, accounts: ACCOUNTS }),
  );
}
