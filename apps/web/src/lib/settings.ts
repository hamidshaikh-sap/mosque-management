import { z } from 'zod';

const Settings = z.object({
  PUBLIC_ORIGIN: z.url(),
  STAFF_ORIGIN: z.url(),
  API_INTERNAL_URL: z.url(),
  SHOW_DRAFT_TRANSLATIONS: z.enum(['true', 'false']).default('false'),
});
let read: z.output<typeof Settings> | null = null;

/** Read on first use, so a build needs no settings. */
export function settings() {
  read ??= Settings.parse(process.env);
  return read;
}
