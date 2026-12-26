import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { z } from 'zod';

export const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })),
  }),
});

export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.statusCode = status;
    this.code = code;
  }
}

const body = (code, message, details = []) => ({ error: { code, message, details } });

export function errorHandler(err, request, reply) {
  if (err instanceof AppError) {
    return reply.code(err.statusCode).send(body(err.code, err.message));
  }
  if (hasZodFastifySchemaValidationErrors(err)) {
    const details = err.validation.map((v) => ({
      path: [err.validationContext, ...v.instancePath.split('/').filter(Boolean)].join('.'),
      message: v.message,
    }));
    return reply.code(400).send(body('VALIDATION_ERROR', 'Request is invalid', details));
  }
  // Fastify's own client errors, such as malformed JSON or an oversized body.
  if (err.statusCode >= 400 && err.statusCode < 500) {
    return reply.code(err.statusCode).send(body('INVALID_REQUEST', err.message));
  }
  request.log.error({ err }, 'unhandled error');
  return reply.code(500).send(body('INTERNAL_ERROR', 'Something went wrong'));
}

export const notFoundHandler = (_request, reply) =>
  reply.code(404).send(body('NOT_FOUND', 'Route not found'));
