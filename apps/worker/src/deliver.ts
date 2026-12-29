import { claimDelivery, settleDelivery, type JobTx } from '@mosque/db';
import { person, roleGrant } from '@mosque/db/schema/registry';
import { localClockAt, localDateAt, PERMISSIONS, type Permission, type Role } from '@mosque/domain';
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { Message } from './messages.js';
import type { Mailer } from './mail.js';

/** Opens a fresh transaction at the job's own site. Null when its event no longer exists. */
export type Door = <T>(fn: (tx: JobTx) => Promise<T>) => Promise<T | null>;

export interface Plan {
  /** Same key, same message. A second try with this key never sends twice. */
  key: string;
  topic: string;
  /** Who may receive it. Checked again for each person just before their message leaves. */
  permissions: readonly Permission[];
  only?: string;
  except?: string;
  /** What to say now, or the reason to stay silent. Also checked again before each message. */
  compose: (tx: JobTx) => Promise<Message | { skip: string }>;
}

/** Thrown after every recipient was tried, so that the queue tries the temporary failures again. */
export class TryAgain extends Error {
  constructor(readonly waiting: number) {
    super(`${waiting} messages could not be sent yet`);
    this.name = 'TryAgain';
  }
}

export type Tally = Partial<Record<'sent' | 'skipped' | 'refused' | 'unknown', number>>;

export async function deliver(
  door: Door,
  mailer: Mailer,
  plan: Plan,
  settled: (outcome: string) => void = () => undefined,
): Promise<Tally> {
  const people = (await door((tx) => recipients(tx, plan))) ?? [];
  const tally: Tally = {};
  const count = (k: keyof Tally) => {
    tally[k] = (tally[k] ?? 0) + 1;
    settled(k);
  };
  let waiting = 0;
  for (const { id } of people) {
    const key = `${plan.key}:${id}`;
    const mail = await door(async (tx) => {
      // Access can end and a draft can close between one message and the next.
      const [who] = await recipients(tx, plan, id);
      const message = who?.email
        ? await plan.compose(tx)
        : { skip: who ? 'no_address' : 'no_access' };
      const skip = 'skip' in message ? message.skip : null;
      const mine = await claimDelivery(tx, { key, topic: plan.topic, personId: id }, skip);
      if (!mine || 'skip' in message || !who?.email) return null;
      return { to: who.email, subject: message.subject, text: message.text };
    });
    if (!mail) {
      count('skipped');
      continue;
    }
    // Between here and the record below, a crash leaves the claim open. The next try reads that
    // as "nobody knows" and does not send again.
    const result = await mailer.send(mail, key);
    await door((tx) =>
      settleDelivery(
        tx,
        key,
        result === 'sent' || result === 'unknown'
          ? { status: result, reason: result === 'sent' ? null : 'no_answer' }
          : { status: 'failed', reason: result },
      ),
    );
    if (result === 'temporary') {
      waiting += 1;
      settled(result);
    } else count(result);
  }
  if (waiting > 0) throw new TryAgain(waiting);
  return tally;
}

const recipients = async (tx: JobTx, plan: Plan, id?: string) =>
  (await holders(tx, plan.permissions)).filter(
    (r) =>
      r.id !== plan.except &&
      (!plan.only || r.id === plan.only) &&
      (id === undefined || r.id === id),
  );

/** Everybody at this mosque who may do one of these things now, and can still sign in. */
export function holders(tx: JobTx, permissions: Plan['permissions']) {
  const roles = [...new Set(permissions.flatMap((p): readonly Role[] => PERMISSIONS[p]))];
  return tx.db
    .selectDistinct({ id: person.id, email: person.email })
    .from(roleGrant)
    .innerJoin(person, eq(person.id, roleGrant.personId))
    .where(
      and(
        eq(roleGrant.mosqueId, tx.mosqueId),
        inArray(roleGrant.role, roles),
        isNull(roleGrant.revokedAt),
        gt(roleGrant.expiresAt, tx.now),
        isNull(person.disabledAt),
      ),
    )
    .orderBy(asc(person.id));
}

/** Something that is late. Only in the daytime, and once a day for as long as it lasts. */
export async function daily<T>(
  tx: JobTx,
  topic: string,
  permissions: Plan['permissions'],
  find: (tx: JobTx) => Promise<T[]>,
  say: (tx: JobTx) => Promise<Message>,
  /** Somebody who could do nothing about it. */
  except?: (found: T[]) => string | undefined,
): Promise<Plan | null> {
  const at = tx.now.getTime();
  const hour = Number(localClockAt(at).slice(0, 2));
  if (hour < 9 || hour >= 18) return null;
  const found = await find(tx);
  if (found.length === 0) return null;
  const nobody = except?.(found);
  return {
    key: `${topic}:${localDateAt(at)}`,
    topic,
    permissions,
    ...(nobody ? { except: nobody } : {}),
    compose: async (now) => ((await find(now)).length ? say(now) : { skip: 'already_done' }),
  };
}
