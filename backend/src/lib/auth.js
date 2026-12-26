import { jwtVerify, SignJWT } from 'jose';
import { config } from '../config.js';
import { AppError, errorSchema } from './errors.js';
import { limitRate } from './rate-limit.js';

const ALGORITHM = 'HS256';
const TOKEN_LIFETIME = '24h';
const secret = new TextEncoder().encode(config.JWT_SECRET);

export const issueToken = ({ id, role }) =>
  new SignJWT({ role })
    .setProtectedHeader({ alg: ALGORITHM })
    .setSubject(id)
    .setIssuedAt()
    .setExpirationTime(TOKEN_LIFETIME)
    .sign(secret);

async function authenticate(request) {
  const [scheme, token] = (request.headers.authorization ?? '').split(' ');
  if (scheme.toLowerCase() !== 'bearer' || !token) {
    throw new AppError(401, 'UNAUTHENTICATED', 'A bearer token is required');
  }
  try {
    const { payload } = await jwtVerify(token, secret, {
      algorithms: [ALGORITHM],
      requiredClaims: ['sub', 'exp', 'role'],
    });
    request.user = { id: payload.sub, role: payload.role };
  } catch {
    throw new AppError(401, 'UNAUTHENTICATED', 'The token is invalid or expired');
  }
}

async function authorize(request, reply) {
  const { public: isPublic, roles, self } = request.routeOptions.config;
  if (isPublic) return;
  await authenticate(request);
  await limitRate(`user:${request.user.id}`, config.RATE_LIMIT_PER_MINUTE, request, reply);
  if (!roles.includes(request.user.role) || (self && request.params.id !== request.user.id)) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this resource');
  }
}

// Every route in the scope must declare `config: { public: true }` or
// `config: { roles, self? }`, where `self` limits `:id` to the caller's own id.
export function guardRoutes(scope) {
  scope.decorateRequest('user', null);
  scope.addHook('onRoute', (route) => {
    if (!route.config?.public && !route.config?.roles?.length) {
      throw new Error(`${route.method} ${route.url} declares no access rule`);
    }
    route.schema ??= {};
    route.schema.response = { ...route.schema.response, '4xx': errorSchema };
    if (!route.config.public) route.schema.security = [{ bearerAuth: [] }];
  });
  scope.addHook('onRequest', authorize);
}
