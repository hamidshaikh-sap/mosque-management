import { ApiProblem } from '../http/problem.js';

const isUnique = (error: unknown): boolean => {
  for (let e = error; e instanceof Error; e = e.cause)
    if ((e as { code?: unknown }).code === '23505') return true;
  return false;
};

/** Turn a unique-constraint failure into an answer a person can act on. */
export async function uniqueAs<T>(code: string, detail: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isUnique(error)) throw new ApiProblem(409, code, detail);
    throw error;
  }
}

/** Opaque page cursors. A changed cursor is refused, not guessed at. */
export const encodeCursor = (value: string) => Buffer.from(value).toString('base64url');
export function decodeCursor(value: string | undefined, shape: RegExp): string | null {
  if (!value) return null;
  const text = Buffer.from(value, 'base64url').toString('utf8');
  if (!shape.test(text))
    throw new ApiProblem(
      400,
      'bad_cursor',
      'This page link is not valid. Start from the first page.',
    );
  return text;
}
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** One more row than asked for tells us whether another page exists. */
export function pageOf<T extends { id: string }>(
  rows: T[],
  limit: number,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor(last.id) : null };
}
