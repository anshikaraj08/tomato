import { limitRate } from '../../lib/rate-limit.js';
import { loginBody, registerBody, session } from './schema.js';
import { login, register } from './service.js';

const LOGINS_PER_MINUTE = 10;

export async function authRoutes(app) {
  app.post(
    '/api/auth/register',
    { config: { public: true }, schema: { body: registerBody, response: { 201: session } } },
    async (request, reply) => reply.code(201).send(await register(request.body)),
  );

  app.post(
    '/api/auth/login',
    { config: { public: true }, schema: { body: loginBody, response: { 200: session } } },
    async (request, reply) => {
      // Per account, which slows password guessing without blocking a shared address.
      await limitRate(`login:${request.body.email}`, LOGINS_PER_MINUTE, request, reply);
      return login(request.body);
    },
  );
}
