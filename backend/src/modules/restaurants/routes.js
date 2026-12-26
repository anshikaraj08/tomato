import { nearbyQuery, nearbyResponse, restaurant, restaurantParams } from './schema.js';
import { findRestaurants, getRestaurant } from './service.js';

const ANYONE = { roles: ['customer', 'restaurant', 'rider', 'admin'] };

export async function restaurantRoutes(app) {
  app.get(
    '/api/restaurants',
    { config: ANYONE, schema: { querystring: nearbyQuery, response: { 200: nearbyResponse } } },
    async (request) => ({ restaurants: await findRestaurants(request.query) }),
  );

  app.get(
    '/api/restaurants/:id',
    { config: ANYONE, schema: { params: restaurantParams, response: { 200: restaurant } } },
    (request) => getRestaurant(request.params.id),
  );
}
