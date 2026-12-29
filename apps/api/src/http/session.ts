import type { Telemetry } from '@mosque/telemetry';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AccessError, sha256, type Credential } from '@mosque/db';
import { allRoutes, type Route } from '@mosque/contracts';
import type { Config } from '../config.js';
import { fastifyPath } from './endpoint.js';
import { ApiProblem } from './problem.js';

export type Host = 'public' | 'staff';
declare module 'fastify' {
  interface FastifyRequest {
    /** Its timing record. Holds no address, name or content. */
    trace?: ReturnType<Telemetry['request']>;
    /** Which site this request arrived on. Cookies and grants never cross. */
    site: Host;
  }
}

/** `__Host-` makes the browser refuse the cookie on any other host or path. */
export const cookieName = (host: Host) => `__Host-${host}`;
export const LOGIN_COOKIE = '__Host-login';
export const COOKIE = { path: '/', secure: true, httpOnly: true, sameSite: 'lax' } as const;

export const originOf = (config: Config, host: Host) =>
  host === 'staff' ? config.STAFF_ORIGIN : config.PUBLIC_ORIGIN;

export function hostOf(config: Config, request: FastifyRequest): Host {
  const name = request.host.toLowerCase();
  if (name === new URL(config.STAFF_ORIGIN).host) return 'staff';
  if (name === new URL(config.PUBLIC_ORIGIN).host) return 'public';
  throw new ApiProblem(421, 'wrong_host', 'This address is not served here.');
}

/** Bound to one session and useless without its cookie. */
export const csrfToken = (session: string) => sha256(`csrf:${session}`);

export const sessionToken = (request: FastifyRequest): string | null =>
  request.cookies[cookieName(request.site)] ?? null;

export const Cred = createParamDecorator((_: unknown, ctx: ExecutionContext): Credential => {
  const request = ctx.switchToHttp().getRequest<FastifyRequest>();
  return { token: sessionToken(request), host: request.site, requestId: request.id };
});

const byKey = new Map<string, Route>(
  allRoutes.map((r) => [`${r.method.toUpperCase()} ${fastifyPath(r.path)}`, r]),
);
/** HEAD follows the rules of GET, because it runs the same handler. */
export const routeFor = (request: FastifyRequest): Route | undefined =>
  byKey.get(
    `${request.method === 'HEAD' ? 'GET' : request.method} ${request.routeOptions.url ?? ''}`,
  );

/**
 * Runs before every handler. A signed-in write must come from our own page
 * (Origin) and prove it could read our own response (CSRF token).
 */
export function guardRequest(config: Config, request: FastifyRequest, reply: FastifyReply) {
  const route = routeFor(request);
  if (!route) {
    // A handler that the contract does not list has no access rule, so nobody may reach it.
    if (request.routeOptions.url?.startsWith('/v1/'))
      throw new ApiProblem(404, 'not_found', 'There is nothing at this address.');
    return;
  }
  if (route.access === 'staff' && request.site !== 'staff')
    throw new ApiProblem(404, 'not_found', 'There is nothing at this address.');
  if ((route.access === 'member' || route.access === 'provider') && request.site !== 'public')
    throw new ApiProblem(404, 'not_found', 'There is nothing at this address.');
  if (route.access !== 'public') void reply.header('cache-control', 'no-store');
  const signedIn =
    route.access === 'session' || route.access === 'staff' || route.access === 'member';
  if (!signedIn) return;
  const token = sessionToken(request);
  if (!token) throw new AccessError('unauthenticated');
  if (route.method === 'get') return;
  if (request.headers.origin !== originOf(config, request.site))
    throw new ApiProblem(403, 'wrong_origin', 'This request came from another site.');
  if (request.headers['x-csrf-token'] !== csrfToken(token))
    throw new ApiProblem(403, 'csrf', 'This page is out of date. Reload it and try again.');
}
