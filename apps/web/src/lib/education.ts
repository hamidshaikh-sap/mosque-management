'use client';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { MINE } from './community';
import { api, ask } from './staff-api';

/** What a parent or guardian reads. A link that ends closes it on the next request. */
export const myChildrenQuery = queryOptions({
  queryKey: [...MINE, 'children'],
  queryFn: () => ask(api.GET('/v1/me/children')),
});
export const myChildQuery = (childId: string) =>
  queryOptions({
    queryKey: [...MINE, 'children', childId],
    queryFn: () => ask(api.GET('/v1/me/children/{childId}', { params: { path: { childId } } })),
  });
export const myChildNotesQuery = (childId: string) =>
  infiniteQueryOptions({
    queryKey: [...MINE, 'children', childId, 'notes'],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/me/children/{childId}/notes', {
          params: {
            path: { childId },
            query: { limit: 20, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
  });
