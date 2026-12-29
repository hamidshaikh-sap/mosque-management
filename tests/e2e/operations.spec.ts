import type { Browser, Locator, Page } from '@playwright/test';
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
const PUBLIC = '/m/example-north/appointments';
const STAFF = `/sites/${IDS.a1}`;
const TEN = { startsAt: '2027-07-14T09:00:00Z', endsAt: '2027-07-14T09:20:00Z' }; // 10:00 in the UK
const HALF_PAST = { startsAt: '2027-07-14T09:30:00Z', endsAt: '2027-07-14T09:50:00Z' };

let faults: string[][] = [];
test.beforeEach(() => {
  faults = [];
});
test.afterEach(() => expect(faults.flat()).toEqual([]));

async function staff(
  world: World,
  browser: Browser,
  name: string,
  role: Parameters<World['person']>[1][number]['role'],
) {
  const page = await colleague(
    world,
    browser,
    await world.person(name, [{ role, at: 'a1' }]),
    MONDAY,
  );
  faults.push(watch(page));
  await page.goto(STAFF);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page;
}
const button = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole('button', { name, exact: true });
const yes = (page: Page, name: string) =>
  page.getByRole('alertdialog').getByRole('button', { name }).click();

test('for a funeral the number comes first, before any form or sign-in', async ({
  world,
  page,
}) => {
  await sameClock(world, page, MONDAY);
  await world.operations('a1');
  await page.goto('/m/example-north/contact');
  await page.getByRole('link', { name: 'Choose a time to see the imam or the office' }).click();
  await expect(page).toHaveURL(new RegExp(`${PUBLIC}$`));
  const first = page.locator('main h2').first();
  await expect(first).toHaveText('For a funeral (janazah), call now');
  await expect(page.locator('main a').first()).toHaveAttribute('href', /^tel:/);
  await expect(page.locator('main').getByRole('link', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('main form')).toHaveCount(0);
});

test('a member takes a time without giving a reason, and gives it back', async ({
  world,
  page,
}) => {
  await sameClock(world, page, MONDAY);
  await world.operations('a1');
  await world.slot('a1', { ...TEN, kind: 'nikah' });
  await world.slot('a1', HALF_PAST);
  await world.member(page.context(), 'Maryam Member');
  await page.goto(PUBLIC);
  await page.getByLabel('Plan a nikah').check();
  await expect(says(page, 'It does not register a marriage.')).toBeVisible();
  await expect(page.getByRole('group', { name: plain('Wednesday 14 July 2027') })).toBeVisible();
  // Another purpose has its own times.
  await expect(page.getByLabel(plain('10:30, Example office'))).toHaveCount(0);
  await page.getByLabel(plain('10:00, Example office')).check();
  await page.getByLabel('How many people come?').fill('4');
  await page.getByLabel('Phone number').fill('call me');
  // Nothing here asks why, and there is no box to write it in.
  await expect(page.locator('main textarea')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await button(page, 'Take this time').click();
  await expect(says(page, 'Use digits and spaces')).toBeVisible();
  await page.getByLabel('Phone number').fill('01632 960006');
  await button(page, 'Take this time').click();
  await expect(page.getByRole('heading', { name: 'The time is yours.' })).toBeFocused();
  await expect(says(page, '4 people')).toBeVisible();

  await page.getByRole('link', { name: 'See your page' }).click();
  await expect(page.getByRole('heading', { name: 'Your appointments' })).toBeVisible();
  await button(page, 'Give the time back').click();
  await yes(page, 'Yes, give it back');
  await expect(says(page, 'You gave this time back')).toBeVisible();
  await page.goto(PUBLIC);
  await page.getByLabel('Plan a nikah').check();
  await expect(page.getByLabel(plain('10:00, Example office'))).toBeVisible();
});

test('a time that someone else took meanwhile is explained', async ({ world, page, browser }) => {
  await sameClock(world, page, MONDAY);
  await world.operations('a1');
  await world.slot('a1', TEN);
  await world.slot('a1', HALF_PAST);
  await world.member(page.context(), 'Maryam Member');
  const yusuf = await device(world, browser, MONDAY);
  faults.push(watch(yusuf));
  await world.member(yusuf.context(), 'Yusuf Member');
  for (const p of [page, yusuf]) {
    await p.goto(PUBLIC);
    await p.getByLabel('Speak with the imam').check();
    await p.getByLabel(plain('10:00, Example office')).check();
  }
  await button(page, 'Take this time').click();
  await expect(page.getByRole('heading', { name: 'The time is yours.' })).toBeVisible();
  await button(yusuf, 'Take this time').click();
  await expect(says(yusuf, 'Someone else took this time.')).toBeVisible();
  await expect(yusuf.getByLabel(plain('10:30, Example office'))).toBeVisible();
});

test('two bookings never share a room, and closing it marks the one inside', async ({
  world,
  browser,
}) => {
  world.setNow(MONDAY);
  await world.operations('a1');
  const care = await staff(world, browser, 'Khadija Caretaker', 'caretaker');
  await care.getByRole('link', { name: 'Rooms' }).click();
  await button(care, 'Add a room').click();
  await button(care, 'Add the room').click();
  await expect(care.getByText('Fill this in.')).toBeVisible();
  await care.getByLabel('Name').fill('Upstairs hall');
  await care.getByLabel('How many people it holds').fill('60');
  await button(care, 'Add the room').click();
  await expect(care.getByRole('heading', { name: 'Upstairs hall' })).toBeVisible();

  const lead = await staff(world, browser, 'Cora Coordinator', 'coordinator');
  await lead.getByRole('link', { name: 'Rooms' }).click();
  await expect(button(lead, 'Add a room')).toHaveCount(0);
  const ask = async (purpose: string, time: string) => {
    await button(lead, 'Ask for a room').click();
    await lead
      .getByLabel('Room', { exact: true })
      .selectOption({ label: 'Upstairs hall (holds 60)' });
    await lead.getByLabel('What it is for').fill(purpose);
    await lead.getByLabel('Date').fill('2027-07-14');
    await lead.getByLabel('Starts at').fill(time);
    await button(lead, 'Ask for the room').click();
  };
  await ask('Study circle', '1900');
  await expect(lead.getByText('Waiting for the caretaker')).toBeVisible();
  await ask('Sisters’ meeting', '19:30');
  await expect(lead.getByText(/Someone else has this room/)).toBeVisible();
  await lead.getByLabel('Starts at').fill('20:00');
  await button(lead, 'Ask for the room').click();
  await expect(lead.getByText('Sisters’ meeting').first()).toBeVisible();

  await care.reload();
  await button(care, 'Approve Study circle').click();
  await expect(care.getByText(/Approved\. Asked by Cora Coordinator/)).toBeVisible();
  await button(care, 'Close for a time : Upstairs hall').click();
  await care.getByLabel('Closed from').fill('2027-07-14');
  await care.getByLabel('Time (UK)').first().fill('18:00');
  await care.getByLabel('Open again on').fill('2027-07-14');
  await care.getByLabel('Time (UK)').last().fill('17:00');
  await care.getByLabel('Reason').fill('New lights');
  await button(care, 'Close the room').click();
  await expect(care.getByText('Choose an end that is later than the start.').first()).toBeVisible();
  await care.getByLabel('Time (UK)').last().fill('20:00');
  await button(care, 'Close the room').click();
  await expect(care.getByText('1 booking falls in a closure.')).toBeVisible();

  await lead.reload();
  const marked = lead.locator('section', {
    has: lead.getByRole('heading', { name: 'These bookings need another room or time' }),
  });
  await expect(marked).toContainText('Study circle');
  await expect(marked).toContainText('Room closed: New lights');
  await expect(marked).not.toContainText('Sisters’ meeting');
  await button(marked, 'Cancel Study circle').click();
  await yes(lead, 'Cancel it now');
  await expect(marked).toHaveCount(0);

  await care.reload();
  await button(care, 'Drop this closure : Upstairs hall').click();
  await yes(care, 'Drop the closure');
  await expect(care.getByText('New lights')).toHaveCount(0);
});

test('equipment goes to one person at a time, and a late return stands out', async ({
  world,
  browser,
}) => {
  world.setNow(MONDAY);
  await world.operations('a1');
  const care = await staff(world, browser, 'Khadija Caretaker', 'caretaker');
  await care.getByRole('link', { name: 'Equipment' }).click();
  await button(care, 'Add equipment').click();
  await care.getByLabel('Name').fill('Projector');
  await care.getByLabel('Where it is kept').fill('Office cupboard');
  await button(care, 'Add it').click();
  await button(care, 'Lend : Projector').click();
  await care.getByLabel('Who takes it').fill('Example Borrower');
  await care.getByLabel('Back by').fill('2027-07-05');
  await button(care, 'Lend it').click();
  await expect(care.getByText('With Example Borrower until Mon 5 Jul 2027')).toBeVisible();
  await expect(button(care, 'Lend : Projector')).toHaveCount(0);
  await button(care, 'It is back : Projector').click();
  await expect(button(care, 'Lend : Projector')).toBeVisible();
  await expect(care.getByText('Example Borrower')).toHaveCount(0);
});

test('a danger goes to the top, and a repair ends with what was done', async ({
  world,
  browser,
}) => {
  world.setNow(MONDAY);
  await world.operations('a1');
  await world.facilities('a1');
  const care = await staff(world, browser, 'Khadija Caretaker', 'caretaker');
  await care.getByRole('link', { name: 'Repairs' }).click();
  await expect(care.getByRole('heading', { name: 'Example leak' })).toBeVisible();
  await button(care, 'Report something').click();
  await care.getByLabel('What is wrong').fill('Lift stops between floors');
  await care.getByLabel('Where or what').selectOption({ label: 'Example hall' });
  await care.getByLabel('Somebody could be hurt').check();
  await care.getByLabel('It keeps someone from getting in').check();
  await button(care, 'Report it').click();
  await expect(care.locator('article').first()).toContainText('Somebody could be hurt.');
  await expect(care.locator('article').first()).toContainText('Example hall. Reported at');
  await button(care, 'Say who does it : Lift stops between floors').click();
  await care.getByLabel('Who does it').fill('Example Lifts');
  await button(care, 'Save').click();
  await expect(care.getByText('Who does it: Example Lifts')).toBeVisible();
  await button(care, 'Close : Lift stops between floors').click();
  await care.getByLabel('What was done').fill('New door sensor');
  await button(care, 'Close the report').click();
  await expect(care.getByRole('heading', { name: 'Lift stops between floors' })).toHaveCount(0);
  await button(care, 'Closed').click();
  await expect(care.getByText(/New door sensor/)).toBeVisible();
});

test('the office offers times, helps someone at the counter, and calls after a withdrawal', async ({
  world,
  browser,
}) => {
  world.setNow(MONDAY);
  await world.operations('a1');
  const desk = await staff(world, browser, 'Cora Coordinator', 'coordinator');
  await desk.getByRole('link', { name: 'Appointments' }).click();
  await button(desk, 'Offer times').click();
  const kinds = desk.getByLabel('What for').locator('option');
  await expect(kinds).toHaveText([
    'Choose…',
    'Planning a nikah',
    'Speaking with the imam',
    'Visiting the mosque',
  ]);
  await desk.getByLabel('What for').selectOption({ label: 'Speaking with the imam' });
  await desk.getByLabel('Where').fill('Office, side door');
  await desk.getByLabel('Date').fill('2027-07-14');
  await desk.getByLabel('First one starts at').fill('10:00');
  await desk.getByLabel('How many, one after the other').fill('2');
  await button(desk, 'Offer the times').click();
  const first = 'Wed 14 Jul 2027, 10:00 to 10:20';
  await expect(desk.getByRole('heading', { name: first })).toBeVisible();
  await expect(
    desk.getByRole('heading', { name: 'Wed 14 Jul 2027, 10:20 to 10:40' }),
  ).toBeVisible();
  await button(desk, `Give it to someone : ${first}`).click();
  await desk.getByLabel('Name').fill('Example Guest');
  await desk.getByLabel('Phone').fill('01632 960007');
  await button(desk, 'Give the time').click();
  await expect(desk.getByRole('link', { name: '01632 960007' })).toBeVisible();
  await button(desk, `Withdraw : ${first}`).click();
  await yes(desk, 'Withdraw it now');
  await expect(desk.getByText(/Withdrawn\. Call whoever had it/)).toBeVisible();
  await expect(desk.getByText('Example Guest')).toBeVisible();

  const care = await staff(world, browser, 'Khadija Caretaker', 'caretaker');
  await expect(care.getByRole('link', { name: 'Rooms' })).toBeVisible();
  await expect(care.getByRole('link', { name: 'Appointments' })).toHaveCount(0);
});

test('the monthly review hides small groups and the total beside them', async ({
  world,
  browser,
}) => {
  world.setNow(MONDAY);
  await world.operations('a1');
  const [many] = await world.event('a1', { startDate: '2027-06-10', capacity: 100 });
  const [small] = await world.event('a1', {
    startDate: '2027-06-11',
    capacity: 100,
    audience: 'women',
  });
  for (const [id, taken] of [
    [many, 41],
    [small, 3],
  ])
    await world.t.admin.query('update pub.occurrence set taken = $2 where occurrence_id = $1', [
      id,
      taken,
    ]);
  const lead = await staff(world, browser, 'Sara Site', 'site_admin');
  await lead.getByRole('link', { name: 'Monthly review' }).click();
  await expect(
    lead.getByRole('heading', { name: 'Example North Mosque, June 2027' }),
  ).toBeVisible();
  const places = lead.locator('section', {
    has: lead.getByRole('heading', { name: 'Places booked at events' }),
  });
  await expect(places).toContainText('Events for everyone41');
  await expect(places).toContainText('Events for womenfewer than 10');
  await expect(places).toContainText('All togethernot given');
  await expect(lead.getByText('Comments and complaints are not collected here.')).toBeVisible();
  await lead.getByLabel('Month').selectOption({ label: 'May 2027' });
  await expect(lead.getByRole('heading', { name: 'Example North Mosque, May 2027' })).toBeVisible();
  await expect(places).toContainText('All together0');
  // On paper only the review itself is left.
  await lead.emulateMedia({ media: 'print' });
  await expect(lead.getByRole('navigation')).toBeHidden();
  await expect(lead.getByLabel('Month')).toBeHidden();
  await expect(places).toBeVisible();
});

test('a mosque without these services shows none of them', async ({ world, page, browser }) => {
  await sameClock(world, page, MONDAY);
  await page.goto('/m/example-north/contact');
  await expect(page.getByRole('link', { name: /Choose a time/ })).toHaveCount(0);
  expect((await page.goto(PUBLIC))?.status()).toBe(404);
  const care = await staff(world, browser, 'Khadija Caretaker', 'caretaker');
  for (const name of ['Rooms', 'Equipment', 'Repairs'])
    await expect(care.getByRole('link', { name, exact: true })).toHaveCount(0);
});
