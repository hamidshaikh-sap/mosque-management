import { atSite } from '@mosque/db/testing';
import type { Browser, Page } from '@playwright/test';
import {
  colleague,
  device,
  expect,
  IDS,
  plain,
  sameClock,
  says,
  test,
  watch,
  type World,
} from './world.js';

const MONDAY = '2027-07-05T09:00:00Z';
const CLASS = { startDate: '2027-07-14', title: 'Example class' }; // 18:00 to 19:30, 20 places
const EVENTS = '/m/example-north/events';
const STAFF = `/sites/${IDS.a1}`;

let faults: string[][] = [];
test.beforeEach(() => {
  faults = [];
});
test.afterEach(() => expect(faults.flat()).toEqual([]));

/** The page of the test, with events switched on and someone signed in. */
async function ready(world: World, page: Page, name = 'Maryam Member') {
  await sameClock(world, page, MONDAY);
  await world.community('a1');
  return world.member(page.context(), name);
}
/** Someone else, at their own phone. */
async function another(world: World, browser: Browser, name: string) {
  const page = await device(world, browser, MONDAY);
  faults.push(watch(page));
  await world.member(page.context(), name);
  return page;
}
async function staff(
  world: World,
  browser: Browser,
  name: string,
  roles: Parameters<World['person']>[1],
) {
  const page = await colleague(world, browser, await world.person(name, roles), MONDAY);
  faults.push(watch(page));
  await page.goto(STAFF);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page;
}
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });

test('a member books, sees it on their own page and gives the place back', async ({
  world,
  page,
}) => {
  await ready(world, page);
  await world.event('a1', CLASS);
  await page.goto(EVENTS);
  await expect(page.getByRole('heading', { name: plain('Wednesday 14 July 2027') })).toBeVisible();
  await expect(says(page, '20 places left')).toBeVisible();
  await page.getByRole('link', { name: 'Example class' }).click();
  await expect(says(page, '18:00 to 19:30')).toBeVisible();
  await expect(says(page, 'Step-free from the side door.')).toBeVisible();

  await page.getByLabel('How many places').selectOption('3');
  // Nobody is signed up for messages by booking. They choose it themselves.
  const mail = page.getByRole('checkbox');
  await expect(mail).not.toBeChecked();
  await mail.check();
  await button(page, 'Book').click();
  await expect(says(page, 'You have a place')).toBeVisible();
  await expect(says(page, '17 places left')).toBeVisible();

  await page.goto('/account');
  await expect(page.getByRole('link', { name: 'Example class' })).toBeVisible();
  const own = page.getByRole('group', { name: /^Your bookings/ });
  await expect(own.getByLabel('Email')).toBeChecked();
  await button(page, 'Cancel my booking').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep it' }).click();
  await expect(says(page, 'You have a place')).toBeVisible();
  await button(page, 'Cancel my booking').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, give it up' }).click();
  await expect(says(page, 'You cancelled')).toBeVisible();
  await page.goto(EVENTS);
  await expect(says(page, '20 places left')).toBeVisible();
});

test('a visitor reads everything and is asked to sign in only to book', async ({ world, page }) => {
  await sameClock(world, page, MONDAY);
  await world.community('a1');
  const [date = ''] = await world.event('a1', CLASS);
  await page.goto(`${EVENTS}/${date}`);
  await expect(says(page, '20 places left')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to book' })).toHaveAttribute(
    'href',
    new RegExp(`returnTo=.*${date}`),
  );
  await expect(page.getByText(/01632 960101/).first()).toBeVisible();
  await expect(button(page, 'Book')).toHaveCount(0);
});

test('when the last place goes meanwhile, the page says so and offers the waiting list', async ({
  world,
  page,
  browser,
}) => {
  await ready(world, page);
  const [date = ''] = await world.event('a1', { ...CLASS, capacity: 1 });
  const yusuf = await another(world, browser, 'Yusuf Member');
  for (const p of [page, yusuf]) {
    await p.goto(`${EVENTS}/${date}`);
    await expect(button(p, 'Book')).toBeVisible();
  }
  await button(page, 'Book').click();
  await expect(says(page, 'You have a place')).toBeVisible();
  await button(yusuf, 'Book').click();
  await expect(yusuf.getByRole('alert')).toBeVisible();
  await button(yusuf, 'Join the waiting list').click();
  await expect(says(yusuf, 'You are on the waiting list')).toBeVisible();
  // They chose no messages, so the page tells them to look here themselves.
  await expect(yusuf.getByText(/You chose no messages/)).toBeVisible();
});

test('a held place is taken with one press, before its time', async ({ world, page }) => {
  const person = await ready(world, page);
  const [date = ''] = await world.event('a1', { ...CLASS, capacity: 1 });
  const change = (sql: string, values: unknown[]) =>
    atSite(world.t.admin, 'a1', (db) => db.query(sql, values));
  await change(
    `insert into participation.registration (org_id, mosque_id, occurrence_id, guest_name, seats, status, joined_at, until)
     values ($1,$2,$3,'Example Guest',1,'booked',$4,$4)`,
    [IDS.orgA, IDS.a1, date, world.now()],
  );
  await page.goto(`${EVENTS}/${date}`);
  await button(page, 'Join the waiting list').click();
  await expect(says(page, 'You are on the waiting list')).toBeVisible();
  // What the worker does when a place is given back.
  await change(
    `update participation.registration set status = 'cancelled', closed_at = $2 where occurrence_id = $1 and guest_name is not null`,
    [date, world.now()],
  );
  await change(
    `update participation.registration set status = 'offered', offer_ends_at = $2 where person_id = $1`,
    [person, '2027-07-05T11:00:00Z'],
  );
  await page.goto('/account');
  await expect(says(page, 'Take it before 12:00')).toBeVisible();
  await button(page, 'Take the place').click();
  await expect(says(page, 'You have a place')).toBeVisible();
  await expect(says(page, 'Take it before')).toHaveCount(0);
});

test('the link in a message stops only those messages', async ({ world, page, browser }) => {
  await ready(world, page);
  await page.goto('/account?at=example-north');
  const own = page.getByRole('group', { name: /^Your bookings/ });
  const cover = page.getByRole('group', { name: 'When a helper is missing' });
  await own.getByLabel('Email').check();
  await expect(own.getByText('Saved')).toBeVisible();
  await cover.getByLabel('Email').check();
  await expect(cover.getByText('Saved')).toBeVisible();
  const link = async (topic: string) =>
    `/stop/${(await world.t.admin.query<{ stop_token: string }>('select stop_token from registry.consent where topic = $1', [topic])).rows[0]?.stop_token ?? ''}`;

  // Opened on another device, without signing in.
  const mail = await device(world, browser, MONDAY);
  faults.push(watch(mail));
  await mail.goto(await link('bookings'));
  await expect(mail.getByText(/Example Trust A/)).toBeVisible();
  await page.reload();
  await expect(own.getByLabel('Email')).toBeChecked(); // Looking changed nothing.
  await button(mail, 'Stop them').click();
  await expect(mail.getByText('Stopped. You will get no more of these.')).toBeVisible();
  await page.reload();
  await expect(own.getByLabel('Email')).not.toBeChecked();
  await expect(cover.getByLabel('Email')).toBeChecked();

  // A mail program does it with one request of its own, which has no page, cookie or origin.
  const answer = await fetch(world.publicOrigin + (await link('cover')), {
    method: 'POST',
    body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }),
  });
  expect(answer.status).toBe(200);
  await page.reload();
  await expect(cover.getByLabel('Email')).not.toBeChecked();
  await mail.goto(`/stop/${'x'.repeat(43)}`);
  await expect(mail.getByText(/This link no longer works/)).toBeVisible();
  await expect(button(mail, 'Stop them')).toHaveCount(0);
});

test('a volunteer offers help, is confirmed, and can step back without explaining', async ({
  world,
  page,
  browser,
}) => {
  await ready(world, page, 'Hana Helper');
  await world.shift('a1', {
    startsAt: '2027-07-14T16:00:00Z',
    endsAt: '2027-07-14T18:00:00Z',
    people: 1,
  });
  await world.shift('a1', {
    startsAt: '2027-07-14T17:00:00Z',
    endsAt: '2027-07-14T19:00:00Z',
    role: 'Shoe racks',
  });
  await page.goto('/m/example-north/volunteer');
  const shift = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await shift('Door welcome').getByRole('button').click();
  await expect(shift('Door welcome').getByRole('status')).toBeVisible();
  await shift('Shoe racks').getByRole('button').click();
  await expect(shift('Shoe racks').getByRole('alert')).toContainText(
    'You already have a shift at this time.',
  );

  const lead = await staff(world, browser, 'Cora Coordinator', [{ role: 'coordinator', at: 'a1' }]);
  await lead.getByRole('link', { name: 'Shifts' }).click();
  await button(lead, 'Confirm Hana Helper').click();
  await expect(lead.getByText('Everyone is there')).toBeVisible();
  await expect(lead.getByText(/@example\.org/)).toHaveCount(0);

  await page.goto('/account');
  await button(page, 'Step back').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, step back' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await lead.reload();
  // The coordinator learns that someone is missing, not who stepped back.
  await expect(lead.getByText('1 more needed')).toBeVisible();
  await expect(lead.getByText('Hana Helper')).toHaveCount(0);
  await button(lead, 'Tell people about the gap').first().click();
  await expect(lead.getByText(/People were told at/)).toHaveCount(1);
});

test('an event needs two people, and a cancelled date is marked at once', async ({
  world,
  page,
  browser,
}) => {
  await sameClock(world, page, MONDAY);
  await world.community('a1');
  const edris = await staff(world, browser, 'Edris Editor', [{ role: 'content_editor', at: 'a1' }]);
  await edris.getByRole('link', { name: 'Events' }).click();
  await button(edris, 'Prepare an event').click();
  await edris.getByLabel('Title').fill('Example study circle');
  await edris.getByLabel('What happens').fill('An invented event for testing.');
  await edris.getByLabel('Where', { exact: true }).fill('Upstairs hall');
  await edris.getByLabel('Getting in and taking part').fill('Lift from the side entrance.');
  await edris.getByLabel('Every week').check();
  await edris.getByLabel('First date').fill('2027-10-17');
  await edris.getByLabel('Last date').fill('2027-11-07');
  await edris.getByLabel('Starts at').fill('1900');
  await edris.getByLabel('Sun 24 Oct 2027').uncheck();
  await edris.getByLabel('People need to book').check();
  await edris.getByLabel('Places', { exact: true }).fill('12');
  await button(edris, 'Send for approval').click();
  await expect(edris.getByText('You wrote this, so another person approves it.')).toBeVisible();
  await expect(edris.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  await page.goto(EVENTS);
  await expect(page.getByText('Example study circle')).toHaveCount(0);

  const rukhsana = await staff(world, browser, 'Rukhsana Reviewer', [
    { role: 'content_approver', at: 'a1' },
  ]);
  await rukhsana.getByRole('link', { name: 'Events' }).click();
  await button(rukhsana, 'Approve this event').click();
  await expect(rukhsana.getByText('Showing')).toBeVisible();
  await page.reload();
  // The same time by the clock on the wall, before and after the clocks go back (C01).
  await expect(page.getByRole('link', { name: 'Example study circle' })).toHaveCount(3);
  await expect(page.getByText('19:00')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: plain('Sunday 24 October 2027') })).toHaveCount(0);

  await button(rukhsana, 'Cancel this date').last().click();
  await rukhsana.getByRole('alertdialog').getByRole('button', { name: 'Cancel it now' }).click();
  await expect(rukhsana.getByText('Cancelled', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Cancelled', { exact: true })).toHaveCount(1);
});

test('the office books by the same rules and sees who is coming', async ({
  world,
  page,
  browser,
}) => {
  await ready(world, page);
  const [date = ''] = await world.event('a1', { ...CLASS, capacity: 2, maxSeats: 2 });
  await page.goto(`${EVENTS}/${date}`);
  await button(page, 'Book').click();
  await expect(says(page, 'You have a place')).toBeVisible();
  const desk = await staff(world, browser, 'Cora Coordinator', [{ role: 'coordinator', at: 'a1' }]);
  await desk.getByRole('link', { name: 'Bookings' }).click();
  await desk.getByRole('link', { name: /Example class/ }).click();
  await expect(desk.getByText('Maryam Member', { exact: true })).toBeVisible();
  await desk.getByLabel('Name to call out').fill('Sister at the counter');
  await desk.getByLabel('Places', { exact: true }).fill('2');
  await button(desk, 'Book').click();
  await expect(desk.getByText(/not enough|places left/i).first()).toBeVisible();
  await desk.getByLabel('Put them on the waiting list').check();
  await button(desk, 'Book').click();
  await expect(desk.getByText('Sister at the counter: waiting.')).toBeVisible();
  await expect(desk.getByLabel('Name to call out')).toHaveValue('');
  await desk.getByRole('button', { name: 'Cancel the booking of Sister at the counter' }).click();
  await desk.getByRole('alertdialog').getByRole('button', { name: 'Cancel the booking' }).click();
  await expect(desk.getByText('1 cancelled or not taken')).toBeVisible();
});

test('a mosque without these services shows none of them', async ({ world, page, browser }) => {
  await sameClock(world, page, MONDAY);
  await page.goto('/m/example-west/events');
  await expect(page.getByRole('link', { name: /volunteer|help/i })).toHaveCount(0);
  expect((await page.goto('/m/example-west/volunteer'))?.status()).toBe(404);
  const lead = await staff(world, browser, 'Cora Coordinator', [
    { role: 'coordinator', at: 'a1' },
    { role: 'content_editor', at: 'a1' },
  ]);
  await expect(lead.getByRole('link', { name: 'Notices' })).toBeVisible();
  for (const name of ['Events', 'Bookings', 'Shifts'])
    await expect(lead.getByRole('link', { name, exact: true })).toHaveCount(0);
});
