'use client';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { localDateAt, UK_ZONE } from '@mosque/domain';
import { api, ask, type Shape } from './staff-api';
import { lastDateBefore, shortDate } from './staff-time';

export type StaffClass = Shape<'StaffClass'>;
export type StaffChild = Shape<'StaffChild'>;
export type Lesson = Shape<'Lesson'>;
export type Mark = Shape<'AttendanceMark'>;

export const MARK: Record<Mark, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  excused: 'Away with a reason',
};
export const RELATION: Record<Shape<'GuardianRelation'>, string> = {
  parent: 'Parent',
  legal_guardian: 'Legal guardian',
  carer: 'Carer',
};
export const PROOF: Record<Shape<'GuardianProof'>, string> = {
  birth_record: 'Birth certificate or adoption paper',
  court_order: 'Court order',
  council_letter: 'Letter from the council',
  other: 'Something else',
};
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

type Times = Pick<StaffClass, 'weekdays' | 'time' | 'minutes' | 'firstDate' | 'lastDate' | 'place'>;
/** Mon and Wed */
export const daysText = (weekdays: readonly number[]) =>
  new Intl.ListFormat('en-GB').format(weekdays.map((d) => DAYS[d - 1] ?? ''));
/** Mon and Wed at 17:00, 90 minutes, Room 1 */
export const timesText = (c: Times) =>
  `${daysText(c.weekdays)} at ${c.time}, ${c.minutes} minutes, ${c.place}`;
export const termText = (c: Times) => `${shortDate(c.firstDate)} to ${shortDate(c.lastDate)}`;
export const lastDayText = (until: string) => shortDate(lastDateBefore(until));
export const dayOf = (instant: string) => shortDate(localDateAt(Date.parse(instant), UK_ZONE));

/** Classes, children, links and notes change together, so one key covers them. */
export const educationKey = (mosqueId: string) => ['education', mosqueId];
const paged = {
  initialPageParam: '',
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
};
const from = (cursor: string) => ({ limit: 50, ...(cursor ? { cursor } : {}) });
const yes = (value: boolean) => (value ? 'true' : 'false');

// For the safeguarding lead
export const classesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'classes'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/classes', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const classQuery = (mosqueId: string, classId: string) =>
  queryOptions({
    queryKey: [...educationKey(mosqueId), 'class', classId],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/classes/{classId}', {
          params: { path: { mosqueId, classId } },
        }),
      ),
  });
export const classLessonsQuery = (mosqueId: string, classId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'lessons', classId],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/classes/{classId}/lessons', {
          params: { path: { mosqueId, classId }, query: { ...from(pageParam), limit: 10 } },
        }),
      ),
    ...paged,
  });
export const teachersQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'teachers'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teachers', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const classChildrenQuery = (mosqueId: string, classId: string, past: boolean) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'children', classId, past],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/classes/{classId}/children', {
          params: {
            path: { mosqueId, classId },
            query: { ...from(pageParam), past: yes(past) },
          },
        }),
      ),
    ...paged,
  });
export const childQuery = (mosqueId: string, childId: string) =>
  queryOptions({
    queryKey: [...educationKey(mosqueId), 'child', childId],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/children/{childId}', {
          params: { path: { mosqueId, childId } },
        }),
      ),
  });
export const childNotesQuery = (mosqueId: string, childId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'notes', childId],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/children/{childId}/notes', {
          params: { path: { mosqueId, childId }, query: { ...from(pageParam), limit: 20 } },
        }),
      ),
    ...paged,
  });

// For a teacher
export const myClassesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'my-classes'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teaching/classes', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const myLessonsQuery = (mosqueId: string, classId: string, past: boolean) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'my-lessons', classId, past],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teaching/classes/{classId}/lessons', {
          params: {
            path: { mosqueId, classId },
            query: { ...from(pageParam), limit: 10, past: yes(past) },
          },
        }),
      ),
    ...paged,
  });
export const registerQuery = (mosqueId: string, lessonId: string) =>
  queryOptions({
    queryKey: [...educationKey(mosqueId), 'register', lessonId],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teaching/lessons/{lessonId}/register', {
          params: { path: { mosqueId, lessonId } },
        }),
      ),
    // It opens an hour before the lesson, perhaps while this page is on the screen.
    refetchInterval: 60_000,
  });
export const taughtChildQuery = (mosqueId: string, classId: string, childId: string) =>
  queryOptions({
    queryKey: [...educationKey(mosqueId), 'taught', classId, childId],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}', {
          params: { path: { mosqueId, classId, childId } },
        }),
      ),
  });
export const taughtNotesQuery = (mosqueId: string, classId: string, childId: string) =>
  infiniteQueryOptions({
    queryKey: [...educationKey(mosqueId), 'taught-notes', classId, childId],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/teaching/classes/{classId}/children/{childId}/notes', {
          params: {
            path: { mosqueId, classId, childId },
            query: { ...from(pageParam), limit: 20 },
          },
        }),
      ),
    ...paged,
  });
