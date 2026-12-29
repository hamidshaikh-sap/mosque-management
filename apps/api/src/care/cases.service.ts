import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { routes } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { assignment, decision } from '@mosque/db/schema/care';
import { safeToCall } from '@mosque/domain';
import type { InputOf } from '../http/endpoint.js';
import { notFound } from '../http/problem.js';
import type { Paging } from '../registry/shared.js';
import {
  addEntry,
  byPromise,
  caseFacts,
  caseFile,
  entriesOf,
  explain,
  safeTimes,
} from './shared.js';

type EntryInput = InputOf<typeof routes.addCaseEntry>['body'];
type DecisionInput = InputOf<typeof routes.decideCase>['body'];
const DONE = { ok: true } as const;

/** What a volunteer sees: only the cases they have now. */
@Injectable()
export class CasesService {
  constructor(private readonly database: Database) {}

  mine(credential: Credential, mosqueId: string, paging: Paging) {
    return this.volunteer(credential, mosqueId, async (tx) => {
      const { page, nextCursor } = await byPromise(tx, paging, ['working']);
      return {
        items: page.map(({ row }) => ({
          ...caseFacts(row, tx.now),
          safeNow: safeToCall(safeTimes(row), tx.now.getTime()).now,
        })),
        nextCursor,
      };
    });
  }

  open(credential: Credential, mosqueId: string, requestId: string) {
    return this.volunteer(credential, mosqueId, (tx) => caseFile(tx, requestId));
  }

  entries(credential: Credential, mosqueId: string, requestId: string, paging: Paging) {
    return this.volunteer(credential, mosqueId, async (tx) => {
      await requireMine(tx, requestId);
      return entriesOf(tx, requestId, paging);
    });
  }

  /** Only `ok` is kept for a retry, never what was written. */
  add(credential: Credential, mosqueId: string, requestId: string, key: string, input: EntryInput) {
    return this.volunteer(credential, mosqueId, async (tx) => {
      const sent = { key, route: 'addCaseEntry', body: { requestId, ...input } };
      const { body } = await once(tx, sent, async () => {
        await requireMine(tx, requestId);
        await addEntry(tx, requestId, input);
        return { status: 201, body: DONE };
      });
      return body;
    });
  }

  decide(
    credential: Credential,
    mosqueId: string,
    requestId: string,
    key: string,
    input: DecisionInput,
  ) {
    return this.volunteer(credential, mosqueId, async (tx) => {
      const sent = { key, route: 'decideCase', body: { requestId, ...input } };
      const { body } = await once(tx, sent, async () => {
        await requireMine(tx, requestId);
        await tx.db.insert(decision).values({
          orgId: tx.orgId,
          mosqueId,
          requestId,
          ...input,
          // Somebody who was never reached has heard nothing.
          told: input.told && input.outcome !== 'not_reached',
          decidedBy: tx.actor.personId,
          decidedAt: tx.now,
        });
        await tx.audit('case.decided', requestId);
        return { status: 201, body: DONE };
      });
      return body;
    });
  }

  giveBack(credential: Credential, mosqueId: string, requestId: string) {
    return this.volunteer(credential, mosqueId, async (tx) => {
      // The case first, like everybody else who moves it, or two changes could wait for each other.
      await tx.db.execute(sql`select app.hold_case(${requestId}::uuid)`);
      const { rowCount } = await tx.db
        .update(assignment)
        .set({ endedAt: tx.now })
        .where(and(eq(assignment.requestId, requestId), isNull(assignment.endedAt)));
      if (!rowCount) throw notFound('This case');
      await tx.audit('case.returned', requestId);
      await tx.emit({ topic: 'help.asked', payload: { requestId, by: tx.actor.personId } });
      return DONE;
    });
  }

  private volunteer<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database
      .withSite(credential, mosqueId, 'care:work', fn, 'care')
      .catch((e: unknown) => explain(e));
  }
}

async function requireMine(tx: SiteTx, requestId: string) {
  const [row] = await tx.db
    .select({ id: assignment.id })
    .from(assignment)
    .where(and(eq(assignment.requestId, requestId), isNull(assignment.endedAt)));
  if (!row) throw notFound('This case');
}
