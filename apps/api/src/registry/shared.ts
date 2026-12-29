import { Database, type Credential, type Module, type SiteTx, type Tx } from '@mosque/db';
import { site } from '@mosque/db/schema/pub';
import { resolveLocalTime, type TimeInput } from '@mosque/domain';
import { eq, inArray } from 'drizzle-orm';
import { ApiProblem, notFound } from '../http/problem.js';

export interface Paging {
  cursor?: string | undefined;
  limit: number;
}

const isUnique = (error: unknown): boolean => {
  for (let e = error; e instanceof Error; e = e.cause)
    if ((e as { code?: unknown }).code === '23505') return true;
  return false;
};

/** Turn a unique-constraint failure into an answer a person can act on. */
export async function uniqueAs<T>(code: string, detail: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isUnique(error)) throw new ApiProblem(409, code, detail);
    throw error;
  }
}

/** Opaque page cursors. A changed cursor is refused, not guessed at. */
export const encodeCursor = (value: string) => Buffer.from(value).toString('base64url');
export function decodeCursor(value: string | undefined, shape: RegExp): string | null {
  if (!value) return null;
  const text = Buffer.from(value, 'base64url').toString('utf8');
  if (!shape.test(text))
    throw new ApiProblem(
      400,
      'bad_cursor',
      'This page link is not valid. Start from the first page.',
    );
  return text;
}
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** One more row than asked for tells us whether another page exists. */
export function pageOf<T extends { id: string }>(
  rows: T[],
  limit: number,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor(last.id) : null };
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

/** A member acting at one listed mosque with this service switched on. */
export async function asMember<T>(
  database: Database,
  credential: Credential,
  slug: string,
  module: Module,
  fn: (tx: SiteTx) => Promise<T>,
): Promise<T> {
  const { mosqueId } = await database.publicRead((db) => siteBySlug(db, slug));
  return database.withSelf(credential, mosqueId, module, fn);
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

/**
 * A date and time that a person chose on the mosque's own clock, and that is still to come. With
 * `orNow`, one that has passed becomes this moment instead of a refusal.
 */
export function chosenTime(
  tx: SiteTx,
  date: string,
  time: TimeInput,
  /** `at` names the part of the request it came from, such as `until.` */
  { orNow = false, at = '' }: { orNow?: boolean; at?: string } = {},
): Date {
  const found = resolveLocalTime(date, time);
  if (!found.ok)
    throw new ApiProblem(422, 'invalid_time', 'This time cannot be used on that day.', [
      {
        path: `${at}${found.problem.code === 'offset_required' ? 'time.offset' : 'time'}`,
        code: found.problem.code,
        message:
          found.problem.code === 'offset_required'
            ? 'The clocks go back that night and this time happens twice. Say which one.'
            : 'This time does not exist on that day.',
      },
    ]);
  const moment = new Date(found.value.instant);
  if (moment <= tx.now && orNow) return tx.now;
  if (moment <= tx.now)
    throw new ApiProblem(422, 'invalid_time', 'This time has passed.', [
      { path: `${at}date`, message: 'Choose a time that is still to come.' },
    ]);
  return moment;
}
