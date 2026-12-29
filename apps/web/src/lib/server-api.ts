import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import createClient from 'openapi-fetch';
import type { components, paths } from '@mosque/contracts';
import { addDays, localDateAt } from '@mosque/domain';
import type { Language } from '@/i18n/names';
import { OUTCOMES, type DayCheck } from './live-days';
import { settings } from './settings';

export type PublicSite = components['schemas']['PublicSite'];
export type EventDate = components['schemas']['EventDate'];
export type PublicNotice = components['schemas']['PublicNotice'];

/** The API reached over the internal network, asked on behalf of this visitor. */
const api = cache(async () => {
  const from = (await headers()).get('x-forwarded-for');
  return createClient<paths>({
    baseUrl: settings().API_INTERNAL_URL,
    cache: 'no-store',
    headers: {
      'x-forwarded-host': new URL(settings().PUBLIC_ORIGIN).host,
      ...(from ? { 'x-forwarded-for': from } : {}),
    },
    fetch: (request) => fetch(request, { signal: AbortSignal.timeout(8000) }),
  });
});

/** The API's clock, so a page and its times never come from two different clocks. */
function timeOf(response: Response): number {
  const time = Date.parse(response.headers.get('date') ?? '');
  if (Number.isNaN(time)) throw new Error('The API sent no time');
  return time;
}

export const loadSite = cache(async (slug: string) => {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}', {
    params: { path: { slug } },
  });
  // A malformed name (400) is as absent as an unknown one.
  if (response.status === 404 || response.status === 400) notFound();
  if (!data) throw new Error(`The API answered ${response.status}`);
  return { site: data, now: timeOf(response) };
});

export async function loadDay(slug: string, date: string): Promise<DayCheck> {
  const { data, error, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/days/{date}', { params: { path: { slug, date } } });
  const serverTime = timeOf(response);
  const seen = { date, serverTime, wall: serverTime, mono: null };
  if (data) return { ...seen, outcome: 'day', doc: data, etag: response.headers.get('etag') };
  const outcome = OUTCOMES[(error as { code?: string } | undefined)?.code ?? ''];
  if (!outcome) throw new Error(`The API answered ${response.status}`);
  return { ...seen, outcome, doc: null, etag: null };
}

/** Today and tomorrow at the mosque. */
export async function loadLive(slug: string) {
  const { site, now } = await loadSite(slug);
  const today = localDateAt(now, site.zone);
  const checks = await Promise.all([today, addDays(today, 1)].map((date) => loadDay(slug, date)));
  return { site, now, checks };
}

export async function loadNotices(slug: string, language: Language) {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/notices', {
    params: { path: { slug }, query: { language } },
  });
  if (!data) throw new Error(`The API answered ${response.status}`);
  return data.items;
}

/** Coming dates, or null where the mosque has not switched the service on. */
export async function loadEvents(site: PublicSite, language: Language) {
  if (!site.services.includes('community')) return null;
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/events', {
    params: { path: { slug: site.slug }, query: { language, limit: 20 } },
  });
  if (!data) throw new Error(`The API answered ${response.status}`);
  return data;
}

export const loadEventDate = cache(async (slug: string, dateId: string, language: Language) => {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/events/{dateId}', {
    params: { path: { slug, dateId }, query: { language } },
  });
  if (response.status === 404 || response.status === 400) notFound();
  if (!data) throw new Error(`The API answered ${response.status}`);
  return data;
});

/** Hours and number of private help, or null while nobody has written them down. */
export async function loadHelp(slug: string) {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/help', { params: { path: { slug } } });
  if (response.status === 404) return null;
  if (!data) throw new Error(`The API answered ${response.status}`);
  return data;
}

/** What can be given to now. */
export async function loadGiving(slug: string) {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques/{slug}/giving', { params: { path: { slug } } });
  if (response.status === 404) notFound();
  if (!data) throw new Error(`The API answered ${response.status}`);
  return data;
}

export async function findMosques(query: {
  q?: string;
  womensSpace?: 'yes';
  stepFreeAccess?: 'yes';
  cursor?: string;
}) {
  const { data, response } = await (
    await api()
  ).GET('/v1/public/mosques', {
    params: { query: { ...query, limit: 20 } },
  });
  if (!data) throw new Error(`The API answered ${response.status}`);
  return { ...data, now: timeOf(response) };
}
