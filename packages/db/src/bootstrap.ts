import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const LOGINS = {
  mosque_owner: 'owner',
  mosque_api: 'api',
  mosque_worker: 'worker',
  mosque_public: 'public',
} as const;
export type LoginUrls = Record<(typeof LOGINS)[keyof typeof LOGINS], string>;

/** Create the four logins and the empty database. Safe to run again, also to change a password. */
export async function bootstrapDatabase(adminUrl: string, urls: LoginUrls): Promise<string> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(
      await readFile(fileURLToPath(new URL('../sql/roles.sql', import.meta.url)), 'utf8'),
    );
    for (const [role, key] of Object.entries(LOGINS)) {
      const password = decodeURIComponent(new URL(urls[key]).password);
      await admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`);
    }
    const database = new URL(urls.owner).pathname.slice(1);
    const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [
      database,
    ]);
    if (!rowCount)
      await admin.query(`create database ${admin.escapeIdentifier(database)} owner mosque_owner`);
    return database;
  } finally {
    await admin.end();
  }
}

/** The connection is encrypted, and the server's certificate and name are checked. */
export const isVerifiedConnection = (url: string): boolean =>
  URL.canParse(url) && new URL(url).searchParams.getAll('sslmode').join() === 'verify-full';
