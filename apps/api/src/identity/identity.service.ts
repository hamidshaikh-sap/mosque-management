import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { Database, IDLE_MS, setContext, sha256, type Credential, type Tx } from '@mosque/db';
import {
  invitation,
  loginAttempt,
  mosque,
  organisation,
  person,
  roleGrant,
  session,
} from '@mosque/db/schema/registry';
import {
  isAllowed,
  PERMISSIONS,
  type Grant,
  type Permission,
  type Role,
  type Target,
} from '@mosque/domain';
import { CONFIG, type Config } from '../config.js';
import { originOf, csrfToken, type Host } from '../http/session.js';
import { OidcProvider, type SignIn } from './oidc.js';

const ATTEMPT_MS = 10 * 60_000;
const ABSOLUTE_MS: Record<Host, number> = { staff: 12 * 3_600_000, public: 14 * 24 * 3_600_000 };
const secret = () => randomBytes(32).toString('base64url');

export type InvitationResult = 'accepted' | 'invalid' | 'other_email' | null;

@Injectable()
export class IdentityService {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    private readonly database: Database,
    private readonly provider: OidcProvider,
  ) {}

  async begin(
    host: Host,
    options: {
      returnTo?: string | undefined;
      stepUp: boolean;
      invitationToken?: string | undefined;
    },
  ) {
    const attempt = this.provider.newAttempt();
    const id = secret();
    const url = await this.provider.authorizationUrl(attempt, this.callbackUrl(host), {
      staff: host === 'staff',
      stepUp: options.stepUp,
    });
    await this.database.withLogin({ credential: sha256(id) }, (db) =>
      db.insert(loginAttempt).values({
        idHash: sha256(id),
        ...attempt,
        host,
        returnTo: safeReturnTo(options.returnTo),
        invitationHash:
          host === 'staff' && options.invitationToken ? sha256(options.invitationToken) : null,
        expiresAt: new Date(this.database.now().getTime() + ATTEMPT_MS),
      }),
    );
    return { url, id };
  }

  /** Null when the attempt is missing, used, expired or from the other host. */
  async complete(
    host: Host,
    attemptId: string | undefined,
    search: string,
    previousToken: string | null,
  ) {
    if (!attemptId) return null;
    const idHash = sha256(attemptId);
    // Deleting first makes every attempt single-use, even when two callbacks race.
    const [attempt] = await this.database.withLogin({ credential: idHash }, (db) =>
      db.delete(loginAttempt).where(eq(loginAttempt.idHash, idHash)).returning(),
    );
    if (!attempt || attempt.host !== host || attempt.expiresAt <= this.database.now()) return null;
    const who = await this.provider.finish(
      new URL(search, this.callbackUrl(host)),
      attempt,
      host === 'staff',
    );
    const result = await this.open(host, who, attempt.invitationHash, previousToken);
    return result && { ...result, returnTo: attempt.returnTo };
  }

  private open(
    host: Host,
    who: SignIn,
    invitationHash: string | null,
    previousToken: string | null,
  ) {
    const now = this.database.now();
    return this.database.withLogin({ credential: `${who.issuer} ${who.subject}` }, async (db) => {
      const [row] = await db
        .insert(person)
        .values({
          issuer: who.issuer,
          subject: who.subject,
          displayName: who.name,
          email: who.email,
        })
        .onConflictDoUpdate({
          target: [person.issuer, person.subject],
          set: { displayName: who.name, email: who.email },
        })
        .returning();
      if (!row || row.disabledAt) return null;
      const token = secret();
      await setContext(db, {
        scope: 'login',
        credential: sha256(token),
        actorId: row.id,
        invitationHash,
      });
      const invited = invitationHash
        ? await accept(db, invitationHash, row.id, who.email, now)
        : null;
      await db.insert(session).values({
        tokenHash: sha256(token),
        personId: row.id,
        host,
        mfa: who.mfa,
        // Unknown means "not recent", so sensitive work asks for a fresh sign-in.
        authenticatedAt: who.authenticatedAt ?? new Date(0),
        createdAt: now,
        idleExpiresAt: new Date(now.getTime() + IDLE_MS),
        absoluteExpiresAt: new Date(now.getTime() + ABSOLUTE_MS[host]),
        idToken: who.idToken,
      });
      if (previousToken) {
        // A browser holds one session per host. End the one this replaces, whoever it belonged to.
        await setContext(db, { scope: 'login', credential: sha256(previousToken) });
        await db
          .update(session)
          .set({ revokedAt: now, idToken: null })
          .where(and(eq(session.tokenHash, sha256(previousToken)), isNull(session.revokedAt)));
      }
      return { token, invited };
    });
  }

  async signOut(credential: Credential): Promise<string | null> {
    if (!credential.token) return null;
    const hash = sha256(credential.token);
    const idToken = await this.database.withLogin({ credential: hash }, async (db) => {
      const [row] = await db
        .select({ idToken: session.idToken })
        .from(session)
        .where(eq(session.tokenHash, hash));
      await db
        .update(session)
        .set({ revokedAt: this.database.now(), idToken: null })
        .where(eq(session.tokenHash, hash));
      return row?.idToken ?? null;
    });
    // The local session is already over, so a provider fault must not look like a failed sign-out.
    return this.provider
      .signOutUrl(idToken, `${originOf(this.config, credential.host)}/`)
      .catch(() => null);
  }

  me(credential: Credential) {
    return this.database.withPerson(credential, async ({ db, actor, now, grants }) => {
      const base = {
        displayName: actor.displayName,
        mfa: actor.mfa,
        csrfToken: csrfToken(credential.token ?? ''),
        authenticatedAt: actor.authenticatedAt.toISOString(),
      };
      if (credential.host !== 'staff') return { ...base, sites: [], operators: [], network: [] };
      const may = (target: Target) =>
        (Object.keys(PERMISSIONS) as Permission[]).filter((p) =>
          isAllowed(grants, p, target, now.getTime()),
        );
      const sites = [];
      for (const { orgId, mosqueId } of distinct(grants, (g) => g.mosqueId)) {
        if (!orgId || !mosqueId) continue;
        const permissions = may({ level: 'mosque', orgId, mosqueId });
        if (!permissions.length) continue;
        await setContext(db, { scope: 'staff', orgId, mosqueId, actorId: actor.personId });
        const [m] = await db
          .select({ name: mosque.name, slug: mosque.slug })
          .from(mosque)
          .where(eq(mosque.id, mosqueId));
        if (m) sites.push({ mosqueId, orgId, ...m, permissions });
      }
      const operators = [];
      for (const { orgId } of distinct(
        grants.filter((g) => !g.mosqueId),
        (g) => g.orgId,
      )) {
        if (!orgId) continue;
        const permissions = may({ level: 'operator', orgId });
        if (!permissions.length) continue;
        await setContext(db, { scope: 'operator', orgId, actorId: actor.personId });
        const [o] = await db
          .select({ name: organisation.name })
          .from(organisation)
          .where(eq(organisation.id, orgId));
        if (o) operators.push({ orgId, name: o.name, permissions });
      }
      return { ...base, sites, operators, network: may({ level: 'network' }) };
    });
  }

  callbackUrl(host: Host) {
    return `${originOf(this.config, host)}/v1/auth/callback`;
  }
}

function distinct(grants: Grant[], key: (g: Grant) => string | null): Grant[] {
  return [...new Map(grants.map((g) => [key(g), g])).values()];
}

/** Only a path on this site. Anything a browser could read as another host becomes "/". */
export function safeReturnTo(value: string | undefined): string {
  if (!value || !/^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(value)) return '/';
  const url = new URL(value, 'https://same.invalid');
  return url.host === 'same.invalid' ? url.pathname + url.search : '/';
}

async function accept(
  db: Tx,
  tokenHash: string,
  personId: string,
  email: string | null,
  now: Date,
): Promise<InvitationResult> {
  const [offer] = await db
    .select()
    .from(invitation)
    .where(eq(invitation.tokenHash, tokenHash))
    .for('update');
  if (
    !offer ||
    offer.acceptedAt ||
    offer.expiresAt <= now ||
    offer.grantExpiresAt <= now ||
    offer.createdBy === personId
  )
    return 'invalid';
  if (!email || offer.email.toLowerCase() !== email) return 'other_email';
  const [taken] = await db
    .update(invitation)
    .set({ acceptedAt: now, acceptedBy: personId })
    .where(
      and(
        eq(invitation.id, offer.id),
        isNull(invitation.acceptedAt),
        gt(invitation.expiresAt, now),
      ),
    )
    .returning({ id: invitation.id });
  if (!taken) return 'invalid';
  const same = and(
    eq(roleGrant.personId, personId),
    eq(roleGrant.role, offer.role),
    sql`${roleGrant.orgId} is not distinct from ${offer.orgId}`,
    sql`${roleGrant.mosqueId} is not distinct from ${offer.mosqueId}`,
    isNull(roleGrant.revokedAt),
    ne(roleGrant.personId, offer.createdBy),
  );
  // A renewal replaces the old grant, so one person never holds two for the same role.
  await db.update(roleGrant).set({ revokedAt: now, revokedBy: offer.createdBy }).where(same);
  await db.insert(roleGrant).values({
    personId,
    level: offer.level,
    orgId: offer.orgId,
    mosqueId: offer.mosqueId,
    role: offer.role as Role,
    reason: offer.reason,
    grantedBy: offer.createdBy,
    grantedAt: now,
    expiresAt: offer.grantExpiresAt,
  });
  return 'accepted';
}
