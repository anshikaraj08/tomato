import { sql } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import { distanceKm } from '../../lib/geo.js';

const RADIUS_KM = 10;
const MAX_RESULTS = 20;

export async function findRestaurants(near) {
  // Flat-earth ordering is accurate enough at city distances.
  const rows = await sql`
    SELECT user_id AS id, lat, lng FROM restaurants
    ORDER BY power(lat - ${near.lat}, 2) + power((lng - ${near.lng}) * cosd(${near.lat}), 2), user_id
    LIMIT ${MAX_RESULTS}`;
  return rows
    .map(({ id, lat, lng }) => ({
      id,
      location: { lat, lng },
      distance_km: distanceKm(near, { lat, lng }),
    }))
    .filter((found) => found.distance_km <= RADIUS_KM);
}

export async function getRestaurant(id) {
  const [row] = await sql`SELECT lat, lng FROM restaurants WHERE user_id = ${id}`;
  if (!row) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found');
  return { id, location: { lat: row.lat, lng: row.lng } };
}
