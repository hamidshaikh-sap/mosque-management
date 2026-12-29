import type pg from 'pg';
import {
  eventDates,
  ROLES,
  type Audience,
  type EventKind,
  type DayInput,
  type EventRule,
  type Role,
} from '@mosque/domain';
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
  const where = [mosqueId, date];
  await db.query(
    `insert into worship.day_head (org_id, mosque_id, local_date, revision, status)
     values ($1,$2,$3,0,'empty') on conflict do nothing`,
    [orgId, ...where],
  );
  const { rows } = await db.query<{ id: string; base_revision: number }>(
    `insert into worship.draft (org_id, mosque_id, local_date, action, author_id, base_revision, day, issues, source_reference, source_expires_at, note, created_at)
     select $1,$2,$3,$4,$5,revision,$6,'[]',$7,$8,'Fixture',$9 from worship.day_head where mosque_id = $2 and local_date = $3
     returning id, base_revision`,
    [orgId, ...where, action, people.author, day, source, expires, at],
  );
  const draft = rows[0];
  if (!draft) throw new Error('day was not published');
  const revision = draft.base_revision + 1;
  await db.query(
    `insert into worship.day_revision (org_id, mosque_id, local_date, revision, action, draft_id, day, source_reference, source_expires_at, note, author_id, approver_id, published_at)
     select org_id, mosque_id, local_date, $2, action, id, day, source_reference, source_expires_at, note, author_id, $3, $4
     from worship.draft where id = $1`,
    [draft.id, revision, people.approver, at],
  );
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
    `update worship.day_head set revision = $3, status = $4 where mosque_id = $1 and local_date = $2`,
    [...where, revision, day ? 'live' : 'withdrawn'],
  );
  await db.query(
    `update worship.draft set status = 'published', decided_by = $2, decided_at = $3 where id = $1`,
    [draft.id, people.approver, at],
  );
  await db.query(
    `insert into pub.day (org_id, mosque_id, local_date, revision, day, source_expires_at, published_at)
     values ($1,$2,$3,$4,$5,$6,$7)
     on conflict (mosque_id, local_date) do update set revision = excluded.revision, day = excluded.day,
       source_expires_at = excluded.source_expires_at, published_at = excluded.published_at`,
    [orgId, mosqueId, date, revision, day, expires, at],
  );
  return revision;
}

/** Work as the database sees it from inside one site. Triggers that keep public copies need this. */
export async function atSite<T>(
  db: pg.Pool | pg.Client,
  site: keyof typeof IDS & ('a1' | 'a2' | 'b1'),
  fn: (client: pg.ClientBase) => Promise<T>,
  purpose = 'participation:manage',
): Promise<T> {
  const { orgId, mosqueId } = siteOf(site);
  const client = 'totalCount' in db ? await db.connect() : db;
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.scope','staff',true), set_config('app.org_id',$1,true),
              set_config('app.mosque_id',$2,true), set_config('app.purpose',$3,true)`,
      [orgId, mosqueId, purpose],
    );
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    if ('release' in client) (client as pg.PoolClient).release();
  }
}

/** Switch an optional service on, as a recorded decision would. */
export async function enableModule(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  module: string,
  personId: string,
): Promise<void> {
  const { orgId, mosqueId } = siteOf(site);
  await atSite(db, site, (c) =>
    c.query(
      `insert into registry.module_state (org_id, mosque_id, module, enabled, approved_by_name, approved_by_role, evidence, review_due, changed_by, changed_at)
       values ($1,$2,$3,true,'Example Approver','Trustee','Fictional decision for testing',now() + interval '1 year',$4,now())`,
      [orgId, mosqueId, module, personId],
    ),
  );
}

export interface EventFixture extends Partial<EventRule> {
  startDate: string;
  title?: string;
  capacity?: number | null;
  maxSeats?: number;
  offerMinutes?: number;
  audience?: Audience;
  kind?: EventKind;
}
/** An approved event. Returns the number of each of its dates. */
export async function insertEvent(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  o: EventFixture,
  people: { author: string; approver: string },
): Promise<string[]> {
  const { orgId, mosqueId } = siteOf(site);
  const rule: EventRule = { time: { time: '18:00' }, minutes: 90, ...o };
  const found = eventDates(rule);
  if (!found.ok) throw new Error(JSON.stringify(found.problems));
  const capacity = o.capacity === undefined ? 20 : o.capacity;
  return atSite(db, site, async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `insert into content.event (org_id, mosque_id, version, kind, audience, words, venue, access, start_date, time,
         minutes, weekly_until, skip_dates, capacity, max_seats, offer_minutes, author_id, writers, saved_at)
       values ($1,$2,1,$14,$13,$3,'Example hall','Step-free from the side door.',$4,$5,$6,$7,$8,$9,$10,$11,$12,array[$12]::uuid[],now())
       returning id`,
      [
        orgId,
        mosqueId,
        { en: { title: o.title ?? 'Example class', about: 'An invented class for testing.' } },
        rule.startDate,
        rule.time.time,
        rule.minutes,
        rule.weeklyUntil ?? null,
        rule.except ?? [],
        capacity,
        o.maxSeats ?? Math.min(6, capacity ?? 6),
        o.offerMinutes ?? 120,
        people.author,
        o.audience ?? 'everyone',
        o.kind ?? 'class',
      ],
    );
    const id = rows[0]?.id;
    await c.query(
      `update content.event set status = 'approved', approved_by = $2, approved_at = now() where id = $1`,
      [id, people.approver],
    );
    const dates: string[] = [];
    for (const d of found.dates) {
      const made = await c.query<{ id: string }>(
        `insert into content.occurrence (org_id, mosque_id, event_id, local_date, starts_at, ends_at)
         values ($1,$2,$3,$4,$5,$6) returning id`,
        [orgId, mosqueId, id, d.date, d.startsAt.instant, d.endsAt],
      );
      dates.push(made.rows[0]?.id ?? '');
    }
    return dates;
  });
}

export async function insertRoom(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  name: string,
): Promise<string> {
  const { orgId, mosqueId } = siteOf(site);
  const { rows } = await atSite(db, site, (c) =>
    c.query<{ id: string }>(
      'insert into facilities.room (org_id, mosque_id, name) values ($1,$2,$3) returning id',
      [orgId, mosqueId, name],
    ),
  );
  return rows[0]?.id ?? '';
}
export async function insertItem(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  name: string,
): Promise<string> {
  const { orgId, mosqueId } = siteOf(site);
  const { rows } = await atSite(db, site, (c) =>
    c.query<{ id: string }>(
      `insert into facilities.item (org_id, mosque_id, name, kept_at) values ($1,$2,$3,'Example store') returning id`,
      [orgId, mosqueId, name],
    ),
  );
  return rows[0]?.id ?? '';
}
export async function insertSlot(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  o: { startsAt: string; endsAt: string; kind?: 'nikah' | 'imam' | 'visit' },
  by: string,
): Promise<string> {
  const { orgId, mosqueId } = siteOf(site);
  const { rows } = await atSite(db, site, (c) =>
    c.query<{ id: string }>(
      `insert into facilities.slot (org_id, mosque_id, kind, place, starts_at, ends_at, created_by, created_at)
       values ($1,$2,$3,'Example office',$4,$5,$6,now()) returning id`,
      [orgId, mosqueId, o.kind ?? 'imam', o.startsAt, o.endsAt, by],
    ),
  );
  return rows[0]?.id ?? '';
}

/** One record of each kind that a mosque keeps for its rooms, equipment and appointments. */
export async function insertFacilities(db: pg.Pool, site: 'a1' | 'a2' | 'b1', by: string) {
  const { orgId, mosqueId } = siteOf(site);
  const room = await insertRoom(db, site, 'Example hall');
  const item = await insertItem(db, site, 'Example projector');
  const slot = await insertSlot(
    db,
    site,
    { startsAt: '2027-07-21T10:00:00Z', endsAt: '2027-07-21T10:30:00Z' },
    by,
  );
  await atSite(db, site, async (c) => {
    const at = [orgId, mosqueId];
    await c.query(
      `insert into facilities.closure (org_id, mosque_id, room_id, during, reason, created_by, created_at)
       values ($1,$2,$3,'[2027-08-01,2027-08-02)','Example works',$4,now())`,
      [...at, room, by],
    );
    await c.query(
      `insert into facilities.reservation (org_id, mosque_id, room_id, purpose, starts_at, ends_at, status, asked_by, asked_at)
       values ($1,$2,$3,'Example meeting','2027-07-21T10:00Z','2027-07-21T11:00Z','asked',$4,now())`,
      [...at, room, by],
    );
    await c.query(
      `insert into facilities.loan (org_id, mosque_id, item_id, borrower, due_on, lent_by, lent_at)
       values ($1,$2,$3,'Example Borrower','2027-07-28',$4,now())`,
      [...at, item, by],
    );
    await c.query(
      `insert into facilities.issue (org_id, mosque_id, room_id, title, danger, barrier, reported_by, reported_at)
       values ($1,$2,$3,'Example leak',false,false,$4,now())`,
      [...at, room, by],
    );
    await c.query(
      `insert into facilities.appointment (org_id, mosque_id, slot_id, guest_name, people, status, booked_at, until)
       values ($1,$2,$3,'Example Guest',1,'booked',now(),now())`,
      [...at, slot],
    );
  });
  return { room, item, slot };
}

/** A class of one lesson with a teacher, a child, a verified guardian, a mark and two notes. */
export async function insertEducation(
  db: pg.Pool,
  site: 'a1' | 'a2' | 'b1',
  who: { lead: string; teacher: string; guardian: string },
  at = '2027-07-05T09:00:00Z',
) {
  const { orgId, mosqueId } = siteOf(site);
  return atSite(
    db,
    site,
    async (c) => {
      const add = async (table: string, row: Record<string, unknown>, back = 'id') => {
        const all = { org_id: orgId, mosque_id: mosqueId, ...row };
        const places = Object.keys(all).map((_, i) => '$' + String(i + 1));
        const { rows } = await c.query<Record<string, string>>(
          `insert into education.${table} (${Object.keys(all).join(', ')})
           values (${places.join(', ')}) returning ${back}`,
          Object.values(all),
        );
        return rows[0]?.[back] ?? '';
      };
      const until = '2028-01-05T00:00:00Z';
      const course = await add('course', {
        name: 'Example class',
        place: 'Room 1',
        first_date: '2027-07-05',
        last_date: '2027-07-05',
        weekdays: [1],
        clock: '17:00',
        minutes: 60,
        created_by: who.lead,
        created_at: at,
      });
      const lesson = await add('lesson', {
        course_id: course,
        local_date: '2027-07-05',
        starts_at: '2027-07-05T16:00:00Z',
        ends_at: '2027-07-05T17:00:00Z',
      });
      const teaching = await add('teaching', {
        course_id: course,
        person_id: who.teacher,
        until,
        assigned_by: who.lead,
        assigned_at: at,
      });
      const child = await add('child', {
        name: 'Example Child',
        pickup: 'Example Parent only',
        added_by: who.lead,
        added_at: at,
      });
      const enrolment = await add('enrolment', {
        course_id: course,
        child_id: child,
        joined_at: at,
        added_by: who.lead,
      });
      const link = await add('guardian_link', {
        child_id: child,
        person_id: who.guardian,
        relation: 'parent',
        proof: 'birth_record',
        phone: '020 7946 0000',
        verified_by: who.lead,
        verified_at: at,
        until,
      });
      await add('introduction', {
        person_id: who.guardian,
        code: 'SEED22',
        expires_at: '2027-07-06T09:00:00Z',
      });
      const mark = { course_id: course, lesson_id: lesson, child_id: child };
      await add(
        'attendance',
        { ...mark, mark: 'present', marked_by: who.teacher, marked_at: '2027-07-05T16:05:00Z' },
        'child_id',
      );
      const note = {
        course_id: course,
        child_id: child,
        written_by: who.teacher,
        written_at: at,
      };
      const shared = await add('note', { ...note, audience: 'guardians', body: 'Reads well' });
      const secret = await add('note', { ...note, audience: 'teachers', body: 'Private words' });
      return { course, lesson, teaching, child, enrolment, link, shared, secret };
    },
    'education:safeguard',
  );
}

/**
 * Hours and two cases, each with a call and an answer. One waits for a reviewer. The volunteer has
 * the other one again.
 */
export async function insertCare(
  db: pg.Pool,
  site: 'a1' | 'a2' | 'b1',
  who: { lead: string; volunteer: string },
  at = '2027-07-05T09:00:00Z',
) {
  const { orgId, mosqueId } = siteOf(site);
  return atSite(
    db,
    site,
    async (c) => {
      const add = async (table: string, row: Record<string, unknown>, back = 'id') => {
        const all = { org_id: orgId, mosque_id: mosqueId, ...row };
        const places = Object.keys(all).map((_, i) => '$' + String(i + 1));
        const { rows } = await c.query<Record<string, string>>(
          `insert into care.${table} (${Object.keys(all).join(', ')})
           values (${places.join(', ')}) returning ${back}`,
          Object.values(all),
        );
        return rows[0]?.[back] ?? '';
      };
      await add(
        'service',
        {
          phone: '020 7946 0000',
          weekdays: [1, 2, 3, 4, 5],
          opens: '10:00',
          closes: '16:00',
          reply_days: 1,
          accepting: true,
          changed_by: who.lead,
          changed_at: at,
        },
        'mosque_id',
      );
      const give = (request: string) =>
        add('assignment', {
          request_id: request,
          person_id: who.volunteer,
          assigned_by: who.lead,
          assigned_at: at,
        });
      const talk = (request: string) =>
        add('entry', {
          request_id: request,
          kind: 'spoke',
          body: 'Secret case words',
          written_by: who.volunteer,
          written_at: at,
        });
      const askReview = (request: string) =>
        add('review', { request_id: request, by_phone: true, asked_at: at });
      const answered = async (name: string) => {
        const request = await add('request', {
          reference_hash: `${name} ${site}`,
          call_name: 'Example Caller',
          language: 'en',
          voice: 'either',
          safe_days: [1, 2],
          safe_from: '10:00',
          safe_to: '12:00',
          by_phone: true,
          created_at: at,
          call_by: '2027-07-06T11:00:00Z',
        });
        const of = { request_id: request };
        await add('contact', { ...of, phone: '020 7946 0999' }, 'request_id');
        await give(request);
        await talk(request);
        await add('decision', {
          ...of,
          outcome: 'not_possible',
          reason: 'Secret reason',
          told: true,
          decided_by: who.volunteer,
          decided_at: at,
        });
        return request;
      };
      const waiting = await answered('review');
      const review = await askReview(waiting);
      const open = await answered('open');
      const earlier = await askReview(open);
      await c.query('update care.review set taken_by = $1, taken_at = $2 where id = $3', [
        who.lead,
        at,
        earlier,
      ]);
      await c.query(
        `update care.review set result = 'again', reason = 'Secret review', decided_at = $1,
                call_by = '2027-07-06T11:00:00Z' where id = $2`,
        [at, earlier],
      );
      await give(open);
      await talk(open);
      return { waiting, review, open };
    },
    'care:triage',
  );
}

/**
 * A charity, two funds, a campaign and one gift of £100 to zakat, followed all the way: the book,
 * the deposit, the Gift Aid claim, a payment out and a bank statement. Everything two people decide
 * is decided by two people.
 */
export async function insertFinance(
  db: pg.Pool,
  site: 'a1' | 'a2' | 'b1',
  who: { treasurer: string; reviewer: string; realMoney?: boolean | undefined },
  at = '2027-07-05T09:00:00Z',
) {
  const { orgId, mosqueId } = siteOf(site);
  const day = at.slice(0, 10);
  return atSite(
    db,
    site,
    async (c) => {
      const be = (person: string) =>
        c.query(`select set_config('app.actor_id',$1,true), set_config('app.time',$2,true)`, [
          person,
          at,
        ]);
      const add = async (table: string, row: Record<string, unknown>, back = 'id') => {
        const all = { org_id: orgId, mosque_id: mosqueId, ...row };
        const places = Object.keys(all).map((_, i) => '$' + String(i + 1));
        const { rows } = await c.query<Record<string, string>>(
          `insert into finance.${table} (${Object.keys(all).join(', ')})
           values (${places.join(', ')}) returning ${back}`,
          Object.values(all),
        );
        return rows[0]?.[back] ?? '';
      };
      const prepare = async (table: string, row: Record<string, unknown>) => {
        await be(who.treasurer);
        return add(table, { ...row, prepared_by: who.treasurer, prepared_at: at });
      };
      const approve = async (table: string, id: string, also = '') => {
        await be(who.reviewer);
        await c.query(
          `update finance.${table} set reviewed_by = $1, reviewed_at = $2, result = 'approved'${also} where id = $3`,
          [who.reviewer, at, id],
        );
        return id;
      };
      const two = async (table: string, row: Record<string, unknown>) =>
        approve(table, await prepare(table, row));
      const book = async (
        row: { kind: string; source: string; gift_id?: string; booked_on: string },
        lines: [fund: string, account: string, pence: number][],
      ) => {
        const journal = await add('journal', { ...row, posted_at: at });
        for (const [fund_id, account, pence] of lines)
          await add('line', { journal_id: journal, fund_id, account, pence });
        return journal;
      };

      const account = `acct_Example${site}`;
      const recipient = await two('recipient', {
        legal_name: 'Example Trust (fictional)',
        register: 'england_wales',
        register_number: `000000${site}`,
        hmrc_ref: 'ZZ00000',
        provider_account: account,
        bank_ending: '0000',
        authority: 'Fictional minutes for testing',
        test: !who.realMoney,
      });
      const general = '10000000-0000-7000-8000-0000000000' + site;
      await two('fund', {
        id: general,
        name: 'General fund',
        kind: 'general',
        rules: 'Running the mosque and its services',
        fees_from: general,
        gift_aid_to: general,
      });
      const zakat = '20000000-0000-7000-8000-0000000000' + site;
      await two('fund', {
        id: zakat,
        name: 'Zakat',
        kind: 'zakat',
        rules: 'Paid out as the named person decided',
        decided_by: 'Example Scholar (fictional)',
        decision: 'Fictional letter for testing',
        fees_from: general,
        gift_aid_to: general,
      });
      const campaign = await two('campaign', {
        fund_id: zakat,
        title: 'Zakat at Example Mosque',
        about: 'A fictional campaign for testing',
        opens_at: at,
        closes_at: new Date(Date.parse(at) + 300 * 86_400_000).toISOString(),
        least_pence: 100,
        most_pence: 1_000_000,
      });
      const gift = await add('gift', {
        campaign_id: campaign,
        fund_id: zakat,
        recipient_id: recipient,
        reference_hash: sha256(`gift ${site}`),
        pence: 10_000,
        created_at: at,
      });
      await add('declaration', {
        id: gift,
        first_name: 'Secretname',
        last_name: 'Donor',
        house: '1',
        postcode: 'ZZ1 1ZZ',
        wording: 'Words for Example Trust (fictional)',
        given_at: at,
      });
      const payment = `pi_example_${site}`;
      await c.query(
        `update finance.gift set session_ref = $1, status = 'paid', payment_ref = $2, paid_at = $3 where id = $4`,
        [`cs_example_${site}`, payment, at, gift],
      );
      const gave = await book(
        { kind: 'gift', source: `payment:${payment}`, gift_id: gift, booked_on: day },
        [
          [zakat, 'provider', 10_000],
          [zakat, 'donations', -10_000],
        ],
      );
      await add('event', {
        id: `evt_example_${site}`,
        account,
        type: 'checkout.session.completed',
        facts: {},
        happened_at: at,
        received_at: at,
      });
      const deposit = await add('deposit', {
        id: `po_example_${site}`,
        pence: 9_700,
        arrives_on: day,
        seen_at: at,
      });
      await add('deposit_item', {
        id: `txn_example_${site}`,
        deposit_id: deposit,
        kind: 'charge',
        pence: 10_000,
        fee_pence: 300,
        source: `payment:${payment}`,
        journal_id: gave,
      });
      await c.query(`update finance.deposit set status = 'posted' where id = $1`, [deposit]);
      const banked = await book({ kind: 'deposit', source: `deposit:${deposit}`, booked_on: day }, [
        [zakat, 'provider', -10_000],
        [zakat, 'bank', 10_000],
        [general, 'bank', -300],
        [general, 'fees', 300],
      ]);
      const claim = await two('claim', { hmrc_ref: 'taken from the charity' });
      await be(who.treasurer);
      await c.query('update finance.claim set sent_on = $1 where id = $2', [day, claim]);
      const enter = async (
        row: Record<string, unknown> & { pence: number },
        parts: Record<string, number>,
        also = '',
      ) => {
        const entry = await prepare('entry', row);
        for (const [fund_id, pence] of Object.entries(parts))
          await add('entry_part', { entry_id: entry, fund_id, pence }, 'entry_id');
        return approve('entry', entry, also);
      };
      await enter(
        { kind: 'gift_aid', claim_id: claim, purpose: 'Gift Aid received', pence: 2_500 },
        { [general]: 2_500 },
      );
      const spent = await enter(
        { kind: 'payment_out', payee: 'Example Charity', purpose: 'Zakat paid out', pence: 4_000 },
        { [zakat]: 4_000 },
        ', independent = true',
      );
      const statement = await prepare('statement', {
        from_on: day,
        to_on: day,
        opening_pence: 0,
        closing_pence: 9_700,
      });
      const line = await add('statement_line', {
        statement_id: statement,
        on_day: day,
        text: 'PAYOUT',
        pence: 9_700,
      });
      await c.query('update finance.statement_line set journal_id = $1 where id = $2', [
        banked,
        line,
      ]);
      const { rows } = await c.query<{ id: string }>(
        `select id from finance.journal where mosque_id = $1 and kind = 'entry'`,
        [mosqueId],
      );
      for (const { id } of rows)
        await add(
          'open_item',
          { statement_id: statement, journal_id: id, explanation: 'Not at the bank yet' },
          'journal_id',
        );
      return { recipient, general, zakat, campaign, gift, payment, claim, spent, statement };
    },
    'finance:prepare',
  );
}

export async function insertShift(
  db: pg.Pool | pg.Client,
  site: 'a1' | 'a2' | 'b1',
  o: { startsAt: string; endsAt: string; people?: number; role?: string },
  createdBy: string,
): Promise<string> {
  const { orgId, mosqueId } = siteOf(site);
  const { rows } = await db.query<{ id: string }>(
    `insert into participation.shift (org_id, mosque_id, role, meet, starts_at, ends_at, people, created_by, created_at)
     values ($1,$2,$3,'Main door',$4,$5,$6,$7,now()) returning id`,
    [orgId, mosqueId, o.role ?? 'Door welcome', o.startsAt, o.endsAt, o.people ?? 2, createdBy],
  );
  return rows[0]?.id ?? '';
}
