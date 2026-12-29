import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  ATTENDANCE_MARKS,
  GUARDIAN_PROOFS,
  GUARDIAN_RELATIONS,
  NOTE_AUDIENCES,
} from '@mosque/domain';
import { mosque, person } from './registry.js';

/** Education module: classes, children, verified guardians, attendance and notes. */
export const education = pgSchema('education');
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const key = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const scope = { orgId: uuid('org_id').notNull(), mosqueId: uuid('mosque_id').notNull() };
const by = (name: string) => uuid(name).references(() => person.id);

/** A class with its place and its days. Its dated lessons are separate rows. */
export const course = education.table(
  'course',
  {
    id: key(),
    ...scope,
    name: text('name').notNull(),
    place: text('place').notNull(),
    firstDate: date('first_date').notNull(),
    lastDate: date('last_date').notNull(),
    weekdays: integer('weekdays').array().notNull(),
    /** The clock at the mosque, such as 17:00. */
    clock: text('clock').notNull(),
    minutes: integer('minutes').notNull(),
    createdBy: by('created_by').notNull(),
    createdAt: at('created_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'course_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('course_scope').on(t.orgId, t.mosqueId, t.id),
    index('course_list').on(t.mosqueId, t.id),
    check('course_dates', sql`${t.firstDate} <= ${t.lastDate}`),
  ],
);

export const lesson = education.table(
  'lesson',
  {
    id: key(),
    ...scope,
    courseId: uuid('course_id').notNull(),
    localDate: date('local_date').notNull(),
    startsAt: at('starts_at').notNull(),
    endsAt: at('ends_at').notNull(),
    cancelledAt: at('cancelled_at'),
    cancelledBy: by('cancelled_by'),
  },
  (t) => [
    foreignKey({
      name: 'lesson_of',
      columns: [t.orgId, t.mosqueId, t.courseId],
      foreignColumns: [course.orgId, course.mosqueId, course.id],
    }),
    unique('lesson_scope').on(t.orgId, t.mosqueId, t.courseId, t.id),
    unique('lesson_once').on(t.courseId, t.localDate),
    check('lesson_window', sql`${t.startsAt} < ${t.endsAt}`),
    check('lesson_cancelled', sql`(${t.cancelledAt} is null) = (${t.cancelledBy} is null)`),
  ],
);

/** Which teacher has which class, and until when. A teacher sees nothing without this. */
export const teaching = education.table(
  'teaching',
  {
    id: key(),
    ...scope,
    courseId: uuid('course_id').notNull(),
    personId: by('person_id').notNull(),
    until: at('until').notNull(),
    assignedBy: by('assigned_by').notNull(),
    assignedAt: at('assigned_at').notNull(),
    endedAt: at('ended_at'),
    endedBy: by('ended_by'),
  },
  (t) => [
    foreignKey({
      name: 'teaching_of',
      columns: [t.orgId, t.mosqueId, t.courseId],
      foreignColumns: [course.orgId, course.mosqueId, course.id],
    }),
    uniqueIndex('teaching_once')
      .on(t.courseId, t.personId)
      .where(sql`${t.endedAt} is null`),
    index('teaching_mine').on(t.personId),
    check('teaching_ends', sql`${t.until} > ${t.assignedAt}`),
    check('teaching_length', sql`${t.until} <= ${t.assignedAt} + interval '366 days'`),
    check('teaching_ended', sql`(${t.endedAt} is null) = (${t.endedBy} is null)`),
  ],
);

/**
 * A child, with the least that a class needs: what to call them and who may collect them. No date
 * of birth, photograph, address or health detail has a place here.
 */
export const child = education.table(
  'child',
  {
    id: key(),
    ...scope,
    name: text('name').notNull(),
    pickup: text('pickup').notNull(),
    addedBy: by('added_by').notNull(),
    addedAt: at('added_at').notNull(),
    /** Set by the database when the last class ends. The record is erased a year later. */
    leftAt: at('left_at'),
  },
  (t) => [
    foreignKey({
      name: 'child_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('child_scope').on(t.orgId, t.mosqueId, t.id),
    index('child_left').on(t.leftAt),
  ],
);

/** A child in a class. Moving to another class ends one row and starts another. */
export const enrolment = education.table(
  'enrolment',
  {
    id: key(),
    ...scope,
    courseId: uuid('course_id').notNull(),
    childId: uuid('child_id').notNull(),
    joinedAt: at('joined_at').notNull(),
    addedBy: by('added_by').notNull(),
    endedAt: at('ended_at'),
    endedBy: by('ended_by'),
  },
  (t) => [
    foreignKey({
      name: 'enrolment_in',
      columns: [t.orgId, t.mosqueId, t.courseId],
      foreignColumns: [course.orgId, course.mosqueId, course.id],
    }),
    foreignKey({
      name: 'enrolment_of',
      columns: [t.orgId, t.mosqueId, t.childId],
      foreignColumns: [child.orgId, child.mosqueId, child.id],
    }).onDelete('cascade'),
    uniqueIndex('enrolment_once')
      .on(t.courseId, t.childId)
      .where(sql`${t.endedAt} is null`),
    index('enrolment_child').on(t.childId),
    check('enrolment_ended', sql`(${t.endedAt} is null) = (${t.endedBy} is null)`),
  ],
);

/**
 * A short code that a parent shows to the safeguarding lead, so that the lead can find their
 * account while checking papers in person. It opens nothing by itself.
 */
export const introduction = education.table(
  'introduction',
  {
    id: key(),
    ...scope,
    personId: by('person_id').notNull(),
    code: text('code').notNull(),
    expiresAt: at('expires_at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'introduction_site',
      columns: [t.orgId, t.mosqueId],
      foreignColumns: [mosque.orgId, mosque.id],
    }),
    unique('introduction_person').on(t.mosqueId, t.personId),
    unique('introduction_code').on(t.mosqueId, t.code),
    index('introduction_expiry').on(t.expiresAt),
  ],
);

/** A verified link between a child and one account. It ends on a date, or at once. */
export const guardianLink = education.table(
  'guardian_link',
  {
    id: key(),
    ...scope,
    childId: uuid('child_id').notNull(),
    personId: by('person_id').notNull(),
    relation: text('relation', { enum: GUARDIAN_RELATIONS }).notNull(),
    proof: text('proof', { enum: GUARDIAN_PROOFS }).notNull(),
    /** For the teacher, if something happens to the child. */
    phone: text('phone'),
    verifiedBy: by('verified_by').notNull(),
    verifiedAt: at('verified_at').notNull(),
    until: at('until').notNull(),
    endedAt: at('ended_at'),
    endedBy: by('ended_by'),
  },
  (t) => [
    foreignKey({
      name: 'guardian_link_of',
      columns: [t.orgId, t.mosqueId, t.childId],
      foreignColumns: [child.orgId, child.mosqueId, child.id],
    }).onDelete('cascade'),
    uniqueIndex('guardian_link_once')
      .on(t.childId, t.personId)
      .where(sql`${t.endedAt} is null`),
    index('guardian_link_mine').on(t.personId),
    check('guardian_link_other_person', sql`${t.verifiedBy} <> ${t.personId}`),
    check('guardian_link_ends', sql`${t.until} > ${t.verifiedAt}`),
    check('guardian_link_length', sql`${t.until} <= ${t.verifiedAt} + interval '366 days'`),
    check('guardian_link_ended', sql`(${t.endedAt} is null) = (${t.endedBy} is null)`),
  ],
);

export const attendance = education.table(
  'attendance',
  {
    ...scope,
    courseId: uuid('course_id').notNull(),
    lessonId: uuid('lesson_id').notNull(),
    childId: uuid('child_id').notNull(),
    mark: text('mark', { enum: ATTENDANCE_MARKS }).notNull(),
    markedBy: by('marked_by').notNull(),
    markedAt: at('marked_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'attendance_once', columns: [t.lessonId, t.childId] }),
    foreignKey({
      name: 'attendance_at',
      columns: [t.orgId, t.mosqueId, t.courseId, t.lessonId],
      foreignColumns: [lesson.orgId, lesson.mosqueId, lesson.courseId, lesson.id],
    }),
    foreignKey({
      name: 'attendance_of',
      columns: [t.orgId, t.mosqueId, t.childId],
      foreignColumns: [child.orgId, child.mosqueId, child.id],
    }).onDelete('cascade'),
    index('attendance_child').on(t.childId, t.lessonId),
  ],
);

/** What a teacher wrote about one child in one class. The words and the readers never change. */
export const note = education.table(
  'note',
  {
    id: key(),
    ...scope,
    courseId: uuid('course_id').notNull(),
    childId: uuid('child_id').notNull(),
    audience: text('audience', { enum: NOTE_AUDIENCES }).notNull(),
    body: text('body').notNull(),
    writtenBy: by('written_by').notNull(),
    writtenAt: at('written_at').notNull(),
    withdrawnAt: at('withdrawn_at'),
    withdrawnBy: by('withdrawn_by'),
  },
  (t) => [
    foreignKey({
      name: 'note_in',
      columns: [t.orgId, t.mosqueId, t.courseId],
      foreignColumns: [course.orgId, course.mosqueId, course.id],
    }),
    foreignKey({
      name: 'note_of',
      columns: [t.orgId, t.mosqueId, t.childId],
      foreignColumns: [child.orgId, child.mosqueId, child.id],
    }).onDelete('cascade'),
    index('note_list').on(t.childId, t.id),
    check('note_length', sql`char_length(${t.body}) between 1 and 2000`),
    check('note_withdrawn', sql`(${t.withdrawnAt} is null) = (${t.withdrawnBy} is null)`),
  ],
);
