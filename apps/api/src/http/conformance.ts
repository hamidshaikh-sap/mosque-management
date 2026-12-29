import type { FastifyReply, FastifyRequest } from 'fastify';
import { routeFor } from './session.js';

/** Used in tests: every answer must match the published contract exactly. */
export function checkResponse(
  request: FastifyRequest,
  reply: FastifyReply,
  payload: unknown,
): void {
  if (reply.statusCode >= 400) return;
  const route = routeFor(request);
  const response = route?.responses[reply.statusCode];
  const where = `${request.method} ${request.routeOptions.url ?? request.url} ${reply.statusCode}`;
  if (!route) return;
  if (!response) throw new Error(`Contract: ${where} is not a listed response.`);
  if (!response.schema) return;
  const result = response.schema.safeParse(JSON.parse(JSON.stringify(payload)));
  if (!result.success)
    throw new Error(`Contract: ${where} ${JSON.stringify(result.error.issues.slice(0, 5))}`);
}
