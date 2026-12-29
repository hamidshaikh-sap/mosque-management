import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, lt } from 'drizzle-orm';
import type { z } from 'zod';
import {
  type InvitationInput,
  LANGUAGES,
  type ModuleUpdate,
  type SiteProfileUpdate,
} from '@mosque/contracts';
import { Database, sha256, type Credential, type Module, type Tx } from '@mosque/db';
import {
  invitation,
  moduleState,
  mosque,
  organisation,
  person,
  roleGrant,
} from '@mosque/db/schema/registry';
import { audit } from '@mosque/db/schema/ops';
import { site } from '@mosque/db/schema/pub';
import { ROLES, type Role } from '@mosque/domain';
import { CONFIG, type Config } from '../config.js';
import { ApiProblem, notFound } from '../http/problem.js';
import { publishSite } from './network.service.js';
import { decodeCursor, pageOf, UUID } from './shared.js';

type Invite = z.output<typeof InvitationInput>;
const INVITATION_MS = 7 * 86_400_000;
const MAX_GRANT_MS = 366 * 86_400_000;
const MODULES: readonly Module[] = ['community', 'operations', 'education', 'care', 'finance'];

@Injectable()
export class SiteService {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly database: Database,
  ) {}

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
      const [shown] = await tx.db
        .select({ id: site.mosqueId })
        .from(site)
        .where(eq(site.mosqueId, mosqueId));
      if (shown && org) await publishSite(tx.db, row, org.name, tx.now);
      await tx.audit('site.profile_changed', mosqueId, { fields: Object.keys(changes) });
      return profile(row);
    });
  }

  grants(credential: Credential, mosqueId: string) {
    return this.database.withSite(credential, mosqueId, 'site:grants', async ({ db }) => {
      const rows = await db
        .select({ g: roleGrant, name: person.displayName })
        .from(roleGrant)
        .innerJoin(person, eq(person.id, roleGrant.personId))
        .where(eq(roleGrant.mosqueId, mosqueId))
        .orderBy(desc(roleGrant.grantedAt))
        .limit(500);
      return {
        items: rows.map(({ g, name }) => ({
          id: g.id,
          person: name,
          role: g.role as Role,
          reason: g.reason,
          grantedAt: g.grantedAt.toISOString(),
          expiresAt: g.expiresAt.toISOString(),
          revokedAt: g.revokedAt?.toISOString() ?? null,
        })),
      };
    });
  }

  revoke(credential: Credential, mosqueId: string, grantId: string) {
    return this.database.withSite(credential, mosqueId, 'site:grants', async (tx) => {
      const [row] = await tx.db
        .update(roleGrant)
        .set({ revokedAt: tx.now, revokedBy: tx.actor.personId })
        .where(
          and(
            eq(roleGrant.id, grantId),
            eq(roleGrant.mosqueId, mosqueId),
            isNull(roleGrant.revokedAt),
          ),
        )
        .returning({ role: roleGrant.role });
      if (!row) throw notFound('This active grant');
      await tx.audit('grant.revoked', grantId, { role: row.role });
      return { ok: true as const };
    });
  }

  invite(credential: Credential, mosqueId: string, input: Invite) {
    return this.database.withSite(credential, mosqueId, 'site:grants', async (tx) => {
      if (ROLES[input.role] !== 'mosque' || input.role === 'site_admin')
        throw new ApiProblem(
          422,
          'role_not_yours',
          'A site administrator cannot give this role. Ask the operator.',
        );
      return createInvitation(
        this.config,
        tx,
        { level: 'mosque', orgId: tx.orgId, mosqueId },
        input,
      );
    });
  }

  inviteSiteAdmin(credential: Credential, orgId: string, mosqueId: string, input: Invite) {
    return this.database.withOperator(credential, orgId, 'operator:admins', async (tx) => {
      if (input.role !== 'site_admin')
        throw new ApiProblem(
          422,
          'role_not_yours',
          'An operator appoints site administrators only. They give the other roles.',
        );
      const [found] = await tx.db
        .select({ id: mosque.id })
        .from(mosque)
        .where(and(eq(mosque.id, mosqueId), eq(mosque.orgId, orgId)));
      if (!found) throw notFound('This mosque');
      return createInvitation(this.config, tx, { level: 'mosque', orgId, mosqueId }, input);
    });
  }

  inviteOperatorAdmin(credential: Credential, orgId: string, input: Invite) {
    return this.database.withNetwork(credential, 'registry:verify', async (tx) => {
      if (input.role !== 'operator_admin')
        throw new ApiProblem(
          422,
          'role_not_yours',
          'The network appoints operator administrators only.',
        );
      const [org] = await tx.db
        .select({ status: organisation.status })
        .from(organisation)
        .where(eq(organisation.id, orgId));
      if (!org) throw notFound('This operator');
      if (org.status !== 'verified')
        throw new ApiProblem(
          409,
          'operator_not_verified',
          'Verify the operator before you invite its administrator.',
        );
      return createInvitation(this.config, tx, { level: 'operator', orgId, mosqueId: null }, input);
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

interface Inviter {
  db: Tx;
  now: Date;
  actor: { personId: string };
  audit(action: string, subject: string, detail?: Record<string, unknown>): Promise<void>;
}

async function createInvitation(
  config: Config,
  tx: Inviter,
  scope: { level: 'operator' | 'mosque'; orgId: string; mosqueId: string | null },
  input: Invite,
) {
  const until = new Date(input.grantExpiresAt);
  if (until <= tx.now || until.getTime() - tx.now.getTime() > MAX_GRANT_MS)
    throw new ApiProblem(
      422,
      'bad_expiry',
      'Access must end within one year. Choose a date in that time.',
    );
  const link = randomBytes(32).toString('base64url');
  const expiresAt = new Date(tx.now.getTime() + INVITATION_MS);
  const [row] = await tx.db
    .insert(invitation)
    .values({
      ...scope,
      role: input.role,
      email: input.email.toLowerCase(),
      reason: input.reason,
      tokenHash: sha256(link),
      grantExpiresAt: until,
      expiresAt,
      createdBy: tx.actor.personId,
      createdAt: tx.now,
    })
    .returning({ id: invitation.id });
  if (!row) throw new Error('invitation was not created');
  // The address stays out of the audit log; the invitation row holds it.
  await tx.audit('invitation.created', row.id, {
    role: input.role,
    grantExpiresAt: until.toISOString(),
  });
  return {
    id: row.id,
    link: `${config.STAFF_ORIGIN}/v1/auth/login?invitation=${link}`,
    expiresAt: expiresAt.toISOString(),
  };
}
