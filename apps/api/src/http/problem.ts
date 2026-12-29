import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AccessError, IdempotencyConflict, type AccessCode } from '@mosque/db';

export interface Issue {
  path: string;
  message: string;
  code?: string;
}

/** An expected refusal. `code` is stable for clients; `detail` is shown to people. */
export class ApiProblem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly issues?: Issue[],
  ) {
    super(detail);
    this.name = 'ApiProblem';
  }
}

export const notFound = (what: string) =>
  new ApiProblem(404, 'not_found', `${what} was not found.`);

const ACCESS_STATUS: Record<AccessCode, number> = {
  unauthenticated: 401,
  mfa_required: 403,
  step_up_required: 403,
  forbidden: 403,
  suspended: 403,
  module_disabled: 403,
};

/** PostgreSQL codes that mean "try again shortly", not "your request is wrong". */
const RETRY = new Set(['40001', '40P01', '55P03', '57014', '53300', '57P03']);

const TITLES: Record<number, string> = {
  400: 'Check the request',
  401: 'Sign in needed',
  403: 'Not allowed',
  404: 'Not found',
  409: 'Conflict',
  410: 'Withdrawn',
  412: 'Something changed first',
  413: 'Too large',
  415: 'Unsupported format',
  421: 'Wrong address',
  422: 'Check these details',
  428: 'Version needed',
  429: 'Too many requests',
  503: 'Try again shortly',
};

function databaseCode(error: unknown): string | undefined {
  for (let e = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

export function toProblem(error: unknown): ApiProblem {
  if (error instanceof ApiProblem) return error;
  if (error instanceof AccessError)
    return new ApiProblem(ACCESS_STATUS[error.code], error.code, error.message);
  if (error instanceof IdempotencyConflict)
    return new ApiProblem(409, 'idempotency_conflict', error.message);
  if (error instanceof ZodError) {
    return new ApiProblem(
      400,
      'invalid_request',
      'Some details are missing or not in the right form.',
      error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : (error as { statusCode?: unknown } | null)?.statusCode;
  if (status === 404) return new ApiProblem(404, 'not_found', 'There is nothing at this address.');
  if (status === 413) return new ApiProblem(413, 'too_large', 'This is too large to accept.');
  if (status === 429)
    return new ApiProblem(429, 'rate_limited', 'Too many requests. Wait a minute, then try again.');
  if (typeof status === 'number' && status >= 400 && status < 500)
    return new ApiProblem(status, 'invalid_request', 'The request could not be read.');
  if (
    RETRY.has(databaseCode(error) ?? '') ||
    (error instanceof Error && /timeout exceeded when trying to connect/.test(error.message))
  )
    return new ApiProblem(
      503,
      'busy',
      'The service is busy. Nothing was changed. Try again shortly.',
    );
  return new ApiProblem(
    500,
    'internal',
    'Something failed on our side. Nothing was changed. Give the office this reference.',
  );
}

/** Where it failed. The message goes first: a database error quotes the values it was given. */
export function framesOf(error: Error): string[] {
  const stack = error.stack ?? '';
  const at = error.message ? stack.indexOf(error.message) : -1;
  const frames = at < 0 ? stack : stack.slice(at + error.message.length);
  return frames
    .split('\n')
    .filter((l) => /^\s+at .*:\d+:\d+\)?$/.test(l))
    .slice(0, 12);
}

export function sendProblem(request: FastifyRequest, reply: FastifyReply, error: unknown) {
  const problem = toProblem(error);
  if (problem.status >= 500) {
    // The class, code and stack locate the fault. Query values and request bodies are never logged.
    const e = error instanceof Error ? error : new Error('non-error thrown');
    request.log.error(
      {
        requestId: request.id,
        code: problem.code,
        error: e.name,
        database: databaseCode(error),
        stack: framesOf(e),
      },
      'request failed',
    );
  }
  return reply
    .code(problem.status)
    .header('cache-control', 'no-store')
    .type('application/problem+json')
    .send(
      JSON.stringify({
        type: `urn:mosque-network:problem:${problem.code}`,
        title: TITLES[problem.status] ?? 'Request failed',
        status: problem.status,
        code: problem.code,
        detail: problem.detail,
        requestId: request.id,
        ...(problem.issues ? { issues: problem.issues } : {}),
      }),
    );
}

@Catch()
export class ProblemFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    void sendProblem(http.getRequest<FastifyRequest>(), http.getResponse<FastifyReply>(), error);
  }
}
