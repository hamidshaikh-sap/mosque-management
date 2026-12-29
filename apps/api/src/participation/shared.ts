import { LANGUAGES } from '@mosque/contracts';
import type { SiteTx } from '@mosque/db';
import { occurrence } from '@mosque/db/schema/pub';
import { and, eq } from 'drizzle-orm';
import { notFound } from '../http/problem.js';

export type Language = (typeof LANGUAGES)[number];
export type DateRow = typeof occurrence.$inferSelect;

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
