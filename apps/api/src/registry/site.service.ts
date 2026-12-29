import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { LANGUAGES, type ModuleUpdate, type SiteProfileUpdate } from '@mosque/contracts';
import { Database, type Credential, type Module, type Tx } from '@mosque/db';
import { moduleState, mosque, organisation, person } from '@mosque/db/schema/registry';
import { audit } from '@mosque/db/schema/ops';
import { ApiProblem, notFound } from '../http/problem.js';
import { projectSite } from './network.service.js';
import { decodeCursor, pageOf, UUID } from './shared.js';

const MODULES: readonly Module[] = ['community', 'operations', 'education', 'care', 'finance'];

@Injectable()
export class SiteService {
  constructor(private readonly database: Database) {}

  get(credential: Credential, mosqueId: string) {
    return this.database.withSite(credential, mosqueId, 'site:read', async ({ db }) =>
      profile(await one(db, mosqueId)),
    );
  }

  update(credential: Credential, mosqueId: string, input: z.output<typeof SiteProfileUpdate>) {
    return this.database.withSite(credential, mosqueId, 'site:profile', async (tx) => {
      const changes = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      if (Object.keys(changes).length)
        await tx.db.update(mosque).set(changes).where(eq(mosque.id, mosqueId));
      const row = await one(tx.db, mosqueId);
      const [org] = await tx.db
        .select({ name: organisation.name })
        .from(organisation)
        .where(eq(organisation.id, tx.orgId));
      if (org) await projectSite(tx.db, row, org.name, tx.now);
      await tx.audit('site.profile_changed', mosqueId, { fields: Object.keys(changes) });
      return profile(row);
    });
  }

  audit(
    credential: Credential,
    mosqueId: string,
    query: { cursor?: string | undefined; limit: number },
  ) {
    return this.database.withSite(credential, mosqueId, 'site:audit', async ({ db }) => {
      const before = decodeCursor(query.cursor, UUID);
      const found = await db
        .select({ a: audit, id: audit.id, name: person.displayName })
        .from(audit)
        .leftJoin(person, eq(person.id, audit.actorId))
        .where(and(eq(audit.mosqueId, mosqueId), before ? lt(audit.id, before) : undefined))
        .orderBy(desc(audit.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      return {
        items: rows.map(({ a, name }) => ({
          id: a.id,
          at: a.at.toISOString(),
          actor: name,
          action: a.action,
          subject: a.subject,
          detail: a.detail,
        })),
        nextCursor,
      };
    });
  }

  modules(credential: Credential, mosqueId: string) {
    return this.database.withSite(credential, mosqueId, 'site:read', async ({ db }) => {
      const rows = await db
        .select()
        .from(moduleState)
        .where(eq(moduleState.mosqueId, mosqueId))
        .orderBy(asc(moduleState.module));
      return {
        items: MODULES.map((module) =>
          moduleView(
            module,
            rows.find((r) => r.module === module),
          ),
        ),
      };
    });
  }

  setModule(
    credential: Credential,
    mosqueId: string,
    module: Module,
    input: z.output<typeof ModuleUpdate>,
  ) {
    return this.database.withSite(credential, mosqueId, 'site:modules', async (tx) => {
      if (input.enabled && new Date(input.reviewDue) <= tx.now)
        throw new ApiProblem(422, 'review_in_past', 'Choose a future review date.');
      if (module === 'care' && !input.enabled && !input.peopleWait) await nobodyWaits(tx.db);
      const approval = input.enabled
        ? {
            approvedByName: input.approvedByName,
            approvedByRole: input.approvedByRole,
            evidence: input.evidence,
            reviewDue: new Date(input.reviewDue),
          }
        : {};
      const values = {
        enabled: input.enabled,
        ...approval,
        changedBy: tx.actor.personId,
        changedAt: tx.now,
      };
      const [row] = await tx.db
        .insert(moduleState)
        .values({ orgId: tx.orgId, mosqueId, module, ...values })
        .onConflictDoUpdate({ target: [moduleState.mosqueId, moduleState.module], set: values })
        .returning();
      await tx.audit(input.enabled ? 'module.enabled' : 'module.disabled', module);
      return moduleView(module, row);
    });
  }
}

async function one(db: Tx, mosqueId: string) {
  const [row] = await db.select().from(mosque).where(eq(mosque.id, mosqueId));
  if (!row) throw notFound('This mosque');
  return row;
}

/** Switched off, nobody can open a case or hears that a call is late. The number is all that shows. */
async function nobodyWaits(db: Tx) {
  const { rows } = await db.execute<{ open: number }>(sql`select app.open_cases() as open`);
  const open = rows[0]?.open ?? 0;
  if (open > 0)
    throw new ApiProblem(
      409,
      'people_wait',
      `Requests that are still open: ${open}. While this is off, nobody can call these people or see that they wait. Ask the care lead to finish or take back each one first.`,
    );
}

const profile = (m: typeof mosque.$inferSelect) => ({
  id: m.id,
  orgId: m.orgId,
  slug: m.slug,
  name: m.name,
  locality: m.locality,
  outward: m.outward,
  address: m.address,
  phone: m.phone,
  languages: LANGUAGES.filter((l) => m.languages.includes(l)),
  facilities: m.facilities,
  visit: m.visit,
  status: m.status,
});

const moduleView = (module: Module, row?: typeof moduleState.$inferSelect) => ({
  module,
  enabled: row?.enabled ?? false,
  approvedByName: row?.approvedByName ?? null,
  approvedByRole: row?.approvedByRole ?? null,
  evidence: row?.evidence ?? null,
  reviewDue: row?.reviewDue?.toISOString() ?? null,
});
