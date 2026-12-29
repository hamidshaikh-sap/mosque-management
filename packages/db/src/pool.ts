import pg from 'pg';

export type AppRole = 'mosque_api' | 'mosque_public' | 'mosque_worker';

/** The settings name a database login that could see past the row rules. */
export class UnsafeRole extends Error {
  constructor(expected: AppRole) {
    super(`This connection must use the limited database role "${expected}" and no other.`);
    this.name = 'UnsafeRole';
  }
}

/**
 * Every new connection proves which role it has before any query runs on it. A superuser, a role
 * that skips row rules, or one that can act as the owner would quietly see every mosque.
 */
export function openPool(options: {
  url: string;
  role: AppRole;
  max: number;
  onError?: ((error: Error) => void) | undefined;
}): pg.Pool {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.max,
    connectionTimeoutMillis: 5000,
    // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the pool waits for this and closes the connection when it fails (role.test.ts); its published type is behind its documentation
    onConnect: (client) => requireRole(client, options.role),
  });
  // A dropped idle connection must not end the process; the pool replaces it.
  pool.on('error', (e) => options.onError?.(e));
  return pool;
}

async function requireRole(client: pg.ClientBase, role: AppRole): Promise<void> {
  const { rows } = await client.query<{ ok: boolean }>(
    `select current_user = $1 and not r.rolsuper and not r.rolbypassrls and not r.rolcreaterole
            and not exists (select from pg_roles o where o.rolname = 'mosque_owner'
                            and pg_has_role(current_user, o.oid, 'member')) as ok
       from pg_roles r where r.rolname = current_user`,
    [role],
  );
  if (rows[0]?.ok !== true) throw new UnsafeRole(role);
}
