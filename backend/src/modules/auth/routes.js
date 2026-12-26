import { loginBody, registerBody, session } from './schema.js';
import { login, register } from './service.js';

export async function authRoutes(app) {
  app.post(
    '/api/auth/register',
    { config: { public: true }, schema: { body: registerBody, response: { 201: session } } },
    async (request, reply) => reply.code(201).send(await register(request.body)),
  );

  app.post(
    '/api/auth/login',
    { config: { public: true }, schema: { body: loginBody, response: { 200: session } } },
    (request) => login(request.body),
  );
}
