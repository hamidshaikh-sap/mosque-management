import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import {
  Module,
  type DynamicModule,
  type LoggerService,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { Database } from '@mosque/db';
import { CONFIG, type Config } from './config.js';
import { checkResponse } from './http/conformance.js';
import { HealthController } from './http/health.controller.js';
import { ProblemFilter } from './http/problem.js';
import { guardRequest, hostOf } from './http/session.js';
import { IdentityController } from './identity/identity.controller.js';
import { IdentityService } from './identity/identity.service.js';
import { OidcProvider } from './identity/oidc.js';
import { NetworkService } from './registry/network.service.js';
import { RegistryController } from './registry/registry.controller.js';
import { SiteService } from './registry/site.service.js';
import { WorshipController } from './worship/worship.controller.js';
import { WorshipService } from './worship/worship.service.js';

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(private readonly database: Database) {}
  onApplicationShutdown() {
    return this.database.close();
  }
  static with(config: Config, database: Database): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, IdentityController, RegistryController, WorshipController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: Database, useValue: database },
        OidcProvider,
        IdentityService,
        NetworkService,
        SiteService,
        WorshipService,
      ],
    };
  }
}

export interface AppOptions {
  now?: () => Date;
  /** Fail any response that differs from the contract. On in tests. */
  strictResponses?: boolean;
  /** Where log lines go. Standard output unless a test captures them. */
  logStream?: { write(line: string): void };
}

export async function createApp(
  config: Config,
  options: AppOptions = {},
): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    trustProxy: config.TRUST_PROXY.length ? config.TRUST_PROXY : false,
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    logController: new LogController({ disableRequestLogging: true }),
    logger: {
      level: config.LOG_LEVEL,
      base: { service: 'api' },
      serializers: { req: () => ({}), err: (e) => ({ type: e.name, message: '', stack: '' }) },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
  });
  const server = adapter.getInstance<FastifyInstance>();
  const database = new Database({
    url: config.DATABASE_API_URL,
    publicUrl: config.DATABASE_PUBLIC_URL,
    onError: (e) => server.log.warn({ error: e.name }, 'database connection lost'),
    ...(options.now ? { now: options.now } : {}),
  });

  await server.register(cookie);
  await server.register(rateLimit, {
    // Many phones in one mosque share an address, so public pages get a high ceiling.
    max: (request) => (request.url.startsWith('/v1/auth/') ? 60 : 6000),
    timeWindow: '1 minute',
    keyGenerator: (request) =>
      `${request.url.startsWith('/v1/auth/') ? 'auth' : 'all'}:${request.ip}`,
  });
  server.decorateRequest('site', 'public');
  server.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id).header('x-content-type-options', 'nosniff');
    if (request.url.startsWith('/healthz') || request.url.startsWith('/readyz')) return;
    request.site = hostOf(config, request);
    guardRequest(config, request, reply);
  });
  if (options.strictResponses) {
    server.addHook('preSerialization', async (request, reply, payload) => {
      checkResponse(request, reply, payload);
      return payload;
    });
  }
  server.addHook('onResponse', async (request, reply) => {
    // The route pattern, never the address: addresses can carry sign-in codes and search text.
    request.log.info(
      {
        requestId: request.id,
        method: request.method,
        route: request.routeOptions.url ?? 'none',
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.with(config, database),
    adapter,
    { logger: new PinoBridge(server.log), bodyParser: true },
  );
  app.useGlobalFilters(new ProblemFilter());
  app.enableShutdownHooks();
  await app.init();
  await server.ready();
  return app;
}

/** Framework messages in the same structured log. */
class PinoBridge implements LoggerService {
  constructor(private readonly out: FastifyBaseLogger) {}
  log(message: unknown) {
    this.out.debug({ nest: true }, String(message));
  }
  warn(message: unknown) {
    this.out.warn({ nest: true }, String(message));
  }
  error(message: unknown) {
    this.out.error({ nest: true }, message instanceof Error ? message.name : String(message));
  }
}
