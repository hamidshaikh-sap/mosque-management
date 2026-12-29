/**
 * Staff work through the running release. Rehearsal only: it opens staff sessions directly in the
 * fictional database, because the rehearsal has no identity provider.
 */
import { createHash, randomUUID } from 'node:crypto';
import { insertSession, IDS } from '@mosque/db/testing';
import { localDateAt } from '@mosque/domain';
import pg from 'pg';
import { ask, type Answer } from './ask.ts';

export const PUBLIC = 'https://times.example.org';
export const STAFF = 'https://staff.example.org';
const SITE = `/v1/mosques/${IDS.a1}`;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
export const dateIn = (days: number) => localDateAt(Date.now() + days * 86_400_000);

export function must(answer: Answer, status: number, what: string): Answer {
  if (answer.status !== status)
    throw new Error(`${what}: expected ${status}, got ${answer.status}. ${answer.text}`);
  return answer;
}

export type Staff = (
  method: string,
  path: string,
  body?: unknown,
  headers?: object,
) => Promise<Answer>;

/** Sign one of the fictional people in and return their way of asking. */
export async function signIn(o: { via: string; admin: string }, name: string): Promise<Staff> {
  const token = randomUUID();
  const db = new pg.Client({ connectionString: o.admin });
  await db.connect();
  try {
    const { rows } = await db.query<{ id: string }>(
      'select id from identity.person where display_name = $1',
      [name],
    );
    if (!rows[0]) throw new Error(`There is no fictional person called ${name}.`);
    await insertSession(db, rows[0].id, token);
  } finally {
    await db.end();
  }
  return (method, path, body, headers = {}) =>
    ask(STAFF, path, {
      via: o.via,
      method,
      body,
      headers: {
        cookie: `__Host-staff=${token}`,
        origin: STAFF,
        'x-csrf-token': sha(`csrf:${token}`),
        'idempotency-key': randomUUID(),
        ...headers,
      },
    });
}

/** Send a full day for approval. A different minute each time makes every run a real change. */
export async function submitDay(editor: Staff, date: string) {
  const asr = `15:${Math.floor(Math.random() * 50) + 10}`;
  const slot = (kind: string, adhan: string, congregation: string) => ({
    kind,
    seq: 1,
    adhan: { time: adhan },
    congregation: { time: congregation },
  });
  const answer = must(
    await editor('POST', `${SITE}/drafts`, {
      action: 'publish',
      source: { reference: 'Rehearsal' },
      day: {
        date,
        zone: 'Europe/London',
        sunrise: { time: '07:30' },
        slots: [
          slot('fajr', '05:00', '06:45'),
          slot('dhuhr', '13:10', '13:30'),
          slot('asr', '14:15', asr),
          slot('maghrib', '20:30', '20:35'),
          slot('isha', '22:00', '22:15'),
        ],
      },
    }),
    201,
    'sending a draft',
  );
  return { asr, draftId: answer.json<{ id: string }>().id };
}

/** Two people correct a time, and the public answer follows. */
export async function journey(o: { via: string; admin: string; date?: string }) {
  const date = o.date ?? dateIn(1);
  const editor = await signIn(o, 'Edris Editor');
  const reviewer = await signIn(o, 'Rukhsana Reviewer');
  const { asr, draftId } = await submitDay(editor, date);
  const live = await reviewer('GET', `${SITE}/days/${date}`);
  const approve = (who: Staff) =>
    who('PUT', `${SITE}/days/${date}`, { draftId }, { 'if-match': live.headers.etag });
  must(live, 200, 'reading the live day');
  must(await approve(editor), 403, 'approving one’s own draft');
  must(await approve(reviewer), 200, 'approving as a second person');
  const seen = must(await publicDay(o.via, 'example-north', date), 200, 'reading the public day');
  if (!seen.text.includes(`T${asr}`)) throw new Error('The public day still has the old times.');
  return { date, asr };
}

export const publicDay = (via: string, slug: string, date: string) =>
  ask(PUBLIC, `/v1/public/mosques/${slug}/days/${date}`, { via });
