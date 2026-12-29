import pg from 'pg';
import {
  IDS,
  insertGrant,
  insertNetwork,
  insertPerson,
  insertPublishedDay,
  siteOf,
} from './fixtures.js';
import { addDays, isFriday, localDateAt, UK_ZONE, type DayInput, type Role } from '@mosque/domain';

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
  days = 35,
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
    await insertTimetables(client, new Date(), days);
    await client.query('commit');
  } finally {
    await client.end();
  }
}

/**
 * Invented times, the same every day, for the North and Central sites. West stays
 * empty so that "no approved times" can be seen too. These follow no real timetable.
 */
export function inventedDay(date: string): DayInput {
  const friday = isFriday(date);
  return {
    date,
    zone: UK_ZONE,
    sunrise: { time: '07:30' },
    slots: [
      { kind: 'fajr', seq: 1, adhan: { time: '06:00' }, congregation: { time: '06:45' } },
      friday
        ? { kind: 'dhuhr', seq: 1, notHeld: true }
        : { kind: 'dhuhr', seq: 1, adhan: { time: '12:20' }, congregation: { time: '12:45' } },
      ...(friday
        ? (
            [
              [1, '12:30', '12:45'],
              [2, '13:15', '13:30'],
            ] as const
          ).map(([seq, khutbah, iqamah]) => ({
            kind: 'jumuah' as const,
            seq,
            khutbah: { time: khutbah },
            congregation: { time: iqamah },
            venue: 'Main hall',
          }))
        : []),
      { kind: 'asr', seq: 1, adhan: { time: '14:30' }, congregation: { time: '15:00' } },
      { kind: 'maghrib', seq: 1, adhan: { time: '16:30' }, congregation: { time: '16:35' } },
      { kind: 'isha', seq: 1, adhan: { time: '18:30' }, congregation: { time: '19:30' } },
    ],
  };
}

async function insertTimetables(client: pg.Client, now: Date, days: number) {
  const { rows } = await client.query<{ id: string; subject: string }>(
    'select id, subject from identity.person where subject = any($1)',
    [PEOPLE.map((p) => p.subject)],
  );
  const id = (name: string) =>
    rows.find((r) => r.subject === PEOPLE.find((p) => p.name === name)?.subject)?.id ?? '';
  const people = { author: id('Edris Editor'), approver: id('Rukhsana Reviewer') };
  for (let i = 0; i < days; i++) {
    const date = addDays(localDateAt(now.getTime()), i);
    for (const site of ['a1', 'b1'] as const) {
      await insertPublishedDay(client, site, inventedDay(date), people, {
        at: now,
        source: 'Invented times for local development',
      });
    }
  }
}
