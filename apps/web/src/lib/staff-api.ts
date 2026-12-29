'use client';
import { useRef } from 'react';
import {
  MutationCache,
  QueryCache,
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
} from '@tanstack/react-query';
import createClient from 'openapi-fetch';
import type { components, paths } from '@mosque/contracts';

export type Shape<K extends keyof components['schemas']> = components['schemas'][K];
export type Me = Shape<'Me'>;
export type Permission = Shape<'Permission'>;

/** The service refused, or could not be reached. `detail` is written for people. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly requestId: string | null = null,
    readonly issues: { path: string; message: string }[] = [],
  ) {
    super(detail);
    this.name = 'Refused';
  }
}

/** Proves that a write came from this page. It lives in memory only and changes with each session. */
let csrf = '';
export const api = createClient<paths>({ baseUrl: '' });
api.use({
  onRequest({ request }) {
    if (request.method !== 'GET') request.headers.set('x-csrf-token', csrf);
  },
});

/** The service says that this is not, or is no longer, for this person. */
export const isClosed = (error: unknown) =>
  error instanceof Refused && [401, 403, 404].includes(error.status);
/** What a page may show. Something that closed for this person goes, also when it was loaded before. */
export const shown = <T>(query: { data: T | undefined; error: unknown }): T | undefined =>
  isClosed(query.error) ? undefined : query.data;

type Answer<T> = { data?: T; error?: unknown; response: Response };

export async function answer<T>(call: Promise<Answer<T>>): Promise<{ data: T; etag: string }> {
  let result: Answer<T>;
  try {
    result = await call;
  } catch {
    throw new Refused(0, 'unreachable', 'No answer came back. Check the connection and try again.');
  }
  const { data, error, response } = result;
  if (response.ok && data !== undefined) return { data, etag: response.headers.get('etag') ?? '' };
  const p = (typeof error === 'object' && error !== null ? error : {}) as Partial<Shape<'Problem'>>;
  throw new Refused(
    response.status,
    p.code ?? 'unreadable',
    p.detail ?? 'The service gave an answer this page cannot read. Reload and try again.',
    p.requestId ?? null,
    p.issues ?? [],
  );
}
export const ask = async <T>(call: Promise<Answer<T>>): Promise<T> => (await answer(call)).data;

const ME = ['me'];
/** Null means nobody is signed in. */
async function readMe(): Promise<Me | null> {
  try {
    const me = await ask(api.GET('/v1/me'));
    csrf = me.csrfToken;
    return me;
  } catch (error) {
    csrf = '';
    if (error instanceof Refused && error.status === 401) return null;
    throw error;
  }
}
export const useSession = () => useQuery({ queryKey: ME, queryFn: readMe, staleTime: 60_000 });

export function useMe(): Me {
  const { data } = useSession();
  if (!data) throw new Error('This part of the page needs a signed-in person.');
  return data;
}

/** Asks again only when trying again can help. */
const retry = (count: number, error: unknown) =>
  count < 2 && error instanceof Refused && (error.status === 0 || error.status === 503);

export function createQueryClient(): QueryClient {
  const onError = (error: unknown) => {
    if (!(error instanceof Refused)) return;
    // The session ended somewhere else, or this page holds an old token.
    if (error.status === 401 || error.code === 'csrf')
      void client.invalidateQueries({ queryKey: ME });
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry, staleTime: 10_000 }, mutations: { retry: false } },
  });
  return client;
}

/** A write that then refreshes what depends on it. */
export function useWrite<Input, Output>(
  write: (input: Input) => Promise<Output>,
  options: { refresh?: readonly unknown[][]; done?: (output: Output, input: Input) => void } = {},
): UseMutationResult<Output, Error, Input> {
  const client = useQueryClient();
  return useMutation<Output, Error, Input>({
    mutationFn: write,
    onSuccess: async (output, input) => {
      await Promise.all(
        (options.refresh ?? []).map((queryKey) => client.invalidateQueries({ queryKey })),
      );
      options.done?.(output, input);
    },
  });
}

/**
 * One key for one decision. Trying again after a lost answer sends the same key, so the
 * decision happens once. Changing anything makes it a new decision.
 */
export function useDecisionKey() {
  const last = useRef({ of: '', key: '' });
  return (body: unknown): string => {
    const of = JSON.stringify(body);
    if (last.current.of !== of) last.current = { of, key: crypto.randomUUID() };
    return last.current.key;
  };
}

export const signInLink = (extra: Record<string, string> = {}) =>
  `/v1/auth/login?${new URLSearchParams({ returnTo: location.pathname + location.search, ...extra }).toString()}`;
