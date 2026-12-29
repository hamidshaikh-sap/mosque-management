import {
  applyDecorators,
  createParamDecorator,
  HttpCode,
  RequestMapping,
  RequestMethod,
  type ExecutionContext,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Route } from '@mosque/contracts';

type Out<T> = T extends z.ZodType ? z.output<T> : undefined;
export interface InputOf<R extends Route> {
  params: Out<R['params']>;
  query: Out<R['query']>;
  headers: Out<R['headers']>;
  body: Out<R['body']>;
}

/** Fastify writes `:slug` where OpenAPI writes `{slug}`. */
export const fastifyPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1');

const METHODS = {
  get: RequestMethod.GET,
  post: RequestMethod.POST,
  put: RequestMethod.PUT,
  patch: RequestMethod.PATCH,
  delete: RequestMethod.DELETE,
} as const;

/** Serve one route from the contract. Method, path and success status all come from there. */
export function Endpoint(route: Route): MethodDecorator {
  const status = Number(Object.keys(route.responses).find((s) => s.startsWith('2')) ?? 200);
  return applyDecorators(
    RequestMapping({ method: METHODS[route.method], path: fastifyPath(route.path) }),
    HttpCode(status),
  );
}

export function parseInput(route: Route, request: FastifyRequest): InputOf<Route> {
  return {
    params: route.params?.parse(request.params),
    query: route.query?.parse(request.query),
    headers: route.headers?.parse(request.headers),
    body: route.body?.parse(request.body),
  };
}

/** The request, parsed by the same schemas that generate the published contract. */
export const Input = createParamDecorator((route: Route, ctx: ExecutionContext) =>
  parseInput(route, ctx.switchToHttp().getRequest<FastifyRequest>()),
);
