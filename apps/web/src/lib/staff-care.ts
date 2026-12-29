'use client';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { NAMES } from '@/i18n/names';
import { api, ask, type Shape } from './staff-api';
import { daysText } from './staff-education';
import { momentText } from './staff-time';

export type HelpRequest = Shape<'HelpRequest'>;
export type CaseFile = Shape<'CaseFile'>;
export type CaseEntry = Shape<'CaseEntry'>;

export const VOICE: Record<Shape<'CareVoice'>, string> = {
  either: 'Anybody can call',
  woman: 'Wants a woman to call',
  man: 'Wants a man to call',
};
export const ENTRY: Record<Shape<'CareEntryKind'>, string> = {
  spoke: 'Spoke to them',
  no_answer: 'Called, no answer',
  note: 'Note',
};
export const OUTCOME: Record<Shape<'CareOutcome'>, string> = {
  helped: 'We helped',
  referred: 'We showed them another service',
  not_possible: 'We could not help',
  not_reached: 'Nobody could be reached',
};
export const RESULT = {
  stands: 'The answer stands',
  again: 'Somebody should look at it afresh',
} as const;

type Facts = Pick<HelpRequest, 'safe' | 'language' | 'voice'>;
/** Tue and Thu, 10:00 to 12:00. Speaks Urdu. Wants a woman to call. */
export const factsText = ({ safe, language, voice }: Facts) =>
  `${daysText(safe.days)}, ${safe.from} to ${safe.to}. Language: ${NAMES[language]}. ${VOICE[voice]}.`;
export function callText({
  callBy,
  lastCallAt,
  spokeAt,
}: Pick<HelpRequest, 'callBy' | 'lastCallAt' | 'spokeAt'>): string {
  if (spokeAt) return `Spoke to them ${momentText(spokeAt)}`;
  return lastCallAt
    ? `Last call ${momentText(lastCallAt)}. Call again by ${momentText(callBy)}`
    : `Call by ${momentText(callBy)}`;
}
export const lateText = ({ late, spokeAt }: Pick<HelpRequest, 'late' | 'spokeAt'>) =>
  late ? ` · Late${spokeAt ? ': they still wait for an answer' : ''}` : '';

/** After this long without an answer from the service, nobody knows whether a call is safe. */
const STALE_MS = 3 * 60_000;
export const isStale = (loadedAt: number, now: number) => now - loadedAt > STALE_MS;
/**
 * Whether a call is safe at this moment. It follows the clock of the service, because that of the
 * computer may be wrong, and it never guesses from an old page.
 */
export function callIsSafe(
  { at, now: safe, from, until }: CaseFile['safety'],
  loadedAt: number,
  now: number,
): boolean | null {
  if (isStale(loadedAt, now)) return null;
  const moment = Date.parse(at) + Math.max(0, now - loadedAt);
  if (moment >= Date.parse(until)) return null;
  return safe || (from !== null && moment >= Date.parse(from));
}

/** One key for each kind of staff, because one person can be several of them. */
export const careKey = (mosqueId: string) => ['care', mosqueId];
export const casesKey = (mosqueId: string) => [...careKey(mosqueId), 'cases'];
export const caseKey = (mosqueId: string, id: string) => [...careKey(mosqueId), 'case', id];
export const reviewsKey = (mosqueId: string) => [...careKey(mosqueId), 'reviews'];
export const reviewKey = (mosqueId: string, id: string) => [...careKey(mosqueId), 'review', id];
const paged = {
  initialPageParam: '',
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
};
const from = (cursor: string, limit = 20) => ({ limit, ...(cursor ? { cursor } : {}) });
/** Names and numbers leave the memory of the page soon after it closes. */
const brief = { gcTime: 0, refetchInterval: 60_000 };

// For the care lead
export const settingsQuery = (mosqueId: string) =>
  queryOptions({
    queryKey: [...careKey(mosqueId), 'service'],
    queryFn: () =>
      ask(api.GET('/v1/mosques/{mosqueId}/help-service', { params: { path: { mosqueId } } })),
  });
export const requestsQuery = (mosqueId: string, view: 'open' | 'finished') =>
  infiniteQueryOptions({
    queryKey: [...careKey(mosqueId), 'requests', view],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/help-requests', {
          params: { path: { mosqueId }, query: { ...from(pageParam), view } },
        }),
      ),
    ...paged,
    ...brief,
  });
export const caseworkersQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...careKey(mosqueId), 'caseworkers'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/caseworkers', {
          params: { path: { mosqueId }, query: from(pageParam, 100) },
        }),
      ),
    ...paged,
  });

// For the volunteer with the case
export const myCasesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: casesKey(mosqueId),
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/cases', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
    ...brief,
  });
export const myCaseQuery = (mosqueId: string, requestId: string) =>
  queryOptions({
    queryKey: [...caseKey(mosqueId, requestId), 'file'],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/cases/{requestId}', {
          params: { path: { mosqueId, requestId } },
        }),
      ),
    // The safe time begins and ends while the page is open.
    ...brief,
  });
export const caseEntriesQuery = (mosqueId: string, requestId: string) =>
  infiniteQueryOptions({
    queryKey: [...caseKey(mosqueId, requestId), 'entries'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/cases/{requestId}/entries', {
          params: { path: { mosqueId, requestId }, query: from(pageParam) },
        }),
      ),
    ...paged,
    gcTime: 0,
  });

// For the reviewer
export const reviewsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: reviewsKey(mosqueId),
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/reviews', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const reviewedCaseQuery = (mosqueId: string, reviewId: string) =>
  queryOptions({
    queryKey: [...reviewKey(mosqueId, reviewId), 'file'],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/reviews/{reviewId}', {
          params: { path: { mosqueId, reviewId } },
        }),
      ),
    ...brief,
  });
export const reviewEntriesQuery = (mosqueId: string, reviewId: string) =>
  infiniteQueryOptions({
    queryKey: [...reviewKey(mosqueId, reviewId), 'entries'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/reviews/{reviewId}/entries', {
          params: { path: { mosqueId, reviewId }, query: from(pageParam) },
        }),
      ),
    ...paged,
    gcTime: 0,
  });
