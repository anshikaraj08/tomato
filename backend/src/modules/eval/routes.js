import { actorsBody, actorsResponse } from './schema.js';
import { createActors } from './service.js';

export async function evalRoutes(app) {
  app.post(
    '/api/eval/actors',
    { config: { public: true }, schema: { body: actorsBody, response: { 201: actorsResponse } } },
    async (request, reply) => reply.code(201).send(await createActors(request.body)),
  );
}
