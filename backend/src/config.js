import { z } from 'zod';

const schema = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace'])
      .default('info'),
    JWT_SECRET: z.string().min(32),
    ADMIN_EMAIL: z.email().toLowerCase(),
    ADMIN_PASSWORD: z.string().min(12).max(128),
    PAYMENT_WEBHOOK_SECRET: z.string().min(16),
    GROQ_API_KEY: z.string().min(1),
    GROQ_MODEL: z.string().min(1),
    GROQ_URL: z.url({ protocol: /^https$/ }),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(1200),
    // Exact origins, comma separated. Empty means no browser access from other sites.
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((list) => list.split(',').flatMap((origin) => origin.trim() || []))
      .pipe(z.array(z.string().regex(/^https?:\/\/[^/*\s]+$/, 'must be origins without a path'))),
    DEMO_ENABLED: z.stringbool().default(false),
    // Shown on the sign-in page, so public by design.
    DEMO_PASSWORD: z.string().min(8).max(128).optional(),
    EVAL_HOOKS_ENABLED: z.stringbool().default(false),
  })
  .refine((env) => !env.DEMO_ENABLED || env.DEMO_PASSWORD, {
    path: ['DEMO_PASSWORD'],
    message: 'required when DEMO_ENABLED is on',
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // Names and reasons only: a value here could be a secret.
  const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid environment: ${problems.join('; ')}`);
}

export const config = Object.freeze(parsed.data);
