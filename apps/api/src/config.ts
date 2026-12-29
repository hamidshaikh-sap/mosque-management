import { isVerifiedConnection } from '@mosque/db';
import { PAYMENT_SETTINGS, paymentProblems } from '@mosque/payments';
import { z } from 'zod';

const Origin = z
  .url()
  .refine((v) => new URL(v).origin === v, 'Use an origin only, such as https://example.org');
const List = z
  .string()
  .default('')
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_HOST: z.string().default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    TRUST_PROXY: List,
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
    DATABASE_API_URL: z.string().min(1),
    DATABASE_PUBLIC_URL: z.string().min(1),
    PUBLIC_ORIGIN: Origin,
    STAFF_ORIGIN: Origin,
    OIDC_ISSUER: z.url(),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_CLIENT_SECRET: z.string().optional(),
    OIDC_MFA_AMR: List,
    OIDC_MFA_ACR: List,
    /** Browsers need it to accept messages. It is not a secret. Without it, email still works. */
    PUSH_PUBLIC_KEY: z
      .string()
      .regex(/^[\w-]{87}$/, 'Use the public key that web-push generated.')
      .optional(),
    /** The assistant on public pages. Off until somebody who will look after it switches it on. */
    ASSISTANT: z.enum(['off', 'on']).default('off'),
    /** Who puts its facts into words. `none`: the page does. `echo`: a stand-in for tests. */
    ASSISTANT_WORDING: z.enum(['none', 'echo']).default('none'),
    /** Without an account here, no mosque can take a gift. */
    ...PAYMENT_SETTINGS,
  })
  .superRefine((env, ctx) => {
    // Cookies ignore the port, so a second port on one name is not a separate host.
    if (new URL(env.PUBLIC_ORIGIN).hostname === new URL(env.STAFF_ORIGIN).hostname)
      ctx.addIssue({
        code: 'custom',
        path: ['STAFF_ORIGIN'],
        message: 'Staff need a separate host.',
      });
    for (const issue of paymentProblems(env)) ctx.addIssue({ code: 'custom', ...issue });
    if (env.NODE_ENV !== 'production') return;
    for (const name of ['PUBLIC_ORIGIN', 'STAFF_ORIGIN', 'OIDC_ISSUER'] as const) {
      if (!env[name].startsWith('https://'))
        ctx.addIssue({ code: 'custom', path: [name], message: 'Production needs HTTPS.' });
    }
    for (const name of ['DATABASE_API_URL', 'DATABASE_PUBLIC_URL'] as const) {
      if (!isVerifiedConnection(env[name]))
        ctx.addIssue({
          code: 'custom',
          path: [name],
          message: 'Production needs ?sslmode=verify-full.',
        });
    }
    if (!env.OIDC_CLIENT_SECRET)
      ctx.addIssue({
        code: 'custom',
        path: ['OIDC_CLIENT_SECRET'],
        message: 'Required in production.',
      });
    if (env.OIDC_MFA_AMR.length + env.OIDC_MFA_ACR.length === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['OIDC_MFA_ACR'],
        message: 'State how the provider reports a second factor.',
      });
  });

export type Config = z.output<typeof Env>;
export const CONFIG = Symbol('CONFIG');

/** Read settings once at start-up. Messages name the setting and never its value. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const result = Env.safeParse(env);
  if (result.success) return result.data;
  const lines = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Configuration is not usable.\n${lines.join('\n')}`);
}
