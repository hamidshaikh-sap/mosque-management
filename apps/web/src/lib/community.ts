'use client';
import { useEffect, useState } from 'react';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import type { Language } from '@/i18n/names';
import type { T } from './format';
import { api, ask, type Shape } from './staff-api';

export type EventDate = Shape<'EventDate'>;
export type Booking = Shape<'Booking'>;
export type MyShift = Shape<'MyShift'>;
export type MyAppointment = Shape<'MyAppointment'>;
export type MessageChoice = Shape<'MessageChoice'>;

/** Everything about the signed-in visitor starts with this word. */
export const MINE = ['mine'];
export const eventsKey = (slug: string) => ['events', slug];

const cursor = (from: string) => (from ? { cursor: from } : {});
const paged = {
  initialPageParam: '',
  getNextPageParam: (last: { nextCursor: string | null }) => last.nextCursor,
};
/** Places change while a page is open, so it looks again every minute. */
const fresh = { staleTime: 30_000, refetchInterval: 60_000 };

type Dates = { items: EventDate[]; nextCursor: string | null };
export const eventsQuery = (slug: string, language: Language, first: Dates, drawnAt: number) =>
  infiniteQueryOptions({
    queryKey: [...eventsKey(slug), 'list', language],
    queryFn: ({ pageParam }): Promise<Dates> =>
      ask(
        api.GET('/v1/public/mosques/{slug}/events', {
          params: { path: { slug }, query: { language, limit: 20, ...cursor(pageParam) } },
          credentials: 'omit',
        }),
      ),
    initialData: { pages: [first], pageParams: [''] },
    initialDataUpdatedAt: drawnAt,
    ...paged,
    ...fresh,
  });

export const eventDateQuery = (
  slug: string,
  language: Language,
  first: EventDate,
  drawnAt: number,
) =>
  queryOptions({
    queryKey: [...eventsKey(slug), first.id, language],
    queryFn: () =>
      ask(
        api.GET('/v1/public/mosques/{slug}/events/{dateId}', {
          params: { path: { slug, dateId: first.id }, query: { language } },
          credentials: 'omit',
        }),
      ),
    initialData: first,
    initialDataUpdatedAt: drawnAt,
    ...fresh,
  });

/** Your newest booking for one date, whatever became of it. */
export const ownBookingQuery = (dateId: string, language: Language) =>
  queryOptions({
    queryKey: [...MINE, 'bookings', dateId, language],
    queryFn: async () => {
      const found = await ask(
        api.GET('/v1/me/bookings', { params: { query: { dateId, language, limit: 1 } } }),
      );
      return found.items[0] ?? null;
    },
    refetchInterval: fresh.refetchInterval,
  });

export const myBookingsQuery = (language: Language) =>
  infiniteQueryOptions({
    queryKey: [...MINE, 'bookings', 'all', language],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/me/bookings', {
          params: { query: { language, limit: 20, ...cursor(pageParam) } },
        }),
      ),
    ...paged,
  });

export const myShiftsQuery = infiniteQueryOptions({
  queryKey: [...MINE, 'shifts'],
  queryFn: ({ pageParam }) =>
    ask(api.GET('/v1/me/shifts', { params: { query: { limit: 20, ...cursor(pageParam) } } })),
  ...paged,
});

export const openShiftsQuery = (slug: string) =>
  infiniteQueryOptions({
    queryKey: [...MINE, 'shifts', 'at', slug],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/me/mosques/{slug}/shifts', {
          params: { path: { slug }, query: { limit: 20, ...cursor(pageParam) } },
        }),
      ),
    ...paged,
  });

export const myAppointmentsQuery = infiniteQueryOptions({
  queryKey: [...MINE, 'appointments'],
  queryFn: ({ pageParam }) =>
    ask(api.GET('/v1/me/appointments', { params: { query: { limit: 20, ...cursor(pageParam) } } })),
  ...paged,
});

export const openTimesQuery = (slug: string, kind: Shape<'AppointmentKind'>) =>
  infiniteQueryOptions({
    queryKey: [...MINE, 'appointments', 'free', slug, kind],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/me/mosques/{slug}/appointment-times', {
          params: { path: { slug }, query: { kind, limit: 20, ...cursor(pageParam) } },
        }),
      ),
    ...paged,
    ...fresh,
  });

export const messagesQuery = (slug: string | null) =>
  queryOptions({
    queryKey: [...MINE, 'messages', slug],
    queryFn: () => ask(api.GET('/v1/me/messages', { params: { query: slug ? { slug } : {} } })),
  });
export const chooseMessages = (body: Shape<'MessageChoiceUpdate'>) =>
  ask(api.PUT('/v1/me/messages', { body }));

/** This moment, first as the server drew the page, if it did, and then by the visitor's own clock. */
export function useNow(drawnAt?: number): number {
  const [now, setNow] = useState(() => drawnAt ?? Date.now());
  useEffect(() => {
    const look = () => setNow(Date.now());
    look();
    const timer = setInterval(look, 10_000);
    // A phone that was asleep must not show the time from before for a few seconds more.
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  return now;
}

/** What a visitor needs to know about places before opening an event. */
export function placesText(t: T, date: EventDate): string {
  if (date.cancelled) return t('events.cancelled');
  if (!date.booking) return t('events.noBooking');
  const { left } = date.booking;
  return left > 0 ? t('events.places', { count: left }) : t('events.full');
}
