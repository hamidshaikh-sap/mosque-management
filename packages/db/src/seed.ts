import pg from 'pg';
import { IDS, insertGrant, insertNetwork, insertPerson, siteOf } from './fixtures.js';
import type { Role } from '@mosque/domain';

/**
 * Local sign-in accounts. Subjects match infra/local/keycloak-realm.json, so the
 * first sign-in finds the person and their grants.
 */
export const PEOPLE: readonly {
  subject: string;
  name: string;
  grants: readonly { role: Role; at?: 'a1' | 'a2' | 'b1' | 'orgA' | 'orgB' }[];
}[] = [
  {
    subject: '10000000-0000-4000-8000-000000000001',
    name: 'Nadia Network',
    grants: [{ role: 'network_admin' }],
  },
  {
    subject: '10000000-0000-4000-8000-000000000002',
    name: 'Omar Operator',
    grants: [{ role: 'operator_admin', at: 'orgA' }],
  },
  {
    subject: '10000000-0000-4000-8000-000000000003',
    name: 'Sara Site',
    grants: [{ role: 'site_admin', at: 'a1' }],
  },
  {
    subject: '10000000-0000-4000-8000-000000000004',
    name: 'Edris Editor',
    grants: [
      { role: 'timetable_editor', at: 'a1' },
      { role: 'content_editor', at: 'a1' },
    ],
  },
  {
    subject: '10000000-0000-4000-8000-000000000005',
    name: 'Rukhsana Reviewer',
    grants: [
      { role: 'timetable_approver', at: 'a1' },
      { role: 'content_approver', at: 'a1' },
    ],
  },
  {
    subject: '10000000-0000-4000-8000-000000000006',
    name: 'Bilal Central',
    grants: [
      { role: 'site_admin', at: 'b1' },
      { role: 'timetable_editor', at: 'b1' },
    ],
  },
  { subject: '10000000-0000-4000-8000-000000000007', name: 'Maryam Member', grants: [] },
];

export async function seedNetwork(
  adminUrl: string,
  database: string,
  issuer = process.env.OIDC_ISSUER ?? 'http://localhost:8080/realms/mosque',
): Promise<void> {
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('select 1 from registry.organisation limit 1');
    if (rowCount)
      throw new Error('This database already has operators. The seed only fills an empty one.');
    await client.query('begin');
    await insertNetwork(client);
    for (const person of PEOPLE) {
      const id = await insertPerson(client, person.subject, person.name, issuer);
      for (const g of person.grants) {
        const site = !g.at
          ? {}
          : g.at === 'orgA'
            ? { orgId: IDS.orgA }
            : g.at === 'orgB'
              ? { orgId: IDS.orgB }
              : siteOf(g.at);
        await insertGrant(client, id, g.role, site);
      }
    }
    await client.query('commit');
  } finally {
    await client.end();
  }
}
