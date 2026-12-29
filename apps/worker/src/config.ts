import { isVerifiedConnection } from '@mosque/db';
import { z } from 'zod';

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
    WORKER_HOST: z.string().default('127.0.0.1'),
    WORKER_PORT: z.coerce.number().int().min(0).max(65535).default(4001),
    DATABASE_WORKER_URL: z.string().min(1),
    STAFF_ORIGIN: z.url(),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(3),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    if (!env.STAFF_ORIGIN.startsWith('https://'))
      ctx.addIssue({
        code: 'custom',
        path: ['STAFF_ORIGIN'],
        message: 'Production needs HTTPS.',
      });
    if (!isVerifiedConnection(env.DATABASE_WORKER_URL))
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_WORKER_URL'],
        message: 'Production needs ?sslmode=verify-full.',
      });
  });
export type Config = z.output<typeof Env>;

/** Read settings once at start-up. Messages name the setting and never its value. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const result = Env.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Configuration is not usable.\n${lines.join('\n')}`);
}
