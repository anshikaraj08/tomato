import { z } from 'zod';
import { locationSchema } from '../../lib/geo.js';

const { lat, lng } = locationSchema.shape;

// Query values arrive as text; an empty one must not become 0.
const coordinate = (schema) => z.string().trim().min(1).transform(Number).pipe(schema);

export const nearbyQuery = z.strictObject({ lat: coordinate(lat), lng: coordinate(lng) });
export const restaurantParams = z.strictObject({ id: z.guid() });

export const restaurant = z.object({ id: z.string(), location: z.object({ lat, lng }) });
export const nearbyResponse = z.object({
  restaurants: z.array(restaurant.extend({ distance_km: z.number() })),
});
