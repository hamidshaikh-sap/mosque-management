import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';
import type { z } from 'zod';
import { LANGUAGES, type NoticeInput, type TranslationInput } from '@mosque/contracts';
import { Database, once, type Credential, type SiteTx } from '@mosque/db';
import { notice, noticeText } from '@mosque/db/schema/content';
import { notice as publicNotice } from '@mosque/db/schema/pub';
import { person } from '@mosque/db/schema/registry';
import { ApiProblem, notFound } from '../http/problem.js';
import { decodeCursor, pageOf, UUID } from '../registry/shared.js';

type NoticeRow = typeof notice.$inferSelect;
type Language = (typeof LANGUAGES)[number];
const LONGEST_MS = 400 * 86_400_000;

@Injectable()
export class ContentService {
  constructor(private readonly database: Database) {}

  list(
    credential: Credential,
    mosqueId: string,
    query: { cursor?: string | undefined; limit: number },
  ) {
    return this.database.withSite(credential, mosqueId, 'content:read', async (tx) => {
      const before = decodeCursor(query.cursor, UUID);
      const found = await tx.db
        .select()
        .from(notice)
        .where(and(eq(notice.mosqueId, mosqueId), before ? lt(notice.id, before) : undefined))
        .orderBy(desc(notice.id))
        .limit(query.limit + 1);
      const { rows, nextCursor } = pageOf(found, query.limit);
      return { items: await views(tx, rows), nextCursor };
    });
  }

  create(
    credential: Credential,
    mosqueId: string,
    key: string,
    input: z.output<typeof NoticeInput>,
  ) {
    return this.database.withSite(credential, mosqueId, 'content:draft', async (tx) => {
      const result = await once(tx, { key, route: 'createNotice', body: input }, async () => {
        const validFrom = new Date(input.validFrom);
        const validUntil = new Date(input.validUntil);
        checkWindow(validFrom, validUntil, tx.now);
        const [row] = await tx.db
          .insert(notice)
          .values({
            orgId: tx.orgId,
            mosqueId,
            urgent: input.urgent,
            validFrom,
            validUntil,
            owner: input.owner,
            authorId: tx.actor.personId,
            createdAt: tx.now,
          })
          .returning();
        if (!row) throw new Error('The notice was not stored');
        await tx.db.insert(noticeText).values({
          ...scope(row),
          language: 'en',
          version: 1,
          title: input.title,
          body: input.body,
          authorId: tx.actor.personId,
          writers: [tx.actor.personId],
          savedAt: tx.now,
        });
        await tx.audit('notice.drafted', row.id);
        return { status: 201, body: { id: row.id } };
      });
      return view(tx, result.body.id);
    });
  }

  /** Write or correct one language. Approved words are fixed; withdraw the notice to replace them. */
  putText(
    credential: Credential,
    mosqueId: string,
    noticeId: string,
    language: Language,
    input: z.output<typeof TranslationInput>,
  ) {
    return this.database.withSite(credential, mosqueId, 'content:draft', async (tx) => {
      const { texts } = await openNotice(tx, noticeId);
      const existing = texts.get(language);
      if (existing?.status === 'approved') throw alreadyApproved();
      if ((existing?.version ?? 0) !== input.from) throw changedFirst();
      const basis = language === 'en' ? null : (texts.get('en')?.version ?? null);
      const me = tx.actor.personId;
      const values = {
        version: input.from + 1,
        basis,
        title: input.title,
        body: input.body,
        authorId: me,
        writers: [...new Set([...(existing?.writers ?? []), me])],
        savedAt: tx.now,
      };
      if (existing) {
        await tx.db
          .update(noticeText)
          .set(values)
          .where(and(eq(noticeText.noticeId, noticeId), eq(noticeText.language, language)));
      } else {
        await tx.db
          .insert(noticeText)
          .values({ noticeId, orgId: tx.orgId, mosqueId, language, ...values });
      }
      await tx.audit('notice.text_saved', noticeId, { language, version: values.version });
      return view(tx, noticeId);
    });
  }

  /** Publishes exactly the version the approver read. */
  approve(
    credential: Credential,
    mosqueId: string,
    noticeId: string,
    language: Language,
    version: number,
  ) {
    return this.database.withSite(credential, mosqueId, 'content:approve', async (tx) => {
      const { row, texts } = await openNotice(tx, noticeId);
      const text = texts.get(language);
      if (!text) throw notFound('This text');
      const me = tx.actor.personId;
      if (text.status === 'approved') {
        // The same approval sent twice is answered, not repeated.
        if (text.approvedBy === me && text.version === version) return view(tx, noticeId);
        throw alreadyApproved();
      }
      if (text.version !== version) throw changedFirst();
      if (text.writers.includes(me))
        throw new ApiProblem(
          403,
          'own_text',
          'You wrote part of this text. Another person must approve it.',
        );
      const english = texts.get('en');
      if (language !== 'en') {
        if (english?.status !== 'approved')
          throw new ApiProblem(409, 'english_first', 'Approve the English notice first.');
        if (text.basis !== english.version)
          throw new ApiProblem(
            409,
            'translation_outdated',
            'The English text changed after this translation was written. Update the translation first.',
          );
      }
      await tx.db
        .update(noticeText)
        .set({ status: 'approved', approvedBy: me, approvedAt: tx.now })
        .where(and(eq(noticeText.noticeId, noticeId), eq(noticeText.language, language)));
      await tx.db.insert(publicNotice).values({
        ...scope(row),
        language,
        title: text.title,
        body: text.body,
        urgent: row.urgent,
        validFrom: row.validFrom,
        validUntil: row.validUntil,
        publishedAt: tx.now,
      });
      await tx.audit('notice.approved', noticeId, { language, version });
      await tx.emit({ topic: 'notice.approved', payload: { noticeId, language } });
      return view(tx, noticeId);
    });
  }

  withdraw(credential: Credential, mosqueId: string, noticeId: string) {
    return this.database.withSite(credential, mosqueId, 'content:withdraw', async (tx) => {
      const row = await lockNotice(tx, noticeId);
      if (row.withdrawnAt) return view(tx, noticeId);
      await tx.db
        .update(notice)
        .set({ withdrawnAt: tx.now, withdrawnBy: tx.actor.personId })
        .where(eq(notice.id, noticeId));
      await tx.db.delete(publicNotice).where(eq(publicNotice.noticeId, noticeId));
      await tx.audit('notice.withdrawn', noticeId);
      await tx.emit({ topic: 'notice.withdrawn', payload: { noticeId } });
      return view(tx, noticeId);
    });
  }
}

const scope = (row: NoticeRow) => ({ noticeId: row.id, orgId: row.orgId, mosqueId: row.mosqueId });
const changedFirst = () =>
  new ApiProblem(412, 'changed_first', 'This text changed. Read the latest version first.');
const alreadyApproved = () =>
  new ApiProblem(
    409,
    'already_approved',
    'This text is approved and cannot change. Take the notice down and write a new one.',
  );

function checkWindow(from: Date, until: Date, now: Date) {
  const problem = (path: string, message: string) =>
    new ApiProblem(422, 'invalid_dates', message, [{ path, message }]);
  if (until <= from) throw problem('validUntil', 'The end must be after the start.');
  if (until <= now) throw problem('validUntil', 'Choose an end that is still to come.');
  if (until.getTime() - from.getTime() > LONGEST_MS)
    throw problem('validUntil', 'A notice can run for at most 400 days.');
}

/** Hold the notice, so an approval, an edit and a withdrawal happen one after another. */
async function lockNotice(tx: SiteTx, noticeId: string): Promise<NoticeRow> {
  const [row] = await tx.db
    .select()
    .from(notice)
    .where(and(eq(notice.id, noticeId), eq(notice.mosqueId, tx.mosqueId)))
    .for('update');
  if (!row) throw notFound('This notice');
  return row;
}

async function openNotice(tx: SiteTx, noticeId: string) {
  const row = await lockNotice(tx, noticeId);
  if (row.withdrawnAt)
    throw new ApiProblem(409, 'notice_withdrawn', 'This notice was taken down. Write a new one.');
  if (row.validUntil <= tx.now)
    throw new ApiProblem(409, 'notice_ended', 'This notice has ended. Write a new one.');
  const texts = await tx.db.select().from(noticeText).where(eq(noticeText.noticeId, noticeId));
  return { row, texts: new Map(texts.map((t) => [t.language, t])) };
}

async function view(tx: SiteTx, noticeId: string) {
  const [found] = await views(tx, await tx.db.select().from(notice).where(eq(notice.id, noticeId)));
  if (!found) throw notFound('This notice');
  return found;
}

async function views(tx: SiteTx, rows: NoticeRow[]) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const texts = await tx.db.select().from(noticeText).where(inArray(noticeText.noticeId, ids));
  const people = await tx.db
    .select({ id: person.id, name: person.displayName })
    .from(person)
    .where(inArray(person.id, [...new Set(rows.map((r) => r.authorId))]))
    .orderBy(asc(person.id));
  const names = new Map(people.map((p) => [p.id, p.name]));
  return rows.map((row) => {
    const mine = texts.filter((t) => t.noticeId === row.id);
    const english = mine.find((t) => t.language === 'en');
    return {
      id: row.id,
      status: row.withdrawnAt
        ? ('withdrawn' as const)
        : english?.status === 'approved'
          ? ('approved' as const)
          : ('draft' as const),
      urgent: row.urgent,
      validFrom: row.validFrom.toISOString(),
      validUntil: row.validUntil.toISOString(),
      owner: row.owner,
      author: names.get(row.authorId) ?? 'Former colleague',
      mine: row.authorId === tx.actor.personId,
      texts: LANGUAGES.flatMap((language) => {
        const t = mine.find((x) => x.language === language);
        if (!t) return [];
        return [
          {
            language,
            title: t.title,
            body: t.body,
            version: t.version,
            status: t.status,
            mine: t.writers.includes(tx.actor.personId),
            outdated: language !== 'en' && t.basis !== english?.version,
          },
        ];
      }),
    };
  });
}
