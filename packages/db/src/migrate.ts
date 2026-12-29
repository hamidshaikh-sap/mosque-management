import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { PgBoss } from 'pg-boss';

const folder = fileURLToPath(new URL('../migrations', import.meta.url));

/** Apply reviewed migrations as the owner role, then the queue library's own schema. */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock(727001)');
    await migrate(drizzle(client), { migrationsFolder: folder, migrationsSchema: 'app' });
    const boss = new PgBoss({
      connectionString: ownerUrl,
      schema: 'jobs',
      supervise: false,
      schedule: false,
    });
    await boss.start();
    // Runs every minute and looks at the current state, so one waiting job is always enough.
    await boss.createQueue(ROUNDS, { policy: 'exclusive', retryLimit: 0, expireInSeconds: 600 });
    for (const queue of QUEUES) {
      await boss.createQueue(`${queue}.dead`);
      await boss.createQueue(queue, {
        retryLimit: 5,
        retryBackoff: true,
        retryDelay: 30,
        expireInSeconds: 120,
        deadLetter: `${queue}.dead`,
      });
    }
    await boss.stop({ graceful: false });
    await client.query(`
      grant usage on schema jobs to mosque_worker;
      grant select, insert, update, delete on all tables in schema jobs to mosque_worker;
      grant execute on all functions in schema jobs to mosque_worker;`);
  } finally {
    await client.end();
  }
}

/** Looks for offers and messages that are due. */
export const ROUNDS = 'community';
export const QUEUES = ['site-event', 'maintenance'] as const;
