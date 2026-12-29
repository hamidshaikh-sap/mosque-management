import { LANGUAGES } from '@mosque/contracts';
import { Database, type Credential, type SiteTx, type Tx } from '@mosque/db';
import { occurrence, site } from '@mosque/db/schema/pub';
import { and, eq, inArray } from 'drizzle-orm';
import { notFound } from '../http/problem.js';

export type Language = (typeof LANGUAGES)[number];
export type DateRow = typeof occurrence.$inferSelect;
export interface Paging {
  cursor?: string | undefined;
  limit: number;
}

/** A date as visitors see it, in the asked language where it exists and in English where not. */
export function eventDate(row: DateRow, language: Language) {
  const words = row.words[language];
  const english = row.words.en;
  if (!english) throw new Error('An approved event has no English text');
  return {
    id: row.occurrenceId,
    eventId: row.eventId,
    kind: row.kind,
    audience: row.audience,
    language: words ? language : ('en' as const),
    ...(words ?? english),
    venue: row.venue,
    access: row.access,
    date: row.localDate,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    cancelled: row.cancelled,
    booking:
      row.capacity === null
        ? null
        : {
            capacity: row.capacity,
            // A place that came free belongs to the waiting list first.
            left: row.waiting > 0 ? 0 : row.capacity - row.taken,
            waiting: row.waiting,
            maxSeats: row.maxSeats,
            offerMinutes: row.offerMinutes,
          },
  };
}

export async function findDate(tx: SiteTx, dateId: string): Promise<DateRow> {
  const [row] = await tx.db
    .select()
    .from(occurrence)
    .where(and(eq(occurrence.occurrenceId, dateId), eq(occurrence.mosqueId, tx.mosqueId)));
  if (!row) throw notFound('This date');
  return row;
}

/** Lists by date need the date and the number, because two events can start together. */
export const DATE_CURSOR = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z [0-9a-f-]{36}$/;
export const datePage = <T extends { startsAt: Date }>(
  rows: T[],
  limit: number,
  idOf: (row: T) => string,
) => {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    nextCursor:
      rows.length > limit && last
        ? Buffer.from(`${last.startsAt.toISOString()} ${idOf(last)}`).toString('base64url')
        : null,
  };
};

export async function siteBySlug(db: Tx, slug: string) {
  const [row] = await db.select().from(site).where(eq(site.slug, slug));
  if (!row) throw notFound('This mosque');
  return row;
}

/** A member acting at one listed mosque with the community service switched on. */
export async function asMember<T>(
  database: Database,
  credential: Credential,
  slug: string,
  fn: (tx: SiteTx) => Promise<T>,
): Promise<T> {
  const { mosqueId } = await database.publicRead((db) => siteBySlug(db, slug));
  return database.withSelf(credential, mosqueId, 'community', fn);
}

/** Names of listed mosques. One that is not listed now has no name here. */
export async function siteNames(database: Database, mosqueIds: string[]) {
  const ids = [...new Set(mosqueIds)];
  if (ids.length === 0) return new Map<string, { slug: string; name: string }>();
  const rows = await database.publicRead((db) =>
    db
      .select({ id: site.mosqueId, slug: site.slug, name: site.name })
      .from(site)
      .where(inArray(site.mosqueId, ids)),
  );
  return new Map(rows.map((r) => [r.id, { slug: r.slug, name: r.name }]));
}

/** The database's own name for the rule that refused, if a rule did. */
export function ruleOf(error: unknown): string | null {
  for (let e = error; e instanceof Error; e = e.cause) {
    const name = (e as { constraint?: unknown }).constraint;
    if (typeof name === 'string') return name;
  }
  return null;
}
