import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, lte } from 'drizzle-orm';
import type { z } from 'zod';
import type { ClassInput, ClassUpdate, TeacherAssignment } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { course, enrolment, lesson, teaching } from '@mosque/db/schema/education';
import { person, roleGrant } from '@mosque/db/schema/registry';
import { describeTimeProblem, lessonDates, type EventProblem } from '@mosque/domain';
import { ApiProblem, notFound, type Issue } from '../http/problem.js';
import { decodeCursor, pageOf, UUID, type Paging } from '../registry/shared.js';
import { classFields, explain, lastDay, lessonsOf, lessonView, type CourseRow } from './shared.js';

/** Classes and their teachers. The safeguarding lead arranges them. */
@Injectable()
export class ClassesService {
  constructor(private readonly database: Database) {}

  list(credential: Credential, mosqueId: string, paging: Paging) {
    return this.lead(credential, mosqueId, async (tx) => {
      const before = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(course)
        .where(before ? lt(course.id, before) : undefined)
        .orderBy(desc(course.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return { items: await views(tx, rows), nextCursor };
    });
  }

  get(credential: Credential, mosqueId: string, classId: string) {
    return this.lead(credential, mosqueId, (tx) => view(tx, classId));
  }

  create(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof ClassInput>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      const { body } = await once(tx, { key, route: 'createClass', body: input }, async () => {
        const weekdays = [...new Set(input.weekdays)].sort();
        const found = lessonDates({ ...input, weekdays, time: { time: input.time } });
        if (!found.ok)
          throw new ApiProblem(
            422,
            'invalid_dates',
            'These lessons cannot be planned.',
            found.problems.map(issueOf),
          );
        if (Date.parse(found.dates.at(-1)?.endsAt ?? '') <= tx.now.getTime())
          throw new ApiProblem(422, 'invalid_dates', 'Every lesson of this class has passed.', [
            { path: 'lastDate', message: 'Choose a day that is still to come.' },
          ]);
        const scope = { orgId: tx.orgId, mosqueId };
        const [row] = await tx.db
          .insert(course)
          .values({
            ...scope,
            name: input.name,
            place: input.place,
            firstDate: input.firstDate,
            lastDate: input.lastDate,
            weekdays,
            clock: input.time,
            minutes: input.minutes,
            createdBy: tx.actor.personId,
            createdAt: tx.now,
          })
          .returning({ id: course.id });
        if (!row) throw new Error('The class was not stored');
        await tx.db.insert(lesson).values(
          found.dates.map((d) => ({
            ...scope,
            courseId: row.id,
            localDate: d.date,
            startsAt: new Date(d.startsAt.instant),
            endsAt: new Date(d.endsAt),
          })),
        );
        await tx.audit('class.created', row.id, { lessons: found.dates.length });
        return { status: 201, body: row };
      });
      return view(tx, body.id);
    });
  }

  change(
    credential: Credential,
    mosqueId: string,
    classId: string,
    input: z.output<typeof ClassUpdate>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(course)
        .set({ name: input.name, place: input.place })
        .where(eq(course.id, classId));
      if (!rowCount) throw notFound('This class');
      await tx.audit('class.changed', classId);
      return view(tx, classId);
    });
  }

  lessons(
    credential: Credential,
    mosqueId: string,
    classId: string,
    query: Paging & { past: 'true' | 'false' },
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findClass(tx, classId);
      return lessonsOf(tx, classId, query);
    });
  }

  cancelLesson(credential: Credential, mosqueId: string, lessonId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      const read = async () => {
        const [row] = await tx.db.select().from(lesson).where(eq(lesson.id, lessonId));
        if (!row) throw notFound('This lesson');
        return row;
      };
      const row = await read();
      if (row.cancelledAt) return lessonView(row);
      if (row.endsAt <= tx.now)
        throw new ApiProblem(409, 'lesson_over', 'This lesson is already over.');
      const { rowCount } = await tx.db
        .update(lesson)
        .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
        .where(and(eq(lesson.id, lessonId), isNull(lesson.cancelledAt)));
      if (rowCount) await tx.audit('lesson.cancelled', lessonId, { classId: row.courseId });
      return lessonView(await read());
    });
  }

  teachers(credential: Credential, mosqueId: string, paging: Paging) {
    return this.lead(credential, mosqueId, async (tx) => {
      const after = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .selectDistinct({ id: person.id, name: person.displayName })
        .from(roleGrant)
        .innerJoin(person, eq(person.id, roleGrant.personId))
        .where(and(isTeacherNow(tx), after ? gt(person.id, after) : undefined))
        .orderBy(asc(person.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return { items: rows, nextCursor };
    });
  }

  assign(
    credential: Credential,
    mosqueId: string,
    classId: string,
    input: z.output<typeof TeacherAssignment>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findClass(tx, classId);
      const until = lastDay(tx, input.until);
      const [holder] = await tx.db
        .select({ id: roleGrant.id })
        .from(roleGrant)
        .where(and(isTeacherNow(tx), eq(roleGrant.personId, input.personId)))
        .limit(1);
      if (!holder) throw notFound('This teacher');
      // One that ran out by itself still holds the place, so it is closed first.
      await tx.db
        .update(teaching)
        .set({ endedAt: tx.now, endedBy: tx.actor.personId })
        .where(
          and(
            eq(teaching.courseId, classId),
            eq(teaching.personId, input.personId),
            isNull(teaching.endedAt),
            lte(teaching.until, tx.now),
          ),
        );
      const [row] = await tx.db
        .insert(teaching)
        .values({
          orgId: tx.orgId,
          mosqueId,
          courseId: classId,
          personId: input.personId,
          until,
          assignedBy: tx.actor.personId,
          assignedAt: tx.now,
        })
        .returning({ id: teaching.id });
      await tx.audit('teacher.assigned', row?.id ?? '', { classId, personId: input.personId });
      return view(tx, classId);
    }).catch(explain);
  }

  endAssignment(credential: Credential, mosqueId: string, classId: string, assignmentId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      const [row] = await tx.db
        .select({ id: teaching.id })
        .from(teaching)
        .where(and(eq(teaching.id, assignmentId), eq(teaching.courseId, classId)));
      if (!row) throw notFound('This assignment');
      const { rowCount } = await tx.db
        .update(teaching)
        .set({ endedAt: tx.now, endedBy: tx.actor.personId })
        .where(and(eq(teaching.id, assignmentId), isNull(teaching.endedAt)));
      if (rowCount) await tx.audit('teacher.ended', assignmentId, { classId });
      return view(tx, classId);
    });
  }

  private lead<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'education:safeguard', fn, 'education');
  }
}

const isTeacherNow = (tx: SiteTx) =>
  and(
    eq(roleGrant.mosqueId, tx.mosqueId),
    eq(roleGrant.role, 'teacher'),
    isNull(roleGrant.revokedAt),
    gt(roleGrant.expiresAt, tx.now),
  );

function issueOf(p: EventProblem): Issue {
  switch (p.code) {
    case 'series_ends_first':
      return { path: 'lastDate', code: p.code, message: 'The last day is before the first.' };
    case 'series_too_long':
      return { path: 'lastDate', code: p.code, message: 'Plan at most one year at a time.' };
    case 'not_in_series':
      return {
        path: 'except',
        code: p.code,
        message: `The class does not meet on ${p.date}, so it cannot be a holiday.`,
      };
    case 'nothing_left':
      return { path: 'weekdays', code: p.code, message: 'No lesson falls between these days.' };
    case 'time':
      return {
        path: 'time',
        code: p.problem.code,
        // A class can choose another time, so nobody has to know about clock offsets here.
        message:
          p.problem.code === 'offset_required'
            ? `This time happens twice on ${p.date}, when the clocks go back. Choose another.`
            : describeTimeProblem(p.date, p.problem),
      };
  }
}

export async function findClass(tx: SiteTx, classId: string, hold = false): Promise<CourseRow> {
  const query = tx.db.select().from(course).where(eq(course.id, classId));
  const [row] = hold ? await query.for('no key update') : await query;
  if (!row) throw notFound('This class');
  return row;
}

async function view(tx: SiteTx, classId: string) {
  const [found] = await views(tx, [await findClass(tx, classId)]);
  if (!found) throw notFound('This class');
  return found;
}

async function views(tx: SiteTx, rows: CourseRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const children = await tx.db
    .select({ id: enrolment.courseId, n: count() })
    .from(enrolment)
    .where(and(inArray(enrolment.courseId, ids), isNull(enrolment.endedAt)))
    .groupBy(enrolment.courseId);
  const lessons = await tx.db
    .select({ id: lesson.courseId, n: count() })
    .from(lesson)
    .where(
      and(inArray(lesson.courseId, ids), isNull(lesson.cancelledAt), gt(lesson.endsAt, tx.now)),
    )
    .groupBy(lesson.courseId);
  const teachers = await tx.db
    .select({
      id: teaching.id,
      classId: teaching.courseId,
      name: person.displayName,
      until: teaching.until,
    })
    .from(teaching)
    .innerJoin(person, eq(person.id, teaching.personId))
    .where(
      and(inArray(teaching.courseId, ids), isNull(teaching.endedAt), gt(teaching.until, tx.now)),
    )
    .orderBy(asc(teaching.id));
  const of = (list: { id: string; n: number }[], id: string) =>
    list.find((x) => x.id === id)?.n ?? 0;
  return rows.map((r) => ({
    ...classFields(r),
    children: of(children, r.id),
    lessonsLeft: of(lessons, r.id),
    teachers: teachers
      .filter((x) => x.classId === r.id)
      .map((x) => ({ id: x.id, name: x.name, until: x.until.toISOString() })),
  }));
}
