'use client';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { answer, api, ask } from './staff-api';

/** Everything that changes when a timetable changes starts with these two words. */
export const timetableKey = (mosqueId: string) => ['timetable', mosqueId];
export const noticesKey = (mosqueId: string) => ['notices', mosqueId];

export const daysQuery = (mosqueId: string, from: string, count: number) =>
  queryOptions({
    queryKey: [...timetableKey(mosqueId), 'days', from, count],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/days', {
          params: { path: { mosqueId }, query: { from, count } },
        }),
      ),
  });

/** The live day with its version tag, which an approval must send back unchanged. */
export const dayQuery = (mosqueId: string, date: string) =>
  queryOptions({
    queryKey: [...timetableKey(mosqueId), 'day', date],
    queryFn: async () => {
      const { data, etag } = await answer(
        api.GET('/v1/mosques/{mosqueId}/days/{date}', { params: { path: { mosqueId, date } } }),
      );
      return { ...data, etag };
    },
  });

export const draftsQuery = (
  mosqueId: string,
  status: 'submitted' | 'published' | 'rejected' | 'superseded',
) =>
  infiniteQueryOptions({
    queryKey: [...timetableKey(mosqueId), 'drafts', status],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/drafts', {
          params: {
            path: { mosqueId },
            query: { status, limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
  });

export const draftQuery = (mosqueId: string, draftId: string) =>
  queryOptions({
    queryKey: [...timetableKey(mosqueId), 'draft', draftId],
    queryFn: () =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/drafts/{draftId}', {
          params: { path: { mosqueId, draftId } },
        }),
      ),
  });

export const noticesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: noticesKey(mosqueId),
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/notices', {
          params: {
            path: { mosqueId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
  });

/** Events, their dates and who booked them change together. */
export const communityKey = (mosqueId: string) => ['community', mosqueId];
const paged = {
  initialPageParam: '',
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
};
const from = (cursor: string) => ({ limit: 50, ...(cursor ? { cursor } : {}) });

export const staffEventsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...communityKey(mosqueId), 'events'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/events', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const datesQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...communityKey(mosqueId), 'dates'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/event-dates', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });
export const bookingsQuery = (mosqueId: string, dateId: string) =>
  infiniteQueryOptions({
    queryKey: [...communityKey(mosqueId), 'bookings', dateId],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/event-dates/{dateId}/bookings', {
          params: { path: { mosqueId, dateId }, query: from(pageParam) },
        }),
      ),
    refetchInterval: 60_000,
    ...paged,
  });
export const shiftsQuery = (mosqueId: string) =>
  infiniteQueryOptions({
    queryKey: [...communityKey(mosqueId), 'shifts'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/shifts', {
          params: { path: { mosqueId }, query: from(pageParam) },
        }),
      ),
    ...paged,
  });

export const operatorsKey = ['operators'];
export const operatorsQuery = queryOptions({
  queryKey: operatorsKey,
  queryFn: () => ask(api.GET('/v1/network/operators')),
});
