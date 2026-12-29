import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { InjectOptions } from 'fastify';
import {
  createTestDatabase,
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertSession,
  siteOf,
  type TestDatabase,
} from '@mosque/db/testing';
import { ROLES, type Role } from '@mosque/domain';
import type { Telemetry } from '@mosque/telemetry';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { csrfToken } from '../src/http/session.js';

export const PUBLIC = 'http://localhost:3000';
export const STAFF = 'http://staff.localhost:3000';
export { IDS };
export type SiteKey = 'a1' | 'a2' | 'b1';

export interface CallOptions {
  /** Session token. `null` sends no cookie. */
  as?: string | null;
  host?: 'public' | 'staff';
  body?: unknown;
  headers?: Record<string, string>;
  /** Where the request comes from, for limits that count by address. */
  ip?: string;
}

export async function startHarness(
  options: {
    issuer?: string;
    at?: Date;
    listed?: boolean;
    telemetry?: Telemetry;
    /** Settings for the payment company, from the stand-in. */
    payments?: Record<string, string>;
    /** Further settings, as they would come from the environment. */
    settings?: Record<string, string>;
  } = {},
) {
  const t: TestDatabase = await createTestDatabase();
  let clock = options.at ?? new Date();
  const logs: string[] = [];
  const config = readConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'info',
    PUBLIC_ORIGIN: PUBLIC,
    STAFF_ORIGIN: STAFF,
    DATABASE_API_URL: t.url('mosque_api'),
    DATABASE_PUBLIC_URL: t.url('mosque_public'),
    OIDC_ISSUER: options.issuer ?? 'http://127.0.0.1:1',
    OIDC_CLIENT_ID: 'mosque-network',
    OIDC_MFA_AMR: 'mfa',
    ...options.payments,
    ...options.settings,
  });
  const app: NestFastifyApplication = await createApp(config, {
    now: () => clock,
    strictResponses: true,
    ...(options.telemetry ? { telemetry: options.telemetry } : {}),
    logStream: { write: (l) => void logs.push(l) },
  });
  const server = app.getHttpAdapter().getInstance();
  await insertNetwork(t.admin, { listed: options.listed ?? true });

  const people = new Map<string, string>();
  return {
    t,
    app,
    server,
    logs,
    config,
    now: () => clock,
    setNow: (d: Date) => {
      clock = d;
    },
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
    personId: (token: string) => people.get(token) ?? '',
    /** A person with a live staff session. The session token is the person's own label. */
    async person(
      token: string,
      grants: { role: Role; at?: SiteKey | 'orgA' | 'orgB' }[] = [],
      session: { host?: 'public' | 'staff'; mfa?: boolean; authenticatedAt?: Date } = {},
    ) {
      const id = await insertPerson(t.admin, token, `Person ${token}`);
      people.set(token, id);
      for (const g of grants) {
        const level = ROLES[g.role];
        const where =
          level === 'network'
            ? {}
            : g.at === 'orgA'
              ? { orgId: IDS.orgA }
              : g.at === 'orgB'
                ? { orgId: IDS.orgB }
                : siteOf(g.at as SiteKey);
        await insertGrant(
          t.admin,
          id,
          g.role,
          where,
          new Date(clock.getTime() + 90 * 86_400_000),
          clock,
        );
      }
      await insertSession(t.admin, id, token, { at: clock, ...session });
      return id;
    },
    async call(method: string, url: string, o: CallOptions = {}) {
      const host = o.host ?? 'staff';
      const origin = host === 'staff' ? STAFF : PUBLIC;
      const headers: Record<string, string> = { host: new URL(origin).host };
      if (o.as) headers.cookie = `__Host-${host}=${o.as}`;
      if (method !== 'GET') {
        headers.origin = origin;
        if (o.as) headers['x-csrf-token'] = csrfToken(o.as);
      }
      const request: InjectOptions = {
        method,
        url,
        headers: { ...headers, ...o.headers },
        ...(o.ip ? { remoteAddress: o.ip } : {}),
      };
      if (o.body !== undefined) request.payload = o.body as object;
      const res = await server.inject(request);
      const json = res.headers['content-type']?.toString().includes('json')
        ? res.json<Record<string, unknown>>()
        : {};
      return {
        status: res.statusCode,
        headers: res.headers,
        json,
        text: res.body,
        raw: res.rawPayload,
        cookies: res.cookies,
      };
    },
    async stop() {
      await app.close();
      await t.drop();
    },
  };
}
export type Harness = Awaited<ReturnType<typeof startHarness>>;
