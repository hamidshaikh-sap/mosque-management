import { and, asc, desc, eq, gt, inArray, lt, lte, or } from 'drizzle-orm';
import type { SiteTx } from '@mosque/db';
import { course, lesson, note } from '@mosque/db/schema/education';
import { person } from '@mosque/db/schema/registry';
import { endOfLocalDay, localDateAt, LONGEST_LINK_DAYS } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { DATE_CURSOR, datePage, decodeCursor, ruleOf, type Paging } from '../registry/shared.js';

export type CourseRow = typeof course.$inferSelect;
export type LessonRow = typeof lesson.$inferSelect;
export type NoteRow = typeof note.$inferSelect;
const DAY_MS = 86_400_000;

export const classFields = (row: CourseRow) => ({
  id: row.id,
  name: row.name,
  place: row.place,
  firstDate: row.firstDate,
  lastDate: row.lastDate,
  weekdays: row.weekdays,
  time: row.clock,
  minutes: row.minutes,
});

export const lessonView = (row: LessonRow) => ({
  id: row.id,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  cancelled: row.cancelledAt !== null,
});

/** Coming lessons, soonest first. Or those that have begun, newest first. */
export async function lessonsOf(
  tx: SiteTx,
  courseId: string,
  { past, ...paging }: Paging & { past: 'true' | 'false' },
) {
  const back = past === 'true';
  const after = decodeCursor(paging.cursor, DATE_CURSOR)?.split(' ');
  const from = after?.[0] ? new Date(after[0]) : null;
  const beyond = back ? lt : gt;
  const order = back ? desc : asc;
  const rows = await tx.db
    .select()
    .from(lesson)
    .where(
      and(
        eq(lesson.courseId, courseId),
        back ? lte(lesson.startsAt, tx.now) : gt(lesson.endsAt, tx.now),
        from && after?.[1]
          ? or(
              beyond(lesson.startsAt, from),
              and(eq(lesson.startsAt, from), beyond(lesson.id, after[1])),
            )
          : undefined,
      ),
    )
    .orderBy(order(lesson.startsAt), order(lesson.id))
    .limit(paging.limit + 1);
  const { page, nextCursor } = datePage(rows, paging.limit, (r) => r.id);
  return { items: page.map(lessonView), nextCursor };
}

/** The end of the last day that someone may keep access. Nobody has it for more than a year. */
export function lastDay(tx: SiteTx, date: string): Date {
  const refuse = (message: string) =>
    new ApiProblem(422, 'invalid_end', 'Choose another last day.', [{ path: 'until', message }]);
  if (date < localDateAt(tx.now.getTime())) throw refuse('This day has passed.');
  const end = new Date(endOfLocalDay(date));
  if (end.getTime() > tx.now.getTime() + LONGEST_LINK_DAYS * DAY_MS)
    throw refuse('Choose a day within one year. Then check again.');
  return end;
}

export async function noteViews(tx: SiteTx, rows: NoteRow[]) {
  if (rows.length === 0) return [];
  const [classes, people] = [
    await tx.db
      .select({ id: course.id, name: course.name })
      .from(course)
      .where(inArray(course.id, [...new Set(rows.map((r) => r.courseId))])),
    await tx.db
      .select({ id: person.id, name: person.displayName })
      .from(person)
      .where(inArray(person.id, [...new Set(rows.map((r) => r.writtenBy))])),
  ];
  const named = (list: { id: string; name: string }[], id: string) =>
    list.find((x) => x.id === id)?.name ?? '';
  return rows.map((r) => ({
    id: r.id,
    className: named(classes, r.courseId),
    audience: r.audience,
    body: r.body,
    writtenAt: r.writtenAt.toISOString(),
    by: named(people, r.writtenBy),
    mine: r.writtenBy === tx.actor.personId,
    withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
  }));
}

/** Both the lead and the writer can do this. The database decides who may reach the note. */
export async function withdrawNote(tx: SiteTx, noteId: string) {
  const [row] = await tx.db.select().from(note).where(eq(note.id, noteId));
  if (!row) throw notFound('This note');
  if (!row.withdrawnAt) {
    const { rowCount } = await tx.db
      .update(note)
      .set({ withdrawnAt: tx.now, withdrawnBy: tx.actor.personId })
      .where(eq(note.id, noteId));
    if (!rowCount)
      throw new ApiProblem(
        403,
        'not_your_note',
        'Another teacher wrote this note. Ask them or the safeguarding lead to take it back.',
      );
    await tx.audit('note.withdrawn', noteId);
  }
  const [now] = await tx.db.select().from(note).where(eq(note.id, noteId));
  const [view] = await noteViews(tx, now ? [now] : []);
  if (!view) throw notFound('This note');
  return view;
}

/** What the database refused, in words that a person can act on. */
export function explain(error: unknown): never {
  const known: Record<string, ApiProblem> = {
    enrolment_once: new ApiProblem(409, 'already_in_class', 'This child is already in this class.'),
    teaching_once: new ApiProblem(
      409,
      'already_assigned',
      'This teacher already has this class. End that first to choose another last day.',
    ),
    guardian_link_once: new ApiProblem(
      409,
      'already_linked',
      'This account is already linked to this child. Renew that link instead.',
    ),
    guardian_link_other_person: new ApiProblem(
      422,
      'own_papers',
      'You cannot check your own papers. Ask another safeguarding lead.',
    ),
    introduction_code: new ApiProblem(409, 'try_again', 'Ask for a code once more.'),
    lesson_was_cancelled: new ApiProblem(
      409,
      'lesson_cancelled',
      'This lesson was cancelled, so nobody can be marked.',
    ),
    lesson_not_begun: new ApiProblem(
      409,
      'lesson_not_begun',
      'You can mark children from an hour before the lesson.',
    ),
  };
  throw known[ruleOf(error) ?? ''] ?? error;
}
