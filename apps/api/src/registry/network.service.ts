import { Injectable } from '@nestjs/common';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { OperatorInput, SiteInput } from '@mosque/contracts';
import { Database, type Credential, type Tx } from '@mosque/db';
import { mosque, organisation } from '@mosque/db/schema/registry';
import { day, site } from '@mosque/db/schema/pub';
import { addDays, endOfLocalDay, localDateAt } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { uniqueAs } from './shared.js';

const UNKNOWN = {
  womensSpace: 'unknown',
  familySpace: 'unknown',
  stepFreeAccess: 'unknown',
  accessibleWashroom: 'unknown',
  parking: 'unknown',
  wudu: 'unknown',
} as const;

/** Registry work for the network team: who exists and whether they are live. No site records. */
@Injectable()
export class NetworkService {
  constructor(private readonly database: Database) {}

  list(credential: Credential) {
    return this.database.withNetwork(credential, 'registry:status', async (tx) => {
      const { db } = tx;
      const orgs = await db.select().from(organisation).orderBy(asc(organisation.name));
      const sites = await db.select().from(mosque).orderBy(asc(mosque.name));
      const today = localDateAt(tx.now.getTime());
      const days = await db
        .select({
          id: day.mosqueId,
          date: day.localDate,
          withdrawn: sql<boolean>`${day.day} is null`,
          sourceExpiresAt: day.sourceExpiresAt,
        })
        .from(day)
        .where(gte(day.localDate, today))
        .orderBy(asc(day.localDate));
      return {
        items: orgs.map((o) => ({
          id: o.id,
          name: o.name,
          legalName: o.legalName,
          nation: o.nation,
          registerNumber: o.registerNumber,
          privacyContact: o.privacyContact,
          status: o.status,
          verifiedAt: o.verifiedAt?.toISOString() ?? null,
          sites: sites
            .filter((s) => s.orgId === o.id)
            .map((s) => ({
              id: s.id,
              name: s.name,
              slug: s.slug,
              locality: s.locality,
              status: s.status,
              timetable: health(
                days.filter((d) => d.id === s.id),
                today,
                tx.now,
              ),
            })),
        })),
      };
    });
  }

  createOperator(credential: Credential, input: z.output<typeof OperatorInput>) {
    return this.database.withNetwork(credential, 'registry:verify', async (tx) => {
      const [row] = await tx.db
        .insert(organisation)
        .values({ ...input, registerNumber: input.registerNumber ?? null })
        .returning({ id: organisation.id });
      if (!row) throw new Error('operator was not created');
      await tx.audit('operator.created', row.id);
      return row;
    });
  }

  setOperatorStatus(
    credential: Credential,
    orgId: string,
    status: 'verified' | 'suspended',
    note: string,
  ) {
    const permission = status === 'suspended' ? 'registry:suspend' : 'registry:verify';
    return this.database.withNetwork(credential, permission, async (tx) => {
      const verified = {
        status,
        verifiedBy: tx.actor.personId,
        verifiedAt: tx.now,
        verificationNote: note,
      } as const;
      const [row] = await tx.db
        .update(organisation)
        .set({ ...(status === 'verified' ? verified : { status }), statusNote: note })
        .where(eq(organisation.id, orgId))
        .returning({ id: organisation.id });
      if (!row) throw notFound('This operator');
      // Waits for writes in progress at these sites, and stops new ones.
      await tx.db
        .select({ id: mosque.id })
        .from(mosque)
        .where(eq(mosque.orgId, orgId))
        .orderBy(asc(mosque.id))
        .for('update');
      await showOrHide(tx.db, eq(mosque.orgId, orgId));
      await tx.audit(`operator.${status}`, orgId);
      return { ok: true as const };
    });
  }

  createSite(credential: Credential, orgId: string, input: z.output<typeof SiteInput>) {
    return this.database.withNetwork(credential, 'registry:verify', async (tx) => {
      const [org] = await tx.db
        .select({ name: organisation.name })
        .from(organisation)
        .where(eq(organisation.id, orgId));
      if (!org) throw notFound('This operator');
      const [row] = await uniqueAs(
        'slug_taken',
        'Another mosque already uses this web address.',
        () =>
          tx.db
            .insert(mosque)
            .values({ ...input, orgId, facilities: UNKNOWN })
            .returning(),
      );
      if (!row) throw new Error('site was not created');
      await projectSite(tx.db, row, org.name, tx.now);
      await tx.audit('site.created', row.id, { orgId });
      return { id: row.id };
    });
  }

  setSiteStatus(
    credential: Credential,
    mosqueId: string,
    status: 'listed' | 'suspended',
    note: string,
  ) {
    const permission = status === 'suspended' ? 'registry:suspend' : 'registry:verify';
    return this.database.withNetwork(credential, permission, async (tx) => {
      const [held] = await tx.db
        .select({ id: mosque.id })
        .from(mosque)
        .where(eq(mosque.id, mosqueId))
        .for('update');
      if (!held) throw notFound('This mosque');
      const [row] = await tx.db
        .select({ orgId: mosque.orgId, orgStatus: organisation.status })
        .from(mosque)
        .innerJoin(organisation, eq(organisation.id, mosque.orgId))
        .where(eq(mosque.id, mosqueId));
      if (!row) throw notFound('This mosque');
      if (status === 'listed' && row.orgStatus !== 'verified')
        throw new ApiProblem(
          409,
          'operator_not_verified',
          'Verify the operator before listing its mosque.',
        );
      await tx.db.update(mosque).set({ status, statusNote: note }).where(eq(mosque.id, mosqueId));
      await showOrHide(tx.db, eq(mosque.id, mosqueId));
      await tx.audit(`site.${status}`, mosqueId, { orgId: row.orgId });
      return { ok: true as const };
    });
  }
}

/** Copy what visitors may see. A new row stays hidden until the site is listed. */
export async function projectSite(
  db: Tx,
  m: typeof mosque.$inferSelect,
  operatorName: string,
  now: Date,
) {
  const shown = {
    slug: m.slug,
    name: m.name,
    operatorName,
    locality: m.locality,
    outward: m.outward,
    address: m.address,
    phone: m.phone,
    zone: m.zone,
    languages: m.languages,
    facilities: m.facilities,
    visit: m.visit,
    updatedAt: now,
  };
  await db
    .insert(site)
    .values({ mosqueId: m.id, orgId: m.orgId, visible: false, ...shown })
    .onConflictDoUpdate({ target: site.mosqueId, set: shown });
}

/** Visitors see a site only while it is listed and its operator is verified. */
async function showOrHide(db: Tx, which: ReturnType<typeof eq>) {
  const rows = await db
    .select({ id: mosque.id, site: mosque.status, org: organisation.status })
    .from(mosque)
    .innerJoin(organisation, eq(organisation.id, mosque.orgId))
    .where(and(which));
  for (const r of rows) {
    await db
      .update(site)
      .set({ visible: r.site === 'listed' && r.org === 'verified' })
      .where(eq(site.mosqueId, r.id));
  }
}

interface DayHealth {
  date: string;
  withdrawn: boolean;
  sourceExpiresAt: Date | null;
}
/** How far ahead visitors can rely on this site. Dates and status only; no times. */
export function health(days: DayHealth[], today: string, now: Date) {
  const first = days.find((d) => d.date === today);
  let next = today;
  for (const d of days) {
    // A source that ends during a day hides that day's times before it is over.
    const lasts = !d.sourceExpiresAt || d.sourceExpiresAt.getTime() >= endOfLocalDay(d.date);
    if (d.date === next && !d.withdrawn && lasts) next = addDays(next, 1);
  }
  return {
    today: statusOf(first, now),
    approvedThrough: next === today ? null : addDays(next, -1),
  };
}

function statusOf(day: DayHealth | undefined, now: Date) {
  if (!day) return 'missing' as const;
  if (day.withdrawn) return 'withdrawn' as const;
  // Visitors stop seeing the times at this moment, so the network must not call them approved.
  return day.sourceExpiresAt && day.sourceExpiresAt <= now
    ? ('expired' as const)
    : ('approved' as const);
}
