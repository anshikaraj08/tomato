import { askBody, askResponse, delaysQuery, delaysResponse } from './schema.js';
import { answerQuestion, listDelays } from './service.js';

export async function supportRoutes(app) {
  app.post(
    '/api/support/ask',
    {
      config: { roles: ['customer', 'admin'] },
      schema: { body: askBody, response: { 200: askResponse } },
    },
    (request) => answerQuestion(request.body, request.user, request.log),
  );

  app.get(
    '/api/ops/delays',
    {
      config: { roles: ['admin'] },
      schema: { querystring: delaysQuery, response: { 200: delaysResponse } },
    },
    (request) => listDelays(request.query),
  );
}
