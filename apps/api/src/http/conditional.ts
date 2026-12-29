import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** The tag names the exact answer, so any change to what a visitor sees changes the tag. */
const tagOf = (body: unknown) =>
  `"${createHash('sha256').update(JSON.stringify(body)).digest('base64url').slice(0, 32)}"`;

/**
 * Answer a public page. Caches may keep a copy but must ask again before each use, so a
 * correction is never hidden behind an old answer. Unchanged content costs one short reply.
 */
export function conditional<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  body: T,
): T | undefined {
  const etag = tagOf(body);
  void reply.header('etag', etag).header('cache-control', 'public, no-cache');
  const held = (request.headers['if-none-match'] ?? '').split(',').map((t) => t.trim());
  if (held.some((t) => t === '*' || t.replace(/^W\//, '') === etag)) {
    void reply.status(304);
    return undefined;
  }
  return body;
}
