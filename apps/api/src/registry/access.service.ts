import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { InvitationInput } from '@mosque/contracts';
import { Database, sha256, type Credential, type WideTx } from '@mosque/db';
import { invitation, mosque, organisation, person, roleGrant } from '@mosque/db/schema/registry';
import { ROLES, type Role } from '@mosque/domain';
import { CONFIG, type Config } from '../config.js';
import { ApiProblem, notFound } from '../http/problem.js';

type Invite = z.output<typeof InvitationInput>;
type Scope = { level: 'operator' | 'mosque'; orgId: string; mosqueId: string | null };
const INVITATION_MS = 7 * 86_400_000;
const MAX_GRANT_MS = 366 * 86_400_000;

/**
 * Who has access and who was offered it. Each level appoints and removes only the
 * level below: network → operator administrators → site administrators → everyone else.
 */
@Injectable()
export class AccessService {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly database: Database,
  ) {}

  // One site
  listAtSite(credential: Credential, mosqueId: string) {
    return this.database.withSite(credential, mosqueId, 'site:grants', (tx) =>
      list(tx, eq(roleGrant.mosqueId, mosqueId), eq(invitation.mosqueId, mosqueId)),
    );
  }
  invite(credential: Credential, mosqueId: string, input: Invite) {
    return this.database.withSite(credential, mosqueId, 'site:grants', (tx) => {
      if (ROLES[input.role] !== 'mosque' || input.role === 'site_admin')
        throw new ApiProblem(
          422,
          'role_not_yours',
          'A site administrator cannot give this role. Ask the operator.',
        );
      return this.create(tx, { level: 'mosque', orgId: tx.orgId, mosqueId }, input);
    });
  }
  revokeAtSite(credential: Credential, mosqueId: string, grantId: string) {
    return this.database.withSite(credential, mosqueId, 'site:grants', async (tx) => {
      const [row] = await tx.db
        .select({ role: roleGrant.role, personId: roleGrant.personId })
        .from(roleGrant)
        .where(and(eq(roleGrant.id, grantId), eq(roleGrant.mosqueId, mosqueId)));
      if (row?.role === 'site_admin' && row.personId !== tx.actor.personId)
        throw new ApiProblem(
          403,
          'role_not_yours',
          'Only the operator can remove another site administrator.',
        );
      return revoke(tx, grantId, eq(roleGrant.mosqueId, mosqueId));
    });
  }
  cancelAtSite(credential: Credential, mosqueId: string, id: string) {
    return this.database.withSite(credential, mosqueId, 'site:grants', async (tx) => {
      const here = eq(invitation.mosqueId, mosqueId);
      const [row] = await tx.db
        .select({ role: invitation.role })
        .from(invitation)
        .where(and(eq(invitation.id, id), here));
      if (row?.role === 'site_admin')
        throw new ApiProblem(
          403,
          'role_not_yours',
          'The operator sent this invitation. Ask them to cancel it.',
        );
      return cancel(tx, id, here);
    });
  }

  // Site administrators, by their operator
  operator(credential: Credential, orgId: string) {
    return this.database.withOperator(credential, orgId, 'operator:policy', async (tx) => {
      const [org] = await tx.db
        .select({ id: organisation.id, name: organisation.name, status: organisation.status })
        .from(organisation)
        .where(eq(organisation.id, orgId));
      if (!org) throw notFound('This operator');
      const sites = await tx.db
        .select({
          id: mosque.id,
          name: mosque.name,
          slug: mosque.slug,
          locality: mosque.locality,
          status: mosque.status,
        })
        .from(mosque)
        .where(eq(mosque.orgId, orgId))
        .orderBy(asc(mosque.name));
      return { ...org, sites };
    });
  }
  listForOperator(credential: Credential, orgId: string) {
    return this.database.withOperator(credential, orgId, 'operator:admins', (tx) =>
      list(tx, siteAdmins(orgId), adminInvitations(orgId)),
    );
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
        .select({ status: mosque.status })
        .from(mosque)
        .where(and(eq(mosque.id, mosqueId), eq(mosque.orgId, orgId)));
      if (!found) throw notFound('This mosque');
      if (found.status === 'suspended')
        throw new ApiProblem(
          409,
          'suspended',
          'This mosque is suspended. Contact the network team.',
        );
      return this.create(tx, { level: 'mosque', orgId, mosqueId }, input);
    });
  }
  revokeForOperator(credential: Credential, orgId: string, grantId: string) {
    return this.database.withOperator(credential, orgId, 'operator:admins', (tx) =>
      revoke(tx, grantId, siteAdmins(orgId)),
    );
  }
  cancelForOperator(credential: Credential, orgId: string, id: string) {
    return this.database.withOperator(credential, orgId, 'operator:admins', (tx) =>
      cancel(tx, id, adminInvitations(orgId)),
    );
  }

  // Operator administrators, by the network
  listForNetwork(credential: Credential, orgId: string) {
    return this.database.withNetwork(credential, 'registry:verify', (tx) =>
      list(tx, operatorAdmins(orgId), operatorInvitations(orgId)),
    );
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
      return this.create(tx, { level: 'operator', orgId, mosqueId: null }, input);
    });
  }
  revokeForNetwork(credential: Credential, orgId: string, grantId: string) {
    return this.database.withNetwork(credential, 'registry:suspend', (tx) =>
      revoke(tx, grantId, operatorAdmins(orgId)),
    );
  }
  cancelForNetwork(credential: Credential, orgId: string, id: string) {
    return this.database.withNetwork(credential, 'registry:suspend', (tx) =>
      cancel(tx, id, operatorInvitations(orgId)),
    );
  }

  private async create(tx: WideTx, scope: Scope, input: Invite) {
    const email = input.email.toLowerCase();
    const until = new Date(input.grantExpiresAt);
    if (until <= tx.now || until.getTime() - tx.now.getTime() > MAX_GRANT_MS)
      throw new ApiProblem(
        422,
        'bad_expiry',
        'Access must end within one year. Choose a date in that time.',
      );
    const [me] = await tx.db
      .select({ email: person.email })
      .from(person)
      .where(eq(person.id, tx.actor.personId));
    if (me?.email === email)
      throw new ApiProblem(
        422,
        'own_address',
        'You cannot invite yourself. Ask another administrator.',
      );
    // One open link for each person and role, so an earlier copy cannot be used later.
    const place = and(
      eq(invitation.orgId, scope.orgId),
      sql`${invitation.mosqueId} is not distinct from ${scope.mosqueId}`,
    );
    await cancelOpen(tx, and(place, eq(invitation.email, email), eq(invitation.role, input.role)));
    const link = randomBytes(32).toString('base64url');
    const expiresAt = new Date(tx.now.getTime() + INVITATION_MS);
    const [row] = await tx.db
      .insert(invitation)
      .values({
        ...scope,
        role: input.role,
        email,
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
      link: `${this.config.STAFF_ORIGIN}/v1/auth/login?invitation=${link}`,
      expiresAt: expiresAt.toISOString(),
    };
  }
}

const siteAdmins = (orgId: string) =>
  and(eq(roleGrant.orgId, orgId), eq(roleGrant.role, 'site_admin'));
const adminInvitations = (orgId: string) =>
  and(eq(invitation.orgId, orgId), eq(invitation.role, 'site_admin'));
const operatorAdmins = (orgId: string) =>
  and(eq(roleGrant.orgId, orgId), eq(roleGrant.level, 'operator'));
const operatorInvitations = (orgId: string) =>
  and(eq(invitation.orgId, orgId), eq(invitation.level, 'operator'));
const open = and(isNull(invitation.acceptedAt), isNull(invitation.cancelledAt));

async function list(tx: WideTx, grants: SQL | undefined, invitations: SQL | undefined) {
  const held = await tx.db
    .select({ g: roleGrant, name: person.displayName })
    .from(roleGrant)
    .innerJoin(person, eq(person.id, roleGrant.personId))
    .where(grants)
    .orderBy(desc(roleGrant.grantedAt), desc(roleGrant.id))
    .limit(500);
  const offered = await tx.db
    .select({ i: invitation, by: person.displayName })
    .from(invitation)
    .leftJoin(person, eq(person.id, invitation.createdBy))
    .where(and(invitations, open, gt(invitation.expiresAt, tx.now)))
    .orderBy(desc(invitation.id))
    .limit(500);
  return {
    grants: held.map(({ g, name }) => ({
      id: g.id,
      mosqueId: g.mosqueId,
      person: name,
      mine: g.personId === tx.actor.personId,
      role: g.role as Role,
      reason: g.reason,
      grantedAt: g.grantedAt.toISOString(),
      expiresAt: g.expiresAt.toISOString(),
      revokedAt: g.revokedAt?.toISOString() ?? null,
    })),
    invitations: offered.map(({ i, by }) => ({
      id: i.id,
      mosqueId: i.mosqueId,
      role: i.role as Role,
      email: i.email,
      reason: i.reason,
      invitedBy: by ?? 'Former colleague',
      expiresAt: i.expiresAt.toISOString(),
    })),
  };
}

async function revoke(tx: WideTx, grantId: string, within: SQL | undefined) {
  const [held] = await tx.db
    .select({
      role: roleGrant.role,
      personId: roleGrant.personId,
      orgId: roleGrant.orgId,
      mosqueId: roleGrant.mosqueId,
    })
    .from(roleGrant)
    .where(and(eq(roleGrant.id, grantId), within, isNull(roleGrant.revokedAt)));
  if (!held?.orgId) throw notFound('This active grant');
  // Links this person sent, or was sent, end with the access they came from. They are taken
  // before the grant, as accepting one does, so a removal and an acceptance cannot block each
  // other.
  const [who] = await tx.db
    .select({ email: person.email })
    .from(person)
    .where(eq(person.id, held.personId));
  const theirs = [
    ...(who?.email ? [eq(invitation.email, who.email)] : []),
    ...(held.role === 'site_admin' ? [eq(invitation.createdBy, held.personId)] : []),
  ];
  if (theirs.length)
    await cancelOpen(
      tx,
      and(
        eq(invitation.orgId, held.orgId),
        sql`${invitation.mosqueId} is not distinct from ${held.mosqueId}`,
        or(...theirs),
      ),
    );
  // A renewal accepted a moment ago replaced the grant that was asked about. End that one too.
  const ended = await tx.db
    .update(roleGrant)
    .set({ revokedAt: tx.now, revokedBy: tx.actor.personId })
    .where(
      and(
        within,
        eq(roleGrant.personId, held.personId),
        eq(roleGrant.role, held.role),
        sql`${roleGrant.mosqueId} is not distinct from ${held.mosqueId}`,
        isNull(roleGrant.revokedAt),
      ),
    )
    .returning({ id: roleGrant.id });
  if (ended.length === 0) throw notFound('This active grant');
  for (const { id } of ended) await tx.audit('grant.revoked', id, { role: held.role });
  return { ok: true as const };
}

async function cancelOpen(tx: WideTx, which: SQL | undefined): Promise<number> {
  // Taken in one order, so two removals that share links wait for each other.
  const found = await tx.db
    .select({ id: invitation.id })
    .from(invitation)
    .where(and(which, open))
    .orderBy(invitation.id)
    .for('update');
  if (found.length === 0) return 0;
  const rows = await tx.db
    .update(invitation)
    .set({ cancelledAt: tx.now, cancelledBy: tx.actor.personId })
    .where(
      inArray(
        invitation.id,
        found.map((f) => f.id),
      ),
    )
    .returning({ id: invitation.id });
  for (const row of rows) await tx.audit('invitation.cancelled', row.id);
  return rows.length;
}

async function cancel(tx: WideTx, id: string, within: SQL | undefined) {
  if (!(await cancelOpen(tx, and(eq(invitation.id, id), within))))
    throw notFound('This open invitation');
  return { ok: true as const };
}
