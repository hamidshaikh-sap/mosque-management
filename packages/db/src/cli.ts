import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrateDatabase } from './migrate.js';
import { seedNetwork } from './seed.js';

/**
 * bootstrap: create the four roles (administrator connection, local use).
 * migrate:   apply reviewed migrations (owner connection).
 * seed:      add the fictional network. Refuses a database that already has one.
 */
function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}. See .env.example.`);
  return value;
}

const command = process.argv[2];
switch (command) {
  case 'bootstrap': {
    const admin = new pg.Client({ connectionString: need('DATABASE_ADMIN_URL') });
    await admin.connect();
    try {
      await admin.query(
        await readFile(fileURLToPath(new URL('../sql/roles.sql', import.meta.url)), 'utf8'),
      );
      const urls = {
        mosque_owner: 'DATABASE_OWNER_URL',
        mosque_api: 'DATABASE_API_URL',
        mosque_worker: 'DATABASE_WORKER_URL',
        mosque_public: 'DATABASE_PUBLIC_URL',
      };
      for (const [role, name] of Object.entries(urls)) {
        const password = decodeURIComponent(new URL(need(name)).password);
        await admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`);
      }
      const database = new URL(need('DATABASE_OWNER_URL')).pathname.slice(1);
      const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [
        database,
      ]);
      if (!rowCount)
        await admin.query(`create database ${admin.escapeIdentifier(database)} owner mosque_owner`);
      console.log(`Roles and database "${database}" are ready.`);
    } finally {
      await admin.end();
    }
    break;
  }
  case 'migrate':
    await migrateDatabase(need('DATABASE_OWNER_URL'));
    console.log('Migrations applied.');
    break;
  case 'seed':
    if (process.env.NODE_ENV === 'production')
      throw new Error('The seed is fictional data and never runs in production.');
    await seedNetwork(
      need('DATABASE_ADMIN_URL'),
      new URL(need('DATABASE_OWNER_URL')).pathname.slice(1),
    );
    console.log('Fictional network added.');
    break;
  default:
    throw new Error('Use: bootstrap | migrate | seed');
}
