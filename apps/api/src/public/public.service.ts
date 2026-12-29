import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { LANGUAGES } from '@mosque/contracts';
import { Database, type Module, type Tx } from '@mosque/db';
import { day, notice, site, siteLogo } from '@mosque/db/schema/pub';
import { addDays, localDateAt, nextCongregation, outwardCode } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, encodeCursor } from '../registry/shared.js';

type SiteRow = typeof site.$inferSelect;
type Language = (typeof LANGUAGES)[number];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NOTICES = 50;

export interface Search {
  q?: string | undefined;
  womensSpace?: 'yes' | undefined;
  stepFreeAccess?: 'yes' | undefined;
  cursor?: string | undefined;
  limit: number;
}

/** Everything a visitor can read. It runs as a database role that sees published copies only. */
@Injectable()
export class PublicService {
  constructor(private readonly database: Database) {}

  find(search: Search) {
    return this.database.publicRead(async (db) => {
      const now = this.database.now();
      const after = decodeCursor(search.cursor, SLUG);
      const found = await db
        .select()
        .from(site)
        .where(
          and(
            search.q ? matches(search.q) : undefined,
            search.womensSpace ? confirmed('womensSpace') : undefined,
            search.stepFreeAccess ? confirmed('stepFreeAccess') : undefined,
            after ? gt(site.slug, after) : undefined,
          ),
        )
        .orderBy(asc(site.slug))
        .limit(search.limit + 1);
      const rows = found.slice(0, search.limit);
      const last = rows.at(-1);
      const days = await daysFor(db, rows, now);
      return {
        items: rows.map((row) => ({
          slug: row.slug,
          name: row.name,
          locality: row.locality,
          outward: row.outward,
          zone: row.zone,
          facilities: row.facilities,
          localDate: localDateAt(now.getTime(), row.zone),
          congregation: nextCongregation(
            days.flatMap((d) => (d.mosqueId === row.mosqueId && d.day ? [d.day] : [])),
            now.getTime(),
            row.zone,
          ),
        })),
        nextCursor: found.length > search.limit && last ? encodeCursor(last.slug) : null,
      };
    });
  }

  site(slug: string) {
    return this.database.publicRead(async (db) => {
      const row = await bySlug(db, slug);
      const [logo] = await db
        .select({ version: siteLogo.version })
        .from(siteLogo)
        .where(eq(siteLogo.mosqueId, row.mosqueId));
      return {
        slug: row.slug,
        name: row.name,
        operatorName: row.operatorName,
        locality: row.locality,
        outward: row.outward,
        address: row.address,
        phone: row.phone,
        zone: row.zone,
        languages: LANGUAGES.filter((l) => row.languages.includes(l)),
        facilities: row.facilities,
        visit: row.visit,
        services: row.services as Module[],
        logo: logo ? `/v1/public/mosques/${row.slug}/logo?v=${logo.version}` : null,
      };
    });
  }

  /** The image, while the mosque is visible. The version names it, so a new logo is fetched anew. */
  logo(slug: string) {
    return this.database.publicRead(async (db) => {
      const place = await bySlug(db, slug);
      const [row] = await db
        .select({ mediaType: siteLogo.mediaType, image: siteLogo.image, version: siteLogo.version })
        .from(siteLogo)
        .where(eq(siteLogo.mosqueId, place.mosqueId));
      if (!row) throw notFound('The logo');
      return row;
    });
  }

  day(slug: string, date: string) {
    return this.database.publicRead(async (db) => {
      const place = await bySlug(db, slug);
      const [found] = await db
        .select()
        .from(day)
        .where(and(eq(day.mosqueId, place.mosqueId), eq(day.localDate, date)));
      if (!found)
        throw new ApiProblem(404, 'no_approved_day', 'No approved times exist for this day.');
      if (!found.day)
        throw new ApiProblem(410, 'day_withdrawn', 'The mosque withdrew the times for this day.');
      if (found.sourceExpiresAt && found.sourceExpiresAt <= this.database.now())
        throw new ApiProblem(
          410,
          'source_expired',
          'The approved source for these times has expired.',
        );
      return {
        slug: place.slug,
        siteName: place.name,
        locality: place.locality,
        phone: place.phone,
        date,
        zone: place.zone,
        revision: found.revision,
        publishedAt: found.publishedAt.toISOString(),
        sourceExpiresAt: found.sourceExpiresAt?.toISOString() ?? null,
        day: found.day,
      };
    });
  }

  /** Current notices, in the asked language where a reviewed text exists and in English where not. */
  notices(slug: string, language: Language) {
    return this.database.publicRead(async (db) => {
      const place = await bySlug(db, slug);
      const now = this.database.now();
      const rows = await db
        .select()
        .from(notice)
        .where(
          and(
            eq(notice.mosqueId, place.mosqueId),
            inArray(notice.language, [...new Set<string>([language, 'en'])]),
            lte(notice.validFrom, now),
            gt(notice.validUntil, now),
          ),
        )
        .orderBy(desc(notice.urgent), desc(notice.validFrom), desc(notice.noticeId))
        .limit(NOTICES * 2);
      const translated = new Set(rows.flatMap((r) => (r.language === language ? r.noticeId : [])));
      return {
        items: rows
          .filter((r) => r.language === language || !translated.has(r.noticeId))
          .slice(0, NOTICES)
          .map((r) => ({
            id: r.noticeId,
            language: r.language as Language,
            title: r.title,
            body: r.body,
            urgent: r.urgent,
            validFrom: r.validFrom.toISOString(),
            validUntil: r.validUntil.toISOString(),
          })),
      };
    });
  }
}

/** A postcode is reduced to its district before it is used. Anything else searches names and towns. */
function matches(q: string): SQL | undefined {
  const district = outwardCode(q);
  const text = sql`app.search_text(${q})`;
  const named = sql`(${text} <> '' and strpos(app.search_text(${site.name} || ' ' || ${site.locality}), ${text}) > 0)`;
  return district ? or(eq(site.outward, district), named) : named;
}

/** Only a confirmed "yes" matches. Unknown is never treated as available. */
const confirmed = (facility: 'womensSpace' | 'stepFreeAccess') =>
  sql`${site.facilities}->>${facility}::text = 'yes'`;

async function bySlug(db: Tx, slug: string): Promise<SiteRow> {
  const [row] = await db.select().from(site).where(eq(site.slug, slug));
  if (!row) throw notFound('This mosque');
  return row;
}

/** Today and tomorrow at each mosque's own clock, leaving out days whose source has expired. */
async function daysFor(db: Tx, sites: SiteRow[], now: Date) {
  if (sites.length === 0) return [];
  const today = sites.map((s) => localDateAt(now.getTime(), s.zone));
  const dates = [...new Set(today.flatMap((d) => [d, addDays(d, 1)]))];
  return db
    .select({ mosqueId: day.mosqueId, day: day.day })
    .from(day)
    .where(
      and(
        inArray(
          day.mosqueId,
          sites.map((s) => s.mosqueId),
        ),
        inArray(day.localDate, dates),
        or(isNull(day.sourceExpiresAt), gt(day.sourceExpiresAt, now)),
      ),
    );
}
