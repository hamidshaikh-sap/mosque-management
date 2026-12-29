import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { prepareTemplate } from './testing.js';

/** Vitest global set-up: a real PostgreSQL 18, supplied or started in a container. */
export default async function setup(): Promise<() => Promise<void>> {
  let container: StartedPostgreSqlContainer | undefined;
  if (!process.env.TEST_DATABASE_ADMIN_URL) {
    const { PostgreSqlContainer } = await import('@testcontainers/postgresql');
    container = await new PostgreSqlContainer('postgres:18-alpine')
      .withTmpFs({ '/var/lib/postgresql': 'rw' })
      .withCommand([
        'postgres',
        '-c',
        'fsync=off',
        '-c',
        'synchronous_commit=off',
        '-c',
        'max_connections=300',
      ])
      .start();
    process.env.TEST_DATABASE_ADMIN_URL = container.getConnectionUri();
  }
  await prepareTemplate(process.env.TEST_DATABASE_ADMIN_URL);
  return async () => {
    await container?.stop();
  };
}
