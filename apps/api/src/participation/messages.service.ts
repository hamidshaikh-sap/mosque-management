import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { Database, type Credential, type Tx } from '@mosque/db';
import { site } from '@mosque/db/schema/pub';
import { consent, device, organisation } from '@mosque/db/schema/registry';
import type { MessageChannel, MessageTopic } from '@mosque/domain';
import { CONFIG, type Config } from '../config.js';
import { notFound } from '../http/problem.js';
import { siteBySlug } from '../registry/shared.js';

const MOST_DEVICES = 10;

/** What each person chose to hear about. Everything starts off, and stopping takes one step. */
@Injectable()
export class MessagesService {
  constructor(
    private readonly database: Database,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async mine(credential: Credential, slug?: string) {
    const items = await this.database.withPerson(credential, ({ db, actor }) =>
      choices(db).where(eq(consent.personId, actor.personId)),
    );
    const at = slug ? await this.database.publicRead((db) => siteBySlug(db, slug)) : null;
    return {
      items,
      operator: at ? { orgId: at.orgId, name: at.operatorName } : null,
      pushKey: this.config.PUSH_PUBLIC_KEY ?? null,
    };
  }

  async choose(
    credential: Credential,
    input: { orgId: string; topic: MessageTopic; channel: MessageChannel; wanted: boolean },
  ) {
    // Only an operator that visitors can see may be chosen. Stopping always works.
    if (input.wanted) {
      const listed = await this.database.publicRead((db) =>
        db.select({ id: site.orgId }).from(site).where(eq(site.orgId, input.orgId)).limit(1),
      );
      if (listed.length === 0) throw notFound('This operator');
    }
    return this.database.withPerson(credential, async ({ db, actor, now }) => {
      const change = { wanted: input.wanted, source: 'settings' as const, changedAt: now };
      const [row] = await db
        .insert(consent)
        .values({
          ...input,
          ...change,
          personId: actor.personId,
          stopToken: randomBytes(32).toString('base64url'),
        })
        .onConflictDoUpdate({
          target: [consent.orgId, consent.personId, consent.topic, consent.channel],
          set: change,
        })
        .returning({ id: consent.id });
      return one(db, row?.id);
    });
  }

  addDevice(
    credential: Credential,
    input: { endpoint: string; keys: { p256dh: string; auth: string } },
  ) {
    return this.database.withPerson(credential, async ({ db, actor, now }) => {
      // The database first takes this browser away from whoever used it before.
      await db.insert(device).values({
        personId: actor.personId,
        endpoint: input.endpoint,
        ...input.keys,
        createdAt: now,
      });
      const newest = db
        .select({ id: device.id })
        .from(device)
        .where(eq(device.personId, actor.personId))
        .orderBy(desc(device.id))
        .limit(MOST_DEVICES);
      await db
        .delete(device)
        .where(and(eq(device.personId, actor.personId), notInArray(device.id, newest)));
      return { ok: true as const };
    });
  }

  removeDevice(credential: Credential, endpoint: string) {
    return this.database.withPerson(credential, async ({ db, actor }) => {
      await db
        .delete(device)
        .where(and(eq(device.personId, actor.personId), eq(device.endpoint, endpoint)));
      return { ok: true as const };
    });
  }

  // From a link in a message, without signing in

  link(token: string) {
    return this.database.withStopLink(token, ({ db }) => one(db));
  }
  stop(token: string) {
    return this.database.withStopLink(token, async ({ db, now }) => {
      const before = await one(db);
      if (before.wanted)
        await db.update(consent).set({ wanted: false, source: 'link', changedAt: now });
      return { ...before, wanted: false };
    });
  }
}

const choices = (db: Tx) =>
  db
    .select({
      orgId: consent.orgId,
      operator: organisation.name,
      topic: consent.topic,
      channel: consent.channel,
      wanted: consent.wanted,
    })
    .from(consent)
    .innerJoin(organisation, eq(organisation.id, consent.orgId))
    .orderBy(asc(organisation.name), asc(consent.topic), asc(consent.channel))
    .$dynamic();
/** Without a number, the context allows one row at most: the one its link was made for. */
async function one(db: Tx, id?: string) {
  const [row] = await choices(db).where(id ? inArray(consent.id, [id]) : undefined);
  if (!row) throw notFound('This choice');
  return row;
}
