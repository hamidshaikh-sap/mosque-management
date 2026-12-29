import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { OperatorInput, SiteInput } from '@mosque/contracts';
import { Database, type Credential, type Tx } from '@mosque/db';
import { mosque, organisation } from '@mosque/db/schema/registry';
import { site } from '@mosque/db/schema/pub';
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
    return this.database.withNetwork(credential, 'registry:status', async ({ db }) => {
      const orgs = await db.select().from(organisation).orderBy(asc(organisation.name));
      const sites = await db.select().from(mosque).orderBy(asc(mosque.name));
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
        .set(status === 'verified' ? verified : { status })
        .where(eq(organisation.id, orgId))
        .returning({ id: organisation.id });
      if (!row) throw notFound('This operator');
      await showOrHide(tx.db, eq(mosque.orgId, orgId));
      await tx.audit(`operator.${status}`, orgId, { note });
      return { ok: true as const };
    });
  }

  createSite(credential: Credential, orgId: string, input: z.output<typeof SiteInput>) {
    return this.database.withNetwork(credential, 'registry:verify', async (tx) => {
      const [org] = await tx.db
        .select({ id: organisation.id })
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
            .returning({ id: mosque.id }),
      );
      if (!row) throw new Error('site was not created');
      await tx.audit('site.created', row.id, { orgId });
      return row;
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
      const [row] = await tx.db
        .select({ m: mosque, org: organisation })
        .from(mosque)
        .innerJoin(organisation, eq(organisation.id, mosque.orgId))
        .where(eq(mosque.id, mosqueId))
        .for('update');
      if (!row) throw notFound('This mosque');
      if (status === 'listed' && row.org.status !== 'verified')
        throw new ApiProblem(
          409,
          'operator_not_verified',
          'Verify the operator before listing its mosque.',
        );
      await tx.db.update(mosque).set({ status }).where(eq(mosque.id, mosqueId));
      if (status === 'listed') await publishSite(tx.db, { ...row.m, status }, row.org.name, tx.now);
      await showOrHide(tx.db, eq(mosque.id, mosqueId));
      await tx.audit(`site.${status}`, mosqueId, { orgId: row.m.orgId, note });
      return { ok: true as const };
    });
  }
}

/** Copy what visitors may see. Later profile edits go through the site's own scope. */
export async function publishSite(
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
    .values({ mosqueId: m.id, orgId: m.orgId, ...shown })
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
