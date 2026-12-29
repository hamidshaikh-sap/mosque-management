import type pg from 'pg';
import type { DayInput, Role } from '@mosque/domain';
import { ROLES } from '@mosque/domain';
import { mustResolve } from '@mosque/domain/testing';
import { sha256 } from './scoped-tx.js';

/**
 * A fictional network: operator A runs North and West, operator B runs Central.
 * Every name, address and number here is invented. 01632 960xxx numbers are
 * reserved by Ofcom for drama and never reach a real person.
 */
export const IDS = {
  orgA: '00000000-0000-7000-8000-0000000000a0',
  orgB: '00000000-0000-7000-8000-0000000000b0',
  a1: '00000000-0000-7000-8000-0000000000a1',
  a2: '00000000-0000-7000-8000-0000000000a2',
  b1: '00000000-0000-7000-8000-0000000000b1',
} as const;

export const SITES = [
  {
    id: IDS.a1,
    orgId: IDS.orgA,
    slug: 'example-north',
    name: 'Example North Mosque',
    locality: 'Northtown',
    outward: 'ZZ1',
    phone: '01632 960101',
    languages: ['en', 'ur'],
    womens: 'yes',
    step: 'yes',
  },
  {
    id: IDS.a2,
    orgId: IDS.orgA,
    slug: 'example-west',
    name: 'Example West Mosque',
    locality: 'Westbridge',
    outward: 'ZZ2',
    phone: '01632 960102',
    languages: ['en', 'bn'],
    womens: 'unknown',
    step: 'no',
  },
  {
    id: IDS.b1,
    orgId: IDS.orgB,
    slug: 'example-central',
    name: 'Masjid al-Mithāl Central',
    locality: 'Centraltown',
    outward: 'ZZ3',
    phone: '01632 960103',
    languages: ['en', 'ar'],
    womens: 'yes',
    step: 'unknown',
  },
] as const;

export async function insertNetwork(
  db: pg.Pool | pg.Client,
  options: { listed?: boolean } = {},
): Promise<void> {
  const listed = options.listed ?? true;
  const verifier = await insertPerson(db, 'network-verifier', 'Network Verifier');
  await db.query(
    `insert into registry.organisation (id, name, legal_name, nation, register_number, privacy_contact, status, verified_by, verified_at, verification_note)
     values ($1,'Example Trust A','Example Trust A (fictional)','england_wales','0000000','privacy-a@example.org','verified',$3,now(),'Fictional record for testing'),
            ($2,'Example Society B','Example Society B (fictional)','scotland',null,'privacy-b@example.org','verified',$3,now(),'Fictional record for testing')`,
    [IDS.orgA, IDS.orgB, verifier],
  );
  for (const s of SITES) {
    const facilities = {
      womensSpace: s.womens,
      familySpace: 'unknown',
      stepFreeAccess: s.step,
      accessibleWashroom: 'unknown',
      parking: 'yes',
      wudu: 'yes',
    };
    const visit = {
      mainEntrance: 'Example Street, blue door',
      womensEntrance: 'Side entrance on Sample Lane',
      firstVisit: 'A volunteer at the main door can show you where to go.',
      urgentContact: s.phone,
    };
    const address = `1 Example Street, ${s.locality}`;
    await db.query(
      `insert into registry.mosque (id, org_id, slug, name, locality, outward, address, phone, languages, facilities, visit, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        s.id,
        s.orgId,
        s.slug,
        s.name,
        s.locality,
        s.outward,
        address,
        s.phone,
        s.languages,
        facilities,
        visit,
        listed ? 'listed' : 'pending',
      ],
    );
    await db.query(
      `insert into pub.site (mosque_id, org_id, slug, name, operator_name, locality, outward, address, phone, zone, languages, facilities, visit, visible, updated_at)
       select m.id, m.org_id, m.slug, m.name, o.name, m.locality, m.outward, m.address, m.phone, m.zone, m.languages, m.facilities, m.visit, $2, now()
       from registry.mosque m join registry.organisation o on o.id = m.org_id where m.id = $1`,
      [s.id, listed],
    );
  }
}

export async function insertPerson(
  db: pg.Pool | pg.Client,
  subject: string,
  name: string,
  issuer = 'https://id.example.org',
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.person (issuer, subject, display_name, email) values ($1,$2,$3,$4) returning id`,
    [issuer, subject, name, `${subject}@example.org`],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('person was not created');
  return id;
}

export async function insertGrant(
  db: pg.Pool | pg.Client,
  personId: string,
  role: Role,
  site: { orgId?: string; mosqueId?: string } = {},
  expiresAt = new Date(Date.now() + 90 * 86_400_000),
  grantedAt = new Date(),
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into registry.role_grant (person_id, level, org_id, mosque_id, role, reason, expires_at, granted_at)
     values ($1,$2,$3,$4,$5,'fixture',$6,$7) returning id`,
    [personId, ROLES[role], site.orgId ?? null, site.mosqueId ?? null, role, expiresAt, grantedAt],
  );
  const id = rows[0]?.id;
  if (!id) throw new Error('grant was not created');
  return id;
}

export async function insertSession(
  db: pg.Pool | pg.Client,
  personId: string,
  token: string,
  options: { host?: 'public' | 'staff'; mfa?: boolean; at?: Date; authenticatedAt?: Date } = {},
): Promise<void> {
  const at = options.at ?? new Date();
  await db.query(
    `insert into identity.session (token_hash, person_id, host, mfa, authenticated_at, created_at, idle_expires_at, absolute_expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      sha256(token),
      personId,
      options.host ?? 'staff',
      options.mfa ?? true,
      options.authenticatedAt ?? at,
      at,
      new Date(at.getTime() + 30 * 60_000),
      new Date(at.getTime() + 12 * 3_600_000),
    ],
  );
}

export const siteOf = (key: 'a1' | 'a2' | 'b1') => ({
  mosqueId: IDS[key],
  orgId: key === 'b1' ? IDS.orgB : IDS.orgA,
});

/**
 * Put a day live the way publication does: draft, revision, slots, head and projection.
 * `day` null withdraws it. Returns the new revision.
 */
export async function insertPublishedDay(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  input: DayInput | { withdraw: string },
  people: { author: string; approver: string },
  options: { at?: Date; source?: string; sourceExpiresAt?: Date | null } = {},
): Promise<number> {
  const { orgId, mosqueId } = siteOf(site);
  const at = options.at ?? new Date();
  const day = 'withdraw' in input ? null : mustResolve(input);
  const date = 'withdraw' in input ? input.withdraw : input.date;
  const action = day ? 'publish' : 'withdraw';
  const source = day ? (options.source ?? 'Fictional timetable for testing') : null;
  const expires = options.sourceExpiresAt ?? null;
  const { rows } = await db.query<{ revision: number }>(
    `with head as (
       insert into worship.day_head (org_id, mosque_id, local_date, revision, status)
       values ($1,$2,$3,1,$4)
       on conflict (mosque_id, local_date) do update set revision = day_head.revision + 1, status = excluded.status
       returning revision),
     d as (
       insert into worship.draft (org_id, mosque_id, local_date, action, status, author_id, base_revision, day, issues, source_reference, source_expires_at, note, decided_by, decided_at, created_at)
       select $1,$2,$3,$5,'published',$6,revision - 1,$7,'[]',$8,$9,'Fixture',$10,$11,$11 from head
       returning id)
     insert into worship.day_revision (org_id, mosque_id, local_date, revision, action, draft_id, day, source_reference, source_expires_at, note, author_id, approver_id, published_at)
     select $1,$2,$3,head.revision,$5,d.id,$7,$8,$9,'Fixture',$6,$10,$11 from head, d
     returning revision`,
    [
      orgId,
      mosqueId,
      date,
      day ? 'live' : 'withdrawn',
      action,
      people.author,
      day,
      source,
      expires,
      people.approver,
      at,
    ],
  );
  const revision = rows[0]?.revision;
  if (!revision) throw new Error('day was not published');
  for (const s of day?.slots ?? []) {
    await db.query(
      `insert into worship.slot (org_id, mosque_id, local_date, revision, kind, seq, adhan_at, khutbah_at, congregation_at, venue)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        orgId,
        mosqueId,
        date,
        revision,
        s.kind,
        s.seq,
        s.adhan?.instant,
        s.khutbah?.instant,
        s.congregation?.instant,
        s.venue,
      ],
    );
  }
  await db.query(
    `insert into pub.day (org_id, mosque_id, local_date, revision, day, source_expires_at, published_at)
     values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (mosque_id, local_date) do update set revision = excluded.revision, day = excluded.day,
       source_expires_at = excluded.source_expires_at, published_at = excluded.published_at`,
    [orgId, mosqueId, date, revision, day, expires, at],
  );
  return revision;
}
