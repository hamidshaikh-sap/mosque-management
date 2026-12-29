/**
 * Puts a little life into the seeded demonstration: things to book at one mosque, a week from now.
 *   DATABASE_ADMIN_URL=… node tests/demonstration/fill.ts
 * Giving, classes for children and private help stay off, because strangers can open the site.
 */
import {
  enableModule,
  insertEvent,
  insertItem,
  insertRoom,
  insertShift,
  insertSlot,
} from '@mosque/db/testing';
import { addDays, isFriday, localDateAt } from '@mosque/domain';
import pg from 'pg';

export async function fill(db: pg.Pool): Promise<void> {
  const find = async (name: string) => {
    const { rows } = await db.query<{ id: string }>(
      'select id from identity.person where display_name = $1',
      [name],
    );
    if (!rows[0]) throw new Error(`Run the seed first. There is no ${name}.`);
    return rows[0].id;
  };
  const [author, approver, manager] = [
    await find('Edris Editor'),
    await find('Rukhsana Reviewer'),
    await find('Sara Site'),
  ];
  for (const module of ['community', 'operations']) await enableModule(db, 'a1', module, approver);

  const today = localDateAt(Date.now());
  const people = { author, approver };
  await insertEvent(
    db,
    'a1',
    {
      title: 'Arabic for beginners',
      startDate: addDays(today, 3),
      weeklyUntil: addDays(today, 24),
    },
    people,
  );
  // Two places only, so that the waiting list can be seen as well.
  await insertEvent(
    db,
    'a1',
    { title: 'Tea and questions for neighbours', startDate: addDays(today, 5), capacity: 2 },
    people,
  );
  const friday = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(today, n)).find(isFriday) ?? today;
  await insertShift(
    db,
    'a1',
    { startsAt: `${friday}T12:00:00Z`, endsAt: `${friday}T14:00:00Z`, people: 3 },
    manager,
  );
  await insertRoom(db, 'a1', 'Main hall');
  await insertRoom(db, 'a1', 'Classroom');
  await insertItem(db, 'a1', 'Projector');
  for (const [kind, hour] of [
    ['imam', 10],
    ['nikah', 11],
    ['visit', 14],
  ] as const)
    await insertSlot(
      db,
      'a1',
      {
        kind,
        startsAt: `${addDays(today, 4)}T${hour}:00:00Z`,
        endsAt: `${addDays(today, 4)}T${hour}:30:00Z`,
      },
      manager,
    );
}

if (import.meta.main) {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL, max: 1 });
  try {
    await fill(db);
    console.log('The demonstration has events, a shift, rooms and appointments.');
  } finally {
    await db.end();
  }
}
