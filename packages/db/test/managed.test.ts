import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bootstrapDatabase, isVerifiedConnection } from '../src/bootstrap.js';
import { Database, migrateDatabase, restoreSite, settleAfterRestore } from '../src/index.js';
import { insertNetwork } from '../src/testing.js';

/**
 * A hosting company keeps the superuser to itself. Its customers get an administrator that can
 * create logins and databases, skip row rules, and pause triggers.
 */
let server: StartedPostgreSqlContainer;
let as: (role: string, database?: string) => string;
beforeAll(async () => {
  server = await new PostgreSqlContainer('postgres:18-alpine').start();
  as = (role, database = 'mosque') => {
    const url = new URL(server.getConnectionUri());
    url.username = role;
    url.password = `${role}-fixture`;
    url.pathname = `/${database}`;
    return url.toString();
  };
  const root = new pg.Client({ connectionString: server.getConnectionUri() });
  await root.connect();
  await root.query(
    `create role hosted_admin login createrole createdb bypassrls password 'hosted_admin-fixture'`,
  );
  await root.query('grant set on parameter session_replication_role to hosted_admin');
  await root.end();
}, 120_000);
afterAll(async () => {
  await server.stop();
});

const bootstrap = (database = 'mosque') =>
  bootstrapDatabase(as('hosted_admin', 'postgres'), {
    owner: as('mosque_owner', database),
    api: as('mosque_api', database),
    worker: as('mosque_worker', database),
    public: as('mosque_public', database),
  });

it('is set up, migrated and used without a superuser', async () => {
  expect(await bootstrap()).toBe('mosque');
  expect(await bootstrap()).toBe('mosque'); // again, as when a password changes
  await migrateDatabase(as('mosque_owner'));
  const db = new Database({ url: as('mosque_api'), publicUrl: as('mosque_public') });
  await expect(db.ping()).resolves.not.toThrow();
  await db.close();
});

it('is restored without a superuser', async () => {
  await bootstrap('mosque_copy');
  await migrateDatabase(as('mosque_owner', 'mosque_copy'));
  const admin = new pg.Client({ connectionString: as('hosted_admin') });
  await admin.connect();
  await insertNetwork(admin);
  await admin.end();
  const report = await restoreSite({
    copyUrl: as('hosted_admin', 'mosque_copy'),
    liveUrl: as('hosted_admin'),
    slug: 'example-north',
    apply: true,
  });
  expect(report.applied).toBe(true);
  expect(await settleAfterRestore(as('hosted_admin'))).toMatchObject({ sessionsEnded: 0 });
});

it.each([
  ['postgres://db.example/mosque?sslmode=verify-full', true],
  ['postgres://db.example/mosque', false],
  ['postgres://db.example/mosque?sslmode=require', false],
  ['postgres://db.example/mosque?sslmode=verify-full&sslmode=disable', false],
  ['not an address', false],
])('knows whether %s is checked', (url, verified) => {
  expect(isVerifiedConnection(url)).toBe(verified);
});
