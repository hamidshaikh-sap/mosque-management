import { Injectable } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  min,
  notExists,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import type { ChildInput, ChildPlacement, GuardianInput, GuardianRenewal } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import {
  child,
  course,
  enrolment,
  guardianLink,
  introduction,
  note,
} from '@mosque/db/schema/education';
import { person } from '@mosque/db/schema/registry';
import { LARGEST_CLASS, localDateAt } from '@mosque/domain';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, pageOf, UUID, type Paging } from '../registry/shared.js';
import { findClass } from './classes.service.js';
import { explain, lastDay, noteViews, withdrawNote } from './shared.js';

type LinkRow = typeof guardianLink.$inferSelect;
/** Older classes and links than these are history that nobody needs on one page. */
const SHOWN = 50;

/** The records of children, for the safeguarding lead. A child is always reached through a class. */
@Injectable()
export class ChildrenService {
  constructor(private readonly database: Database) {}

  ofClass(
    credential: Credential,
    mosqueId: string,
    classId: string,
    { past, ...paging }: Paging & { past: 'true' | 'false' },
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findClass(tx, classId);
      const before = decodeCursor(paging.cursor, UUID);
      // Someone who left and came back is in the class, and is not also one who left.
      const later = alias(enrolment, 'later');
      const again = tx.db
        .select({ id: later.id })
        .from(later)
        .where(
          and(
            eq(later.courseId, enrolment.courseId),
            eq(later.childId, enrolment.childId),
            gt(later.id, enrolment.id),
          ),
        );
      const found = await tx.db
        .select({
          id: enrolment.id,
          childId: child.id,
          name: child.name,
          endedAt: enrolment.endedAt,
        })
        .from(enrolment)
        .innerJoin(child, eq(child.id, enrolment.childId))
        .where(
          and(
            eq(enrolment.courseId, classId),
            past === 'true'
              ? and(isNotNull(enrolment.endedAt), notExists(again))
              : isNull(enrolment.endedAt),
            before ? lt(enrolment.id, before) : undefined,
          ),
        )
        .orderBy(desc(enrolment.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      const links = rows.length
        ? await tx.db
            .select({ id: guardianLink.childId, n: count(), next: min(guardianLink.until) })
            .from(guardianLink)
            .where(
              and(
                inArray(
                  guardianLink.childId,
                  rows.map((r) => r.childId),
                ),
                isOpen(tx),
              ),
            )
            .groupBy(guardianLink.childId)
        : [];
      return {
        items: rows.map((r) => {
          const mine = links.find((l) => l.id === r.childId);
          return {
            id: r.childId,
            name: r.name,
            guardians: mine?.n ?? 0,
            nextEnd: mine?.next?.toISOString() ?? null,
            leftClassAt: r.endedAt?.toISOString() ?? null,
          };
        }),
        nextCursor,
      };
    });
  }

  add(
    credential: Credential,
    mosqueId: string,
    classId: string,
    key: string,
    input: z.output<typeof ChildInput>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      const request = { classId, ...input };
      const { body } = await once(tx, { key, route: 'addChild', body: request }, async () => {
        await requireRoom(tx, classId);
        const [row] = await tx.db
          .insert(child)
          .values({
            orgId: tx.orgId,
            mosqueId,
            name: input.name,
            pickup: input.pickup,
            addedBy: tx.actor.personId,
            addedAt: tx.now,
          })
          .returning({ id: child.id });
        if (!row) throw new Error('The child was not stored');
        await join(tx, row.id, classId);
        await tx.audit('child.added', row.id, { classId });
        return { status: 201, body: row };
      });
      return view(tx, body.id);
    }).catch(explain);
  }

  get(credential: Credential, mosqueId: string, childId: string) {
    return this.lead(credential, mosqueId, (tx) => view(tx, childId));
  }

  change(
    credential: Credential,
    mosqueId: string,
    childId: string,
    input: z.output<typeof ChildInput>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      const { rowCount } = await tx.db
        .update(child)
        .set({ name: input.name, pickup: input.pickup })
        .where(eq(child.id, childId));
      if (!rowCount) throw notFound('This child');
      await tx.audit('child.changed', childId);
      return view(tx, childId);
    });
  }

  place(
    credential: Credential,
    mosqueId: string,
    childId: string,
    input: z.output<typeof ChildPlacement>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findChild(tx, childId, true);
      let from: string | null = null;
      if (input.from) {
        const [place] = await tx.db
          .select()
          .from(enrolment)
          .where(and(eq(enrolment.id, input.from), eq(enrolment.childId, childId)));
        if (!place) throw notFound('This place in a class');
        if (place.endedAt)
          throw new ApiProblem(409, 'place_ended', 'This child already left that class.');
        from = place.courseId;
        if (from === input.to)
          throw new ApiProblem(409, 'already_in_class', 'This child is already in this class.');
      }
      if (input.to) await requireRoom(tx, input.to);
      if (input.from)
        await tx.db
          .update(enrolment)
          .set({ endedAt: tx.now, endedBy: tx.actor.personId })
          .where(eq(enrolment.id, input.from));
      if (input.to) await join(tx, childId, input.to);
      await tx.audit('child.placed', childId, { from, to: input.to });
      return view(tx, childId);
    }).catch(explain);
  }

  // Verified guardians

  introduced(credential: Credential, mosqueId: string, code: string) {
    return this.lead(credential, mosqueId, async (tx) => ({
      name: (await findIntroduction(tx, code)).name,
    }));
  }

  addGuardian(
    credential: Credential,
    mosqueId: string,
    childId: string,
    input: z.output<typeof GuardianInput>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findChild(tx, childId, true);
      const { personId } = await findIntroduction(tx, input.code);
      // One that ran out by itself still holds the place, so it is closed first.
      await tx.db
        .update(guardianLink)
        .set({ endedAt: tx.now, endedBy: tx.actor.personId })
        .where(
          and(
            eq(guardianLink.childId, childId),
            eq(guardianLink.personId, personId),
            isNull(guardianLink.endedAt),
            lte(guardianLink.until, tx.now),
          ),
        );
      const id = await verify(tx, { childId, personId, relation: input.relation }, input);
      await tx.audit('guardian.linked', id, { childId });
      return view(tx, childId);
    }).catch(explain);
  }

  renewGuardian(
    credential: Credential,
    mosqueId: string,
    childId: string,
    linkId: string,
    input: z.output<typeof GuardianRenewal>,
  ) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findChild(tx, childId, true);
      const old = await findLink(tx, childId, linkId);
      if (old.endedAt)
        throw new ApiProblem(
          409,
          'link_ended',
          'This link was ended. Ask the person for a new code and link them again.',
        );
      await end(tx, linkId);
      const id = await verify(tx, old, input);
      await tx.audit('guardian.renewed', id, { childId, before: linkId });
      return view(tx, childId);
    }).catch(explain);
  }

  endGuardian(credential: Credential, mosqueId: string, childId: string, linkId: string) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findLink(tx, childId, linkId);
      if (await end(tx, linkId)) await tx.audit('guardian.ended', linkId, { childId });
      return view(tx, childId);
    });
  }

  // Notes

  notes(credential: Credential, mosqueId: string, childId: string, paging: Paging) {
    return this.lead(credential, mosqueId, async (tx) => {
      await findChild(tx, childId);
      const before = decodeCursor(paging.cursor, UUID);
      const found = await tx.db
        .select()
        .from(note)
        .where(and(eq(note.childId, childId), before ? lt(note.id, before) : undefined))
        .orderBy(desc(note.id))
        .limit(paging.limit + 1);
      const { rows, nextCursor } = pageOf(found, paging.limit);
      return { items: await noteViews(tx, rows), nextCursor };
    });
  }

  withdrawNote(credential: Credential, mosqueId: string, noteId: string) {
    return this.lead(credential, mosqueId, (tx) => withdrawNote(tx, noteId));
  }

  private lead<T>(credential: Credential, mosqueId: string, fn: (tx: SiteTx) => Promise<T>) {
    return this.database.withSite(credential, mosqueId, 'education:safeguard', fn, 'education');
  }
}

const isOpen = (tx: SiteTx) => and(isNull(guardianLink.endedAt), gt(guardianLink.until, tx.now));

async function findChild(tx: SiteTx, childId: string, hold = false) {
  const query = tx.db.select().from(child).where(eq(child.id, childId));
  const [row] = hold ? await query.for('no key update') : await query;
  if (!row) throw notFound('This child');
  return row;
}

/** Holds the class, so two children cannot both take the last place. */
async function requireRoom(tx: SiteTx, classId: string) {
  const row = await findClass(tx, classId, true);
  if (row.lastDate < localDateAt(tx.now.getTime()))
    throw new ApiProblem(409, 'class_over', 'This class is over. Choose one that still meets.');
  const [now] = await tx.db
    .select({ n: count() })
    .from(enrolment)
    .where(and(eq(enrolment.courseId, classId), isNull(enrolment.endedAt)));
  if ((now?.n ?? 0) >= LARGEST_CLASS)
    throw new ApiProblem(
      409,
      'class_full',
      `A class holds at most ${LARGEST_CLASS} children. Start another class.`,
    );
}

const join = (tx: SiteTx, childId: string, courseId: string) =>
  tx.db.insert(enrolment).values({
    orgId: tx.orgId,
    mosqueId: tx.mosqueId,
    courseId,
    childId,
    joinedAt: tx.now,
    addedBy: tx.actor.personId,
  });

async function findIntroduction(tx: SiteTx, code: string) {
  const [row] = await tx.db
    .select({ personId: person.id, name: person.displayName })
    .from(introduction)
    .innerJoin(person, eq(person.id, introduction.personId))
    .where(and(eq(introduction.code, code), gt(introduction.expiresAt, tx.now)));
  if (!row)
    throw new ApiProblem(
      404,
      'code_unknown',
      'No account shows this code now. Ask the person to read it again, or to get a new one.',
    );
  return row;
}

async function findLink(tx: SiteTx, childId: string, linkId: string): Promise<LinkRow> {
  const [row] = await tx.db
    .select()
    .from(guardianLink)
    .where(and(eq(guardianLink.id, linkId), eq(guardianLink.childId, childId)));
  if (!row) throw notFound('This link');
  return row;
}

async function end(tx: SiteTx, linkId: string): Promise<boolean> {
  const { rowCount } = await tx.db
    .update(guardianLink)
    .set({ endedAt: tx.now, endedBy: tx.actor.personId })
    .where(and(eq(guardianLink.id, linkId), isNull(guardianLink.endedAt)));
  return Boolean(rowCount);
}

async function verify(
  tx: SiteTx,
  who: Pick<LinkRow, 'childId' | 'personId' | 'relation'>,
  check: z.output<typeof GuardianRenewal>,
): Promise<string> {
  const [row] = await tx.db
    .insert(guardianLink)
    .values({
      orgId: tx.orgId,
      mosqueId: tx.mosqueId,
      childId: who.childId,
      personId: who.personId,
      relation: who.relation,
      proof: check.proof,
      phone: check.phone,
      verifiedBy: tx.actor.personId,
      verifiedAt: tx.now,
      until: lastDay(tx, check.until),
    })
    .returning({ id: guardianLink.id });
  if (!row) throw new Error('The link was not stored');
  return row.id;
}

async function view(tx: SiteTx, childId: string) {
  const row = await findChild(tx, childId);
  const places = await tx.db
    .select({ place: enrolment, className: course.name })
    .from(enrolment)
    .innerJoin(course, eq(course.id, enrolment.courseId))
    .where(eq(enrolment.childId, childId))
    .orderBy(desc(enrolment.id))
    .limit(SHOWN);
  const checker = alias(person, 'checker');
  const links = await tx.db
    .select({ link: guardianLink, name: person.displayName, checker: checker.displayName })
    .from(guardianLink)
    .innerJoin(person, eq(person.id, guardianLink.personId))
    // A name that cannot be read must never hide somebody's access.
    .leftJoin(checker, eq(checker.id, guardianLink.verifiedBy))
    .where(eq(guardianLink.childId, childId))
    .orderBy(desc(guardianLink.id))
    .limit(SHOWN);
  return {
    id: row.id,
    name: row.name,
    pickup: row.pickup,
    leftAt: row.leftAt?.toISOString() ?? null,
    places: places.map(({ place, className }) => ({
      id: place.id,
      classId: place.courseId,
      className,
      joinedAt: place.joinedAt.toISOString(),
      endedAt: place.endedAt?.toISOString() ?? null,
    })),
    guardians: links.map(({ link, name, checker: verifiedBy }) => ({
      id: link.id,
      name,
      relation: link.relation,
      proof: link.proof,
      phone: link.phone,
      verifiedAt: link.verifiedAt.toISOString(),
      verifiedBy: verifiedBy ?? 'Former colleague',
      until: link.until.toISOString(),
      endedAt: link.endedAt?.toISOString() ?? null,
      open: link.endedAt === null && link.until > tx.now,
    })),
  };
}
