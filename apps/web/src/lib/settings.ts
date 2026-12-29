import { z } from 'zod';

const Settings = z.object({
  PUBLIC_ORIGIN: z.url(),
  STAFF_ORIGIN: z.url(),
  API_INTERNAL_URL: z.url(),
  SHOW_DRAFT_TRANSLATIONS: z.enum(['true', 'false']).default('false'),
  /** A public try-out with invented mosques. Every page says so, and search engines stay away. */
  DEMONSTRATION: z.enum(['true', 'false']).default('false'),
  // Next renames 127.0.0.1 to localhost, takes its own staff pages for another website and loses them.
  HOSTNAME: z
    .string()
    .refine((h) => h !== '127.0.0.1', 'Use localhost or 0.0.0.0 here, not 127.0.0.1.')
    .optional(),
});
let read: z.output<typeof Settings> | null = null;

/** Read on first use, so a build needs no settings. */
export function settings() {
  read ??= Settings.parse(process.env);
  return read;
}
