import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, lt } from 'drizzle-orm';
import { AccessError, Database, type Credential, type SiteTx } from '@mosque/db';
import {
  attendance,
  child,
  course,
  enrolment,
  guardianLink,
  introduction,
  lesson,
  note,
} from '@mosque/db/schema/education';
import { notFound } from '../http/problem.js';
import {
  asMember,
  decodeCursor,
  pageOf,
  siteNames,
  UUID,
  type Paging,
} from '../registry/shared.js';
import { classFields, explain, lessonView } from './shared.js';

/** No letters or numbers that look alike when somebody reads them out. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = () => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const DAY_MS = 86_400_000;
const NEXT_LESSONS = 4;
const LATEST_MARKS = 30;

/** What a parent or guardian sees: only children with a verified link that is open now. */
@Injectable()
export class GuardiansService {
  constructor(private readonly database: Database) {}

  introduce(credential: Credential, slug: string) {
    return asMember(this.database, credential, slug, 'education', async (tx) => {
      const mine = eq(introduction.personId, tx.actor.personId);
      const [live] = await tx.db
        .select()
        .from(introduction)
        .where(and(mine, gt(introduction.expiresAt, tx.now)));
      if (live) return { code: live.code, expiresAt: live.expiresAt.toISOString() };
      const fresh = { code: newCode(), expiresAt: new Date(tx.now.getTime() + DAY_MS) };
      const [row] = await tx.db
        .insert(introduction)
        .values({ orgId: tx.orgId, mosqueId: tx.mosqueId, personId: tx.actor.personId, ...fresh })
        .onConflictDoUpdate({
          target: [introduction.mosqueId, introduction.personId],
          set: fresh,
        })
        .returning();
      if (!row) throw new Error('The code was not stored');
      return { code: row.code, expiresAt: row.expiresAt.toISOString() };
    }).catch(explain);
  }

  async children(credential: Credential) {
    const sites = await this.database.withPerson(credential, ({ db }) =>
      db.selectDistinct({ mosqueId: guardianLink.mosqueId }).from(guardianLink),
    );
    const names = await siteNames(
      this.database,
      sites.map((s) => s.mosqueId),
    );
    const items = [];
    // Each mosque is asked by itself, so one that switched this service off shows nothing.
    for (const { mosqueId } of sites)
      try {
        const rows = await this.database.withSelf(credential, mosqueId, 'education', links);
        items.push(...rows.map((r) => childView(r, names.get(mosqueId) ?? null)));
      } catch (error) {
        if (!(error instanceof AccessError)) throw error;
        if (error.code !== 'module_disabled' && error.code !== 'suspended') throw error;
      }
    return { items };
  }

  child(credential: Credential, childId: string) {
    return this.withChild(credential, childId, async (tx, link) => {
      const joined = await tx.db
        .select({ row: course, endedAt: enrolment.endedAt })
        .from(enrolment)
        .innerJoin(course, eq(course.id, enrolment.courseId))
        .where(eq(enrolment.childId, childId))
        .orderBy(desc(enrolment.id));
      const classes = [];
      for (const { row } of new Map(joined.map((j) => [j.row.id, j])).values()) {
        const current = joined.some((j) => j.row.id === row.id && j.endedAt === null);
        const next = current
          ? await tx.db
              .select()
              .from(lesson)
              .where(and(eq(lesson.courseId, row.id), gt(lesson.endsAt, tx.now)))
              .orderBy(asc(lesson.startsAt))
              .limit(NEXT_LESSONS)
          : [];
        classes.push({ ...classFields(row), current, next: next.map(lessonView) });
      }
      const marks = await tx.db
        .select({ startsAt: lesson.startsAt, className: course.name, mark: attendance.mark })
        .from(attendance)
        .innerJoin(lesson, eq(lesson.id, attendance.lessonId))
        .innerJoin(course, eq(course.id, attendance.courseId))
        .where(eq(attendance.childId, childId))
        .orderBy(desc(lesson.startsAt), desc(lesson.id))
        .limit(LATEST_MARKS);
      const names = await siteNames(this.database, [tx.mosqueId]);
      return {
        ...childView(link, names.get(tx.mosqueId) ?? null),
        classes: classes.sort((a, b) => Number(b.current) - Number(a.current)),
        marks: marks.map((m) => ({ ...m, startsAt: m.startsAt.toISOString() })),
      };
    });
  }

  notes(credential: Credential, childId: string, paging: Paging) {
    return this.withChild(credential, childId, async (tx) => {
      const before = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(note)
        .where(
          and(
            eq(note.childId, childId),
            eq(note.audience, 'guardians'),
            before ? lt(note.id, before) : undefined,
          ),
        )
        .orderBy(desc(note.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      const classes = rows.length
        ? await tx.db
            .select({ id: course.id, name: course.name })
            .from(course)
            .where(inArray(course.id, [...new Set(rows.map((r) => r.courseId))]))
        : [];
      return {
        items: rows.map((r) => ({
          id: r.id,
          className: classes.find((c) => c.id === r.courseId)?.name ?? '',
          body: r.body,
          writtenAt: r.writtenAt.toISOString(),
        })),
        nextCursor,
      };
    });
  }

  /** The link says which mosque to enter. It is read again inside, where the service is checked. */
  private async withChild<T>(
    credential: Credential,
    childId: string,
    fn: (tx: SiteTx, link: OwnLink) => Promise<T>,
  ): Promise<T> {
    const [found] = await this.database.withPerson(credential, ({ db }) =>
      db
        .select({ mosqueId: guardianLink.mosqueId })
        .from(guardianLink)
        .where(eq(guardianLink.childId, childId)),
    );
    if (!found) throw notFound('This child');
    return this.database.withSelf(credential, found.mosqueId, 'education', async (tx) => {
      const link = (await links(tx)).find((l) => l.id === childId);
      if (!link) throw notFound('This child');
      return fn(tx, link);
    });
  }
}

/** The database shows a person their own open links and nothing else. */
const links = (tx: SiteTx) =>
  tx.db
    .select({
      id: child.id,
      name: child.name,
      relation: guardianLink.relation,
      until: guardianLink.until,
    })
    .from(guardianLink)
    .innerJoin(child, eq(child.id, guardianLink.childId))
    .where(eq(guardianLink.personId, tx.actor.personId))
    .orderBy(asc(child.name), asc(child.id));
type OwnLink = Awaited<ReturnType<typeof links>>[number];

const childView = (link: OwnLink, site: { slug: string; name: string } | null) => ({
  id: link.id,
  name: link.name,
  relation: link.relation,
  until: link.until.toISOString(),
  site,
});
