import { z } from 'zod';

// Redis GEO cannot store latitudes beyond this.
export const MAX_LATITUDE = 85.05;

export const locationSchema = z.strictObject({
  lat: z.number().min(-MAX_LATITUDE).max(MAX_LATITUDE),
  lng: z.number().min(-180).max(180),
});
