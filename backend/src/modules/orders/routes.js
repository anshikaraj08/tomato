import {
  createBody,
  createHeaders,
  listQuery,
  listResponse,
  orderParams,
  orderResponse,
  statusBody,
} from './schema.js';
import { changeStatus, createOrder, getOrder, listOrders } from './service.js';

const ANYONE = { roles: ['customer', 'restaurant', 'rider', 'admin'] };

export async function orderRoutes(app) {
  app.post(
    '/api/orders',
    {
      config: { roles: ['customer'] },
      schema: { headers: createHeaders, body: createBody, response: { 201: orderResponse } },
    },
    async (request, reply) => {
      const key = request.headers['idempotency-key'];
      return reply.code(201).send(await createOrder(request.user.id, key, request.body));
    },
  );

  app.get(
    '/api/orders',
    { config: ANYONE, schema: { querystring: listQuery, response: { 200: listResponse } } },
    (request) => listOrders(request.user, request.query),
  );

  app.get(
    '/api/orders/:id',
    { config: ANYONE, schema: { params: orderParams, response: { 200: orderResponse } } },
    (request) => getOrder(request.params.id, request.user),
  );

  app.post(
    '/api/orders/:id/status',
    {
      config: ANYONE,
      schema: { params: orderParams, body: statusBody, response: { 200: orderResponse } },
    },
    (request) => changeStatus(request.params.id, request.body.status, request.user),
  );
}
