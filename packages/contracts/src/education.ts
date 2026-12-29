import {
  ATTENDANCE_MARKS,
  GUARDIAN_PROOFS,
  GUARDIAN_RELATIONS,
  LARGEST_CLASS,
  NOTE_AUDIENCES,
} from '@mosque/domain';
import { z } from 'zod';
import { Id, Instant, LocalDate, Phone, Place, Slug, text } from './common.js';
import { IdempotencyHeader, ok, page, pageQuery, params } from './pilot.js';
import { route } from './route.js';

/**
 * Children have no account and receive no message here. A child is reached only through a class or
 * a verified link: no operation lists or searches the children of a mosque.
 */

const flag = (name: string) =>
  z.enum(['true', 'false']).default('false').meta({ description: name });

// Classes
export const AttendanceMark = z.enum(ATTENDANCE_MARKS).meta({ id: 'AttendanceMark' });
export const NoteAudience = z.enum(NOTE_AUDIENCES).meta({
  id: 'NoteAudience',
  description:
    'Teachers: only the teachers of this class and the safeguarding lead can read it. It never changes.',
});
const Relation = z.enum(GUARDIAN_RELATIONS).meta({ id: 'GuardianRelation' });
const Proof = z.enum(GUARDIAN_PROOFS).meta({
  id: 'GuardianProof',
  description: 'What was seen in person. Never send the paper or its number.',
});
const Weekday = z.number().int().min(1).max(7);
const When = {
  firstDate: LocalDate,
  lastDate: LocalDate,
  weekdays: z.array(Weekday).min(1).max(7).meta({ description: '1 is Monday, 7 is Sunday.' }),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a 24-hour time such as 17:00.'),
  minutes: z.number().int().min(5).max(480),
};
export const ClassInput = z
  .strictObject({
    name: text(80),
    place: text(80),
    ...When,
    except: z.array(LocalDate).max(60).meta({ description: 'Holidays, when nobody meets.' }),
  })
  .meta({ id: 'ClassInput' });
export const ClassUpdate = ClassInput.pick({ name: true, place: true }).meta({ id: 'ClassUpdate' });
const ClassFields = { id: Id, name: z.string(), place: z.string(), ...When };
export const StaffClass = z
  .strictObject({
    ...ClassFields,
    children: z.number().int(),
    lessonsLeft: z.number().int(),
    teachers: z
      .array(z.strictObject({ id: Id, name: z.string(), until: Instant }))
      .meta({ description: 'Each `id` is the assignment, not the person.' }),
  })
  .meta({ id: 'StaffClass' });
export const Lesson = z
  .strictObject({ id: Id, startsAt: Instant, endsAt: Instant, cancelled: z.boolean() })
  .meta({ id: 'Lesson' });
const LessonQuery = z.strictObject({
  ...pageQuery,
  past: flag('Lessons that have begun, newest first, instead of the coming ones.'),
});
export const TeacherAssignment = z
  .strictObject({
    personId: Id,
    until: LocalDate.meta({ description: 'The last day, at most a year from now.' }),
  })
  .meta({ id: 'TeacherAssignment' });

// Children, for the safeguarding lead
export const ChildInput = z
  .strictObject({
    name: text(80).meta({ description: 'What the class calls the child.' }),
    pickup: text(300).meta({ description: 'Who may collect the child, for the teacher.' }),
  })
  .meta({ id: 'ChildInput' });
export const ClassChild = z
  .strictObject({
    id: Id,
    name: z.string(),
    guardians: z.number().int().meta({ description: 'Verified links that are open now.' }),
    nextEnd: Instant.nullable().meta({ description: 'When the first of those links ends.' }),
    leftClassAt: Instant.nullable(),
  })
  .meta({ id: 'ClassChild' });
export const StaffChild = z
  .strictObject({
    id: Id,
    name: z.string(),
    pickup: z.string(),
    leftAt: Instant.nullable().meta({
      description: 'When the last class ended. The record is erased a year later.',
    }),
    places: z.array(
      z.strictObject({
        id: Id,
        classId: Id,
        className: z.string(),
        joinedAt: Instant,
        endedAt: Instant.nullable(),
      }),
    ),
    guardians: z.array(
      z.strictObject({
        id: Id,
        name: z.string(),
        relation: Relation,
        proof: Proof,
        phone: z.string().nullable(),
        verifiedAt: Instant,
        verifiedBy: z.string(),
        until: Instant,
        endedAt: Instant.nullable(),
        open: z.boolean(),
      }),
    ),
  })
  .meta({ id: 'StaffChild' });
export const ChildPlacement = z
  .strictObject({
    from: Id.nullable().meta({ description: 'The place that ends now.' }),
    to: Id.nullable().meta({ description: 'The class to join now.' }),
  })
  .refine((p) => p.from !== null || p.to !== null, {
    path: ['to'],
    message: 'Choose a class to leave, a class to join, or both.',
  })
  .meta({ id: 'ChildPlacement' });

// Verified guardians
const Code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[2-9A-HJ-NP-Z]{6}$/, 'Enter the six letters and numbers that the parent shows you.');
export const Introduction = z
  .strictObject({ code: z.string(), expiresAt: Instant })
  .meta({ id: 'Introduction', description: 'It opens nothing. It only helps the lead find you.' });
const LinkFields = {
  proof: Proof,
  phone: Phone.nullable().meta({ description: 'For the teacher, if something happens.' }),
  until: LocalDate.meta({ description: 'The last day, at most a year from now.' }),
};
export const GuardianInput = z
  .strictObject({ code: Code, relation: Relation, ...LinkFields })
  .meta({ id: 'GuardianInput' });
export const GuardianRenewal = z.strictObject(LinkFields).meta({ id: 'GuardianRenewal' });

// Notes and attendance
export const StaffNote = z
  .strictObject({
    id: Id,
    className: z.string(),
    audience: NoteAudience,
    body: z.string(),
    writtenAt: Instant,
    by: z.string(),
    mine: z.boolean(),
    withdrawnAt: Instant.nullable(),
  })
  .meta({ id: 'StaffNote' });
export const NoteInput = z
  .strictObject({ audience: NoteAudience, body: text(2000) })
  .meta({ id: 'NoteInput' });
export const TaughtClass = z
  .strictObject({
    ...ClassFields,
    until: Instant.meta({ description: 'When your assignment ends.' }),
  })
  .meta({ id: 'TaughtClass' });
const Marks = z.array(z.strictObject({ startsAt: Instant, mark: AttendanceMark })).meta({
  description: 'The latest lessons, newest first.',
});
export const TaughtChild = z
  .strictObject({
    id: Id,
    name: z.string(),
    pickup: z.string(),
    guardians: z.array(
      z.strictObject({ name: z.string(), relation: Relation, phone: z.string().nullable() }),
    ),
    marks: Marks,
  })
  .meta({ id: 'TaughtChild' });
export const Register = z
  .strictObject({
    class: z.strictObject({ id: Id, name: z.string() }),
    lesson: Lesson,
    open: z.boolean().meta({ description: 'From an hour before the lesson, unless cancelled.' }),
    children: z
      .array(z.strictObject({ id: Id, name: z.string(), mark: AttendanceMark.nullable() }))
      .max(LARGEST_CLASS),
  })
  .meta({ id: 'Register' });
export const RegisterInput = z
  .strictObject({
    marks: z
      .array(z.strictObject({ childId: Id, mark: AttendanceMark }))
      .min(1)
      .max(LARGEST_CLASS)
      .refine((marks) => new Set(marks.map((m) => m.childId)).size === marks.length, {
        message: 'Send one mark for each child.',
      }),
  })
  .meta({ id: 'RegisterInput' });

// For a parent or guardian
export const MyChild = z
  .strictObject({
    id: Id,
    name: z.string(),
    relation: Relation,
    until: Instant.meta({ description: 'Ask the mosque to check again before this day.' }),
    site: Place,
  })
  .meta({ id: 'MyChild' });
export const MyChildRecord = z
  .strictObject({
    ...MyChild.shape,
    classes: z.array(
      z.strictObject({
        ...ClassFields,
        current: z.boolean(),
        next: z.array(Lesson).meta({ description: 'The next lessons, cancelled ones as well.' }),
      }),
    ),
    marks: z
      .array(z.strictObject({ startsAt: Instant, className: z.string(), mark: AttendanceMark }))
      .meta({ description: 'The latest lessons, newest first.' }),
  })
  .meta({ id: 'MyChildRecord' });
export const MyChildNote = z
  .strictObject({ id: Id, className: z.string(), body: z.string(), writtenAt: Instant })
  .meta({ id: 'MyChildNote' });

const mosque = params({ mosqueId: Id });
const klass = params({ mosqueId: Id, classId: Id });
const child = params({ mosqueId: Id, childId: Id });
const link = params({ mosqueId: Id, childId: Id, linkId: Id });
const lesson = params({ mosqueId: Id, lessonId: Id });
const taught = params({ mosqueId: Id, classId: Id, childId: Id });
const note = params({ mosqueId: Id, noteId: Id });
const paged = z.strictObject(pageQuery);

export const educationRoutes = {
  // For a parent or guardian
  introduceMyself: route({
    method: 'post',
    path: '/v1/me/mosques/{slug}/introduction',
    tag: 'Your children',
    access: 'member',
    summary: 'A code to show the safeguarding lead in person. It lasts a day.',
    params: params({ slug: Slug }),
    responses: { 200: ok(Introduction) },
  }),
  myChildren: route({
    method: 'get',
    path: '/v1/me/children',
    tag: 'Your children',
    access: 'member',
    summary: 'Children you have a verified link to, at every mosque',
    responses: { 200: ok(z.strictObject({ items: z.array(MyChild) })) },
  }),
  myChild: route({
    method: 'get',
    path: '/v1/me/children/{childId}',
    tag: 'Your children',
    access: 'member',
    summary: 'Classes, coming lessons and attendance of one child',
    params: params({ childId: Id }),
    responses: { 200: ok(MyChildRecord) },
  }),
  myChildNotes: route({
    method: 'get',
    path: '/v1/me/children/{childId}/notes',
    tag: 'Your children',
    access: 'member',
    summary: 'What teachers wrote for you about one child, newest first',
    params: params({ childId: Id }),
    query: paged,
    responses: { 200: ok(page(MyChildNote)) },
  }),

  // Classes, for the safeguarding lead
  listClasses: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/classes',
    tag: 'Classes',
    access: 'staff',
    summary: 'Classes and their teachers, newest first',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(StaffClass)) },
  }),
  createClass: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/classes',
    tag: 'Classes',
    access: 'staff',
    summary: 'Start a class and work out its lessons',
    params: mosque,
    headers: IdempotencyHeader,
    body: ClassInput,
    responses: { 201: ok(StaffClass) },
  }),
  getClass: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/classes/{classId}',
    tag: 'Classes',
    access: 'staff',
    summary: 'One class',
    params: klass,
    responses: { 200: ok(StaffClass) },
  }),
  changeClass: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/classes/{classId}',
    tag: 'Classes',
    access: 'staff',
    summary: 'Correct the name or the place. The dates stay.',
    params: klass,
    body: ClassUpdate,
    responses: { 200: ok(StaffClass) },
  }),
  listClassLessons: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/classes/{classId}/lessons',
    tag: 'Classes',
    access: 'staff',
    summary: 'The lessons of a class',
    params: klass,
    query: LessonQuery,
    responses: { 200: ok(page(Lesson)) },
  }),
  cancelLesson: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/lessons/{lessonId}/cancellation',
    tag: 'Classes',
    access: 'staff',
    summary: 'Cancel one coming lesson. Guardians see it on their page and get no message.',
    params: lesson,
    responses: { 200: ok(Lesson) },
  }),
  listTeachers: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teachers',
    tag: 'Classes',
    access: 'staff',
    summary: 'People who hold the teacher role now',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(z.strictObject({ id: Id, name: z.string() }))) },
  }),
  assignTeacher: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/classes/{classId}/teachers',
    tag: 'Classes',
    access: 'staff',
    summary: 'Give a class to a teacher until a date',
    params: klass,
    body: TeacherAssignment,
    responses: { 201: ok(StaffClass) },
  }),
  endTeacher: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/classes/{classId}/teachers/{assignmentId}/end',
    tag: 'Classes',
    access: 'staff',
    summary: 'End an assignment now. The teacher loses the class and its children at once.',
    params: params({ mosqueId: Id, classId: Id, assignmentId: Id }),
    responses: { 200: ok(StaffClass) },
  }),

  // Children, for the safeguarding lead
  listClassChildren: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/classes/{classId}/children',
    tag: 'Children',
    access: 'staff',
    summary: 'The children of one class. No list of all children exists.',
    params: klass,
    query: z.strictObject({ ...pageQuery, past: flag('Those who left this class.') }),
    responses: { 200: ok(page(ClassChild)) },
  }),
  addChild: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/classes/{classId}/children',
    tag: 'Children',
    access: 'staff',
    summary: 'Add a child to a class',
    params: klass,
    headers: IdempotencyHeader,
    body: ChildInput,
    responses: { 201: ok(StaffChild) },
  }),
  getChild: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/children/{childId}',
    tag: 'Children',
    access: 'staff',
    summary: 'One child: classes and guardians',
    params: child,
    responses: { 200: ok(StaffChild) },
  }),
  changeChild: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/children/{childId}',
    tag: 'Children',
    access: 'staff',
    summary: 'Correct the name or who may collect the child',
    params: child,
    body: ChildInput,
    responses: { 200: ok(StaffChild) },
  }),
  placeChild: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/children/{childId}/placement',
    tag: 'Children',
    access: 'staff',
    summary: 'Move a child, add a second class, or end a place. The old teacher loses access.',
    params: child,
    body: ChildPlacement,
    responses: { 200: ok(StaffChild) },
  }),
  findIntroduction: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/introductions/search',
    tag: 'Children',
    access: 'staff',
    summary: 'The name on the account behind a code',
    params: mosque,
    body: z.strictObject({ code: Code }).meta({ id: 'IntroductionSearch' }),
    responses: { 200: ok(z.strictObject({ name: z.string() })) },
  }),
  addGuardian: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/children/{childId}/guardians',
    tag: 'Children',
    access: 'staff',
    summary: 'Link an account to a child after checking papers in person',
    params: child,
    body: GuardianInput,
    responses: { 201: ok(StaffChild) },
  }),
  renewGuardian: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/renewal',
    tag: 'Children',
    access: 'staff',
    summary: 'Replace a link after checking again',
    params: link,
    body: GuardianRenewal,
    responses: { 200: ok(StaffChild) },
  }),
  endGuardian: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/children/{childId}/guardians/{linkId}/end',
    tag: 'Children',
    access: 'staff',
    summary: 'End a link now. The account loses the records of this child at once.',
    params: link,
    responses: { 200: ok(StaffChild) },
  }),
  listChildNotes: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/children/{childId}/notes',
    tag: 'Children',
    access: 'staff',
    summary: 'Every note about one child, newest first',
    params: child,
    query: paged,
    responses: { 200: ok(page(StaffNote)) },
  }),
  withdrawNote: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/notes/{noteId}/withdrawal',
    tag: 'Children',
    access: 'staff',
    summary: 'Take a note away from guardians. The staff who could read it still can.',
    params: note,
    responses: { 200: ok(StaffNote) },
  }),

  // For a teacher
  listMyClasses: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teaching/classes',
    tag: 'Teaching',
    access: 'staff',
    summary: 'The classes you teach now',
    params: mosque,
    query: paged,
    responses: { 200: ok(page(TaughtClass)) },
  }),
  listMyLessons: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teaching/classes/{classId}/lessons',
    tag: 'Teaching',
    access: 'staff',
    summary: 'The lessons of a class you teach',
    params: klass,
    query: LessonQuery,
    responses: { 200: ok(page(Lesson)) },
  }),
  getRegister: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teaching/lessons/{lessonId}/register',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Who is in the class and what was marked',
    params: lesson,
    responses: { 200: ok(Register) },
  }),
  saveRegister: route({
    method: 'put',
    path: '/v1/mosques/{mosqueId}/teaching/lessons/{lessonId}/register',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Mark children. Those you leave out keep the mark they have.',
    params: lesson,
    body: RegisterInput,
    responses: { 200: ok(Register) },
  }),
  getTaughtChild: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Who may collect a child, who to call, and attendance in this class',
    params: taught,
    responses: { 200: ok(TaughtChild) },
  }),
  listTaughtNotes: route({
    method: 'get',
    path: '/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}/notes',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Notes about a child in this class, newest first',
    params: taught,
    query: paged,
    responses: { 200: ok(page(StaffNote)) },
  }),
  writeNote: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}/notes',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Write a note, for guardians or for teachers only',
    params: taught,
    headers: IdempotencyHeader,
    body: NoteInput,
    responses: { 201: ok(StaffNote) },
  }),
  withdrawMyNote: route({
    method: 'post',
    path: '/v1/mosques/{mosqueId}/teaching/notes/{noteId}/withdrawal',
    tag: 'Teaching',
    access: 'staff',
    summary: 'Take back a note you wrote',
    params: note,
    responses: { 200: ok(StaffNote) },
  }),
};
