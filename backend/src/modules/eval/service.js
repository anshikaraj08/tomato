import { randomUUID } from 'node:crypto';
import { issueToken } from '../../lib/auth.js';
import { sql } from '../../lib/db.js';
import { MAX_LATITUDE } from '../../lib/geo.js';
import { recordLocations } from '../riders/service.js';

const SPREAD_DEGREES = 0.02; // about 2 km

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));
const scatter = (value, limit) => clamp(value + (Math.random() * 2 - 1) * SPREAD_DEGREES, limit);

const createUsers = (role, count) =>
  Array.from({ length: count }, () => ({ id: randomUUID(), role }));

const withTokens = (users) =>
  Promise.all(users.map(async (user) => ({ id: user.id, token: await issueToken(user) })));

export async function createActors({ near, rider_capacity: capacity, ...counts }) {
  const place = ({ id }) => ({
    id,
    lat: scatter(near.lat, MAX_LATITUDE),
    lng: scatter(near.lng, 180),
  });
  const riders = createUsers('rider', counts.riders);
  const restaurants = createUsers('restaurant', counts.restaurants);
  const customers = createUsers('customer', counts.customers);
  const users = [...riders, ...restaurants, ...customers];

  await sql.begin(async (tx) => {
    if (users.length) await tx`INSERT INTO users ${tx(users)}`;
    if (riders.length) {
      await tx`INSERT INTO riders ${tx(riders.map(({ id }) => ({ user_id: id, capacity })))}`;
    }
    if (restaurants.length) {
      const rows = restaurants.map(place).map(({ id, lat, lng }) => ({ user_id: id, lat, lng }));
      await tx`INSERT INTO restaurants ${tx(rows)}`;
    }
  });
  await recordLocations(riders.map(place));

  const [riderActors, restaurantActors, customerActors] = await Promise.all(
    [riders, restaurants, customers].map(withTokens),
  );
  return {
    riders: riderActors.map((rider) => ({ ...rider, capacity })),
    restaurants: restaurantActors,
    customers: customerActors,
  };
}
