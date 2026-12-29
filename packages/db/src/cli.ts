import { bootstrapDatabase, isVerifiedConnection } from './bootstrap.js';
import { eraseRecord } from './erase.js';
import { migrateDatabase } from './migrate.js';
import { restoreSite, settleAfterRestore } from './restore.js';
import { seedNetwork } from './seed.js';

/**
 * bootstrap: create the four roles (administrator connection, once per server).
 * migrate:   apply reviewed migrations (owner connection).
 * seed:      add the fictional network. Refuses a database that already has one.
 * restore-site <mosque> [--apply]: bring one mosque's lost records back from RESTORE_COPY_URL.
 * erase <mosque> <table>/<number> [--apply]: erase one record because a person asked for it.
 * after-restore: settle a whole database that came back from a backup, before the worker starts.
 */
function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}. See .env.example.`);
  if (process.env.NODE_ENV === 'production' && !isVerifiedConnection(value))
    throw new Error(`${name} must end with ?sslmode=verify-full in production.`);
  return value;
}

/** The administrator's way into the application's own database. */
function adminUrl(): string {
  const url = new URL(need('DATABASE_ADMIN_URL'));
  url.pathname = new URL(need('DATABASE_OWNER_URL')).pathname;
  return url.toString();
}

const command = process.argv[2];
switch (command) {
  case 'bootstrap': {
    const database = await bootstrapDatabase(need('DATABASE_ADMIN_URL'), {
      owner: need('DATABASE_OWNER_URL'),
      api: need('DATABASE_API_URL'),
      worker: need('DATABASE_WORKER_URL'),
      public: need('DATABASE_PUBLIC_URL'),
    });
    console.log(`Roles and database "${database}" are ready.`);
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
  case 'restore-site': {
    const slug = process.argv[3];
    if (!slug || slug.startsWith('-')) throw new Error('Name the mosque, as in its web address.');
    const report = await restoreSite({
      copyUrl: need('RESTORE_COPY_URL'),
      liveUrl: adminUrl(),
      slug,
      apply: process.argv.includes('--apply'),
    });
    console.table(report.tables);
    console.log(
      report.applied
        ? 'Restored. Open the public page and the staff record to confirm.'
        : 'Nothing was changed. Check the counts, then run it again with --apply.',
    );
    break;
  }
  case 'erase': {
    const [slug, record] = process.argv.slice(3);
    if (!slug || !record) throw new Error('Use: erase <mosque> <table>/<number> [--apply]');
    const apply = process.argv.includes('--apply');
    const report = await eraseRecord({ liveUrl: adminUrl(), slug, record, apply });
    console.table(report.erased);
    console.log(
      report.applied
        ? 'Erased, and written down so that a restore leaves it out.'
        : 'Nothing was changed. Check the counts, then run it again with --apply.',
    );
    break;
  }
  case 'after-restore':
    console.log(JSON.stringify(await settleAfterRestore(adminUrl()), null, 2));
    break;
  default:
    throw new Error('Use: bootstrap | migrate | seed | restore-site | erase | after-restore');
}
