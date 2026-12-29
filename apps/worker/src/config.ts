import { isVerifiedConnection } from '@mosque/db';
import { PAYMENT_SETTINGS, paymentProblems } from '@mosque/payments';
import { z } from 'zod';

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
    WORKER_HOST: z.string().default('127.0.0.1'),
    WORKER_PORT: z.coerce.number().int().min(0).max(65535).default(4001),
    DATABASE_WORKER_URL: z.string().min(1),
    STAFF_ORIGIN: z.url(),
    PUBLIC_ORIGIN: z.url(),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z.string().min(3),
    /** All three together, or none: then only email is sent. Make a pair with `web-push generate-vapid-keys`. */
    PUSH_PUBLIC_KEY: z.string().length(87).optional(),
    PUSH_PRIVATE_KEY: z.string().length(43).optional(),
    PUSH_CONTACT: z
      .string()
      .regex(/^(mailto:.+@.+|https:\/\/.+)$/)
      .optional(),
    /** The same as in the web service, so that both speak to the same accounts. */
    ...PAYMENT_SETTINGS,
  })
  .superRefine((env, ctx) => {
    const push = [env.PUSH_PUBLIC_KEY, env.PUSH_PRIVATE_KEY, env.PUSH_CONTACT].filter(Boolean);
    if (push.length > 0 && push.length < 3)
      ctx.addIssue({
        code: 'custom',
        path: ['PUSH_PUBLIC_KEY'],
        message: 'Set the public key, the private key and the contact together.',
      });
    for (const issue of paymentProblems(env)) ctx.addIssue({ code: 'custom', ...issue });
    if (env.NODE_ENV !== 'production') return;
    for (const name of ['STAFF_ORIGIN', 'PUBLIC_ORIGIN'] as const)
      if (!env[name].startsWith('https://'))
        ctx.addIssue({ code: 'custom', path: [name], message: 'Production needs HTTPS.' });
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
