import { z } from 'zod';

const Account = z.strictObject({
  /**
   * A restricted key. A full key can send money out, so it is refused. Allow only: write Checkout
   * Sessions; read Balance, Payouts, Charges, Refunds, Disputes and Events.
   */
  key: z.string().regex(/^rk_(test|live)_[A-Za-z0-9_]{8,}$/, 'Use a restricted key.'),
  webhook: z.string().regex(/^whsec_[A-Za-z0-9+/=_]{8,}$/, 'Use the signing secret.'),
});
export type AccountSettings = z.output<typeof Account>;
const Accounts = z.record(z.string().regex(/^acct_[A-Za-z0-9]{8,64}$/), Account);

/**
 * The settings that the web service and the worker share. A message about them names the setting
 * and never shows what is in it.
 */
export const PAYMENT_SETTINGS = {
  /** One JSON object: {"acct_…":{"key":"rk_live_…","webhook":"whsec_…"}}, one entry per account. */
  PAYMENTS: z
    .string()
    .default('{}')
    .transform((text, ctx): Record<string, AccountSettings> => {
      let found: unknown;
      try {
        found = JSON.parse(text);
      } catch {
        ctx.addIssue({ code: 'custom', message: 'This is not JSON.' });
        return z.NEVER;
      }
      const result = Accounts.safeParse(found);
      if (result.success) return result.data;
      for (const issue of result.error.issues)
        ctx.addIssue({
          code: 'custom',
          path: issue.path.slice(1),
          message:
            issue.code === 'invalid_format' ? issue.message : 'Use one key and one webhook secret.',
        });
      return z.NEVER;
    }),
  /** In test mode the giving page says that no money moves. */
  PAYMENTS_MODE: z.enum(['live', 'test']).default('live'),
  /** Our stand-in for the payment company. For tests and development only. */
  PAYMENTS_STAND_IN: z.url({ protocol: /^http$/ }).optional(),
};
export type PaymentSettings = z.output<z.ZodObject<typeof PAYMENT_SETTINGS>>;

/** What is wrong with the settings as a whole. */
export function paymentProblems(
  env: PaymentSettings & { NODE_ENV: string },
): { path: [string]; message: string }[] {
  const problems: { path: [string]; message: string }[] = [];
  // A gift of play money must never look like a real one, nor the other way round.
  if (Object.values(env.PAYMENTS).some((a) => !a.key.startsWith(`rk_${env.PAYMENTS_MODE}_`)))
    problems.push({ path: ['PAYMENTS'], message: `Every key must be a ${env.PAYMENTS_MODE} key.` });
  if (env.PAYMENTS_STAND_IN && (env.NODE_ENV === 'production' || env.PAYMENTS_MODE === 'live'))
    problems.push({
      path: ['PAYMENTS_STAND_IN'],
      message: 'The stand-in is for tests only.',
    });
  return problems;
}
