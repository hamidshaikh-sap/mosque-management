import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { NoteInput, RegisterInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import {
  attendance,
  child,
  course,
  enrolment,
  guardianLink,
  lesson,
  note,
  teaching,
} from '@mosque/db/schema/education';
import { person } from '@mosque/db/schema/registry';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, pageOf, UUID, type Paging } from '../registry/shared.js';
import {
  classFields,
  explain,
  lessonsOf,
  lessonView,
  noteViews,
  withdrawNote,
  type LessonRow,
} from './shared.js';

const EARLY_MS = 3_600_000;
const LATEST_MARKS = 20;

/** What a teacher does with the classes they were given. The role alone shows nothing. */
@Injectable()
export class TeachingService {
  constructor(private readonly database: Database) {}

  classes(credential: Credential, mosqueId: string, paging: Paging) {
    return this.teacher(credential, mosqueId, async (tx) => {
      const before = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select({ id: course.id, row: course, until: teaching.until })
        .from(teaching)
        .innerJoin(course, eq(course.id, teaching.courseId))
        .where(and(isMineNow(tx), before ? lt(course.id, before) : undefined))
        .orderBy(desc(course.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return {
        items: rows.map((r) => ({ ...classFields(r.row), until: r.until.toISOString() })),
        nextCursor,
      };
    });
  }

  lessons(
    credential: Credential,
    mosqueId: string,
    classId: string,
    query: Paging & { past: 'true' | 'false' },
  ) {
    return this.teacher(credential, mosqueId, async (tx) => {
      await requireMine(tx, classId);
      return lessonsOf(tx, classId, query);
    });
  }

  register(credential: Credential, mosqueId: string, lessonId: string) {
    return this.teacher(credential, mosqueId, async (tx) =>
      registerView(tx, await findLesson(tx, lessonId)),
    );
  }

  saveRegister(
    credential: Credential,
    mosqueId: string,
    lessonId: string,
    input: z.output<typeof RegisterInput>,
  ) {
    return this.teacher(credential, mosqueId, async (tx) => {
      const row = await findLesson(tx, lessonId);
      await requireMine(tx, row.courseId, true);
      const here = new Set((await inClass(tx, row)).map((c) => c.id));
      const issues = input.marks.flatMap((m, i) =>
        here.has(m.childId)
          ? []
          : [{ path: `marks.${i}.childId`, message: 'This child is not in the class now.' }],
      );
      if (issues.length)
        throw new ApiProblem(
          409,
          'class_changed',
          'The class has changed. Open the register again.',
          issues,
        );
      await tx.db
        .insert(attendance)
        .values(
          input.marks.map((m) => ({
            orgId: tx.orgId,
            mosqueId,
            courseId: row.courseId,
            lessonId,
            childId: m.childId,
            mark: m.mark,
            markedBy: tx.actor.personId,
            markedAt: tx.now,
          })),
        )
        .onConflictDoUpdate({
          target: [attendance.lessonId, attendance.childId],
          set: {
            mark: sql`excluded.mark`,
            markedBy: sql`excluded.marked_by`,
            markedAt: sql`excluded.marked_at`,
          },
          // A mark that is the same keeps the name of the person who made it.
          setWhere: sql`${attendance.mark} <> excluded.mark`,
        });
      await tx.audit('register.saved', lessonId, { children: input.marks.length });
      return registerView(tx, row);
    }).catch(explain);
  }

  child(credential: Credential, mosqueId: string, classId: string, childId: string) {
    return this.teacher(credential, mosqueId, async (tx) => {
      const row = await findChild(tx, classId, childId);
      const guardians = await tx.db
        .select({
          name: person.displayName,
          relation: guardianLink.relation,
          phone: guardianLink.phone,
        })
        .from(guardianLink)
        .innerJoin(person, eq(person.id, guardianLink.personId))
        .where(
          and(
            eq(guardianLink.childId, childId),
            isNull(guardianLink.endedAt),
            gt(guardianLink.until, tx.now),
          ),
        )
        .orderBy(asc(guardianLink.id));
      const marks = await tx.db
        .select({ startsAt: lesson.startsAt, mark: attendance.mark })
        .from(attendance)
        .innerJoin(lesson, eq(lesson.id, attendance.lessonId))
        .where(and(eq(attendance.childId, childId), eq(attendance.courseId, classId)))
        .orderBy(desc(lesson.startsAt))
        .limit(LATEST_MARKS);
      return {
        id: row.id,
        name: row.name,
        pickup: row.pickup,
        guardians,
        marks: marks.map((m) => ({ startsAt: m.startsAt.toISOString(), mark: m.mark })),
      };
    });
  }

  notes(
    credential: Credential,
    mosqueId: string,
    classId: string,
    childId: string,
    paging: Paging,
  ) {
    return this.teacher(credential, mosqueId, async (tx) => {
      await findChild(tx, classId, childId);
      const before = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(note)
        .where(
          and(
            eq(note.childId, childId),
            eq(note.courseId, classId),
            before ? lt(note.id, before) : undefined,
          ),
        )
        .orderBy(desc(note.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return { items: await noteViews(tx, rows), nextCursor };
    });
  }

  writeNote(
    credential: Credential,
    mosqueId: string,
    { classId, childId }: { classId: string; childId: string },
    key: string,
    input: z.output<typeof NoteInput>,
  ) {
    return this.teacher(credential, mosqueId, async (tx) => {
      const request = { classId, childId, ...input };
      const { body } = await once(tx, { key, route: 'writeNote', body: request }, async () => {
        await requireMine(tx, classId, true);
        await findChild(tx, classId, childId);
        const [row] = await tx.db
          .insert(note)
          .values({
            orgId: tx.orgId,
            mosqueId,
            courseId: classId,
            childId,
            audience: input.audience,
            body: input.body,
            writtenBy: tx.actor.personId,
            writtenAt: tx.now,
          })
          .returning({ id: note.id });
        if (!row) throw new Error('The note was not stored');
        await tx.audit('note.written', row.id, { childId });
        return { status: 201, body: row };
      });
      const [row] = await noteViews(
        tx,
        await tx.db.select().from(note).where(eq(note.id, body.id)),
      );
      if (!row) throw notFound('This note');
      return row;
    });
  }

  withdrawNote(credential: Credential, mosqueId: string, noteId: string) {
    return this.teacher(credential, mosqueId, (tx) => withdrawNote(tx, noteId));
  }

  private teacher<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'education:teach', fn, 'education');
  }
}

const isMineNow = (tx: SiteTx) =>
  and(
    eq(teaching.personId, tx.actor.personId),
    isNull(teaching.endedAt),
    gt(teaching.until, tx.now),
  );

/** With `hold`, an end of this assignment that is already under way wins over the write. */
async function requireMine(tx: SiteTx, classId: string, hold = false) {
  const query = tx.db
    .select({ id: teaching.id })
    .from(teaching)
    .where(and(eq(teaching.courseId, classId), isMineNow(tx)));
  const [row] = hold ? await query.for('share') : await query;
  if (!row) throw notFound('This class');
}

async function findLesson(tx: SiteTx, lessonId: string): Promise<LessonRow> {
  const [row] = await tx.db.select().from(lesson).where(eq(lesson.id, lessonId));
  if (!row) throw notFound('This lesson');
  return row;
}

async function findChild(tx: SiteTx, classId: string, childId: string) {
  await requireMine(tx, classId);
  const [row] = await tx.db
    .select({ id: child.id, name: child.name, pickup: child.pickup })
    .from(enrolment)
    .innerJoin(child, eq(child.id, enrolment.childId))
    .where(
      and(
        eq(enrolment.courseId, classId),
        eq(enrolment.childId, childId),
        isNull(enrolment.endedAt),
      ),
    );
  if (!row) throw notFound('This child');
  return row;
}

const inClass = (tx: SiteTx, row: LessonRow) =>
  tx.db
    .select({ id: child.id, name: child.name, mark: attendance.mark })
    .from(enrolment)
    .innerJoin(child, eq(child.id, enrolment.childId))
    .leftJoin(attendance, and(eq(attendance.childId, child.id), eq(attendance.lessonId, row.id)))
    .where(and(eq(enrolment.courseId, row.courseId), isNull(enrolment.endedAt)))
    .orderBy(asc(child.name), asc(child.id));

async function registerView(tx: SiteTx, row: LessonRow) {
  const [klass] = await tx.db
    .select({ id: course.id, name: course.name })
    .from(course)
    .where(eq(course.id, row.courseId));
  if (!klass) throw notFound('This class');
  return {
    class: klass,
    lesson: lessonView(row),
    open: row.cancelledAt === null && row.startsAt.getTime() <= tx.now.getTime() + EARLY_MS,
    children: await inClass(tx, row),
  };
}
