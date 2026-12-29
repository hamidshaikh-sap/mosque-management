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
import {
  LogController,
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { Database, UnsafeRole } from '@mosque/db';
import { Payments } from '@mosque/payments';
import { Telemetry } from '@mosque/telemetry';
import { CONFIG, type Config } from './config.js';
import { checkResponse } from './http/conformance.js';
import { HealthController } from './http/health.controller.js';
import { ProblemFilter, sendProblem } from './http/problem.js';
import { guardRequest, hostOf } from './http/session.js';
import { BookingsService } from './participation/bookings.service.js';
import { CommunityController } from './participation/community.controller.js';
import { EventsService } from './content/events.service.js';
import { MessagesService } from './participation/messages.service.js';
import { ShiftsService } from './participation/shifts.service.js';
import { AssistantController } from './assistant/assistant.controller.js';
import { AssistantService } from './assistant/assistant.service.js';
import { WORDING, wordingFor } from './assistant/wording.js';
import { CareController } from './care/care.controller.js';
import { CasesService } from './care/cases.service.js';
import { HelpService } from './care/help.service.js';
import { ReviewsService } from './care/reviews.service.js';
import { BookService } from './finance/book.service.js';
import { ClaimsService } from './finance/claims.service.js';
import { FinanceController } from './finance/finance.controller.js';
import { GivingService } from './finance/giving.service.js';
import { SetupService } from './finance/setup.service.js';
import { StatementsService } from './finance/statements.service.js';
import { ChildrenService } from './education/children.service.js';
import { ClassesService } from './education/classes.service.js';
import { EducationController } from './education/education.controller.js';
import { GuardiansService } from './education/guardians.service.js';
import { TeachingService } from './education/teaching.service.js';
import { AppointmentsService } from './facilities/appointments.service.js';
import { EquipmentService } from './facilities/equipment.service.js';
import { OperationsController } from './facilities/operations.controller.js';
import { ReportService } from './facilities/report.service.js';
import { RoomsService } from './facilities/rooms.service.js';
import { IdentityController } from './identity/identity.controller.js';
import { IdentityService } from './identity/identity.service.js';
import { OidcProvider } from './identity/oidc.js';
import { ContentController } from './content/content.controller.js';
import { ContentService } from './content/content.service.js';
import { PublicController } from './public/public.controller.js';
import { PublicService } from './public/public.service.js';
import { AccessService } from './registry/access.service.js';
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
      controllers: [
        HealthController,
        PublicController,
        IdentityController,
        RegistryController,
        WorshipController,
        ContentController,
        CommunityController,
        OperationsController,
        EducationController,
        CareController,
        FinanceController,
        AssistantController,
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: Database, useValue: database },
        { provide: Payments, useValue: new Payments(config) },
        { provide: WORDING, useValue: wordingFor(config.ASSISTANT_WORDING) },
        OidcProvider,
        IdentityService,
        AccessService,
        NetworkService,
        SiteService,
        WorshipService,
        ContentService,
        EventsService,
        BookingsService,
        ShiftsService,
        MessagesService,
        AppointmentsService,
        ClassesService,
        ChildrenService,
        TeachingService,
        GuardiansService,
        HelpService,
        CasesService,
        ReviewsService,
        GivingService,
        SetupService,
        BookService,
        ClaimsService,
        StatementsService,
        RoomsService,
        EquipmentService,
        ReportService,
        PublicService,
        AssistantService,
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
  telemetry?: Telemetry;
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
    // A malformed address never reaches the filter below, so answer it in the same form here.
    frameworkErrors: (error: Error, request: FastifyRequest, reply: FastifyReply) =>
      void sendProblem(request, reply, error),
    logger: {
      level: config.LOG_LEVEL,
      base: { service: 'api' },
      serializers: { req: () => ({}), err: (e) => ({ type: e.name, message: '', stack: '' }) },
      ...(options.logStream ? { stream: options.logStream } : {}),
    },
  });
  const server = adapter.getInstance<FastifyInstance>();
  const telemetry = options.telemetry ?? new Telemetry('api', { traceShare: 0 });
  const database = new Database({
    url: config.DATABASE_API_URL,
    publicUrl: config.DATABASE_PUBLIC_URL,
    onError: (e) => server.log.warn({ error: e.name }, 'database connection lost'),
    timed: (door, work) => telemetry.time('db.transaction.duration', { door }, work),
    ...(options.now ? { now: options.now } : {}),
  });

  await server.register(cookie);
  await server.register(rateLimit, {
    // Many phones in one mosque share an address, so public pages get a high ceiling.
    max: (request) => LIMITS[kindOf(request)],
    timeWindow: (request) => (kindOf(request) === 'ask' ? 3_600_000 : 60_000),
    keyGenerator: (request) => `${kindOf(request)}:${request.ip}`,
  });
  server.decorateRequest('site', 'public');
  server.decorateRequest('trace');
  server.addHook('onRequest', (request, _reply, done) => {
    request.trace = telemetry.request(request.id);
    request.trace.enter(done);
  });
  server.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id).header('x-content-type-options', 'nosniff');
    if (request.url.startsWith('/healthz') || request.url.startsWith('/readyz')) return;
    request.site = hostOf(config, request);
    guardRequest(config, request, reply);
  });
  server.addHook('onClose', () => telemetry.stop());
  if (options.strictResponses) {
    server.addHook('preSerialization', async (request, reply, payload) => {
      checkResponse(request, reply, payload);
      return payload;
    });
  }
  server.addHook('onResponse', async (request, reply) => {
    // The route pattern, never the address: addresses can carry sign-in codes and search text.
    const labels = {
      method: request.method,
      route: request.routeOptions.url ?? 'none',
      status: reply.statusCode,
    };
    request.trace?.end(labels, reply.elapsedTime / 1000);
    request.log.info(
      {
        requestId: request.id,
        ...labels,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.with(config, database),
    adapter,
    // The payment company signs the exact bytes, so they are kept until the answer is sent.
    { logger: new PinoBridge(server.log), bodyParser: true, rawBody: true },
  );
  app.useGlobalFilters(new ProblemFilter());
  app.enableShutdownHooks();
  await app.init();
  await server.ready();
  // Never start on a database login that could see past the row rules. A database that is only
  // away for a moment is different: `/readyz` reports that until it is back.
  await database.ping().catch(async (e: unknown) => {
    if (!(e instanceof UnsafeRole)) return;
    await app.close();
    throw e;
  });
  return app;
}

/** The matched route, never the address: one route can be spelled in many ways. */
const LIMITS = { auth: 60, ask: 20, help: 30, gift: 60, assistant: 120, all: 6000 } as const;
const HELP = '/v1/public/mosques/:slug/help';
const GIFTS = '/v1/public/mosques/:slug/gifts';
const ASSISTANT = '/v1/public/mosques/:slug/assistant';
function kindOf(request: FastifyRequest): keyof typeof LIMITS {
  const url = request.routeOptions.url ?? '';
  if (url.startsWith('/v1/auth/')) return 'auth';
  // Each one asks the payment company for a page, or looks for a reference.
  if (url.startsWith(GIFTS)) return 'gift';
  // Each question reads several published copies, so one address may ask about two a second.
  if (url === ASSISTANT) return 'assistant';
  if (request.method !== 'POST' || !url.startsWith(HELP)) return 'all';
  // Neither needs an account. New requests count by the hour, or one address could fill every
  // place on the form within minutes.
  return url === HELP ? 'ask' : 'help';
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
