import { FRIDAY, fridayInput, ordinaryInput } from '@mosque/domain/testing';
import type { Page } from '@playwright/test';
import { expect, leap, pass, sameClock, says, test, type World } from './world.js';

const HOUR = 3_600_000;
const times = (page: Page) => page.getByRole('table');

async function open(world: World, page: Page, iso = `${FRIDAY}T13:00:00Z`, path = '') {
  await sameClock(world, page, iso);
  await world.publish('a1', fridayInput());
  await page.goto(`/m/example-north${path}`);
  await expect(times(page)).toBeVisible();
  await expect(page.getByText(/^Current\. Checked at/)).toBeVisible();
  // A hall screen keeps its own page, so it can restart during an outage.
  if (path === '/display')
    await expect
      .poll(() => page.evaluate(async (p) => Boolean(await caches.match(p)), page.url()))
      .toBe(true);
}

test('a lost connection is named, and the times stop being called current', async ({
  world,
  page,
}) => {
  await open(world, page);
  await page.context().setOffline(true);
  await pass(world, [page], 40);
  await expect(says(page, 'Not connected')).toBeVisible();
  await expect(says(page, 'Current. Checked at 14:00')).toBeVisible();
  await pass(world, [page], 30);
  await expect(
    says(page, 'Last checked at 14:00, Friday 9 July 2027. These times may have changed.'),
  ).toBeVisible();
  await expect(page.getByText(/^Current/)).toHaveCount(0);
  await expect(times(page)).toBeVisible();

  await page.context().setOffline(false);
  await pass(world, [page], 30);
  await expect(says(page, 'Current. Checked at 14:01')).toBeVisible();
  await expect(page.getByText('Not connected')).toHaveCount(0);
});

for (const [name, path] of [
  ['a phone', ''],
  ['the hall screen', '/display'],
] as const) {
  test(`${name} hides unchecked times after six hours, and not before`, async ({ world, page }) => {
    await open(world, page, `${FRIDAY}T09:00:00Z`, path);
    await page.context().setOffline(true);
    await leap(world, page, 6 * HOUR - 60_000);
    await expect(times(page)).toBeVisible();
    await pass(world, [page], 70);
    await expect(times(page)).toHaveCount(0);
    await expect(
      page
        .getByText('These times have not been checked for six hours, so they are hidden.')
        .first(),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /01632 960101/ })).toBeVisible();
  });
}

test('times end at midnight at the mosque, even without a connection', async ({ world, page }) => {
  await open(world, page, `${FRIDAY}T22:30:00Z`); // 23:30
  await page.context().setOffline(true);
  await leap(world, page, 29 * 60_000);
  await expect(times(page)).toBeVisible();
  await pass(world, [page], 70);
  await expect(times(page)).toHaveCount(0);
  await expect(says(page, 'Waiting for the timetable. Check the connection.')).toBeVisible();
});

test('times end when their approved source ends', async ({ world, page }) => {
  await sameClock(world, page, `${FRIDAY}T13:00:00Z`);
  await world.publish('a1', fridayInput(), { sourceExpiresAt: new Date(`${FRIDAY}T13:20:00Z`) });
  await page.goto('/m/example-north');
  await expect(says(page, 'Approved source ends 14:20')).toBeVisible();
  await page.context().setOffline(true);
  await leap(world, page, 19 * 60_000);
  await expect(times(page)).toBeVisible();
  await pass(world, [page], 70);
  await expect(times(page)).toHaveCount(0);
  await expect(says(page, 'The approved timetable has ended.')).toBeVisible();
});

test('a device with the wrong time shows no times', async ({ world, page }) => {
  await sameClock(world, page, `${FRIDAY}T13:00:00Z`);
  await world.publish('a1', fridayInput());
  await page.clock.setSystemTime(new Date(`${FRIDAY}T15:00:00Z`));
  await page.goto('/m/example-north');
  await expect(page.getByText(/The clock on this device looks wrong/).first()).toBeVisible();
  await expect(times(page)).toHaveCount(0);
});

test('a saved mosque opens during an outage, and an unsaved one does not', async ({
  world,
  page,
}) => {
  await open(world, page);
  await expect(says(page, 'Nothing is sent.')).toBeVisible();
  await page.getByRole('button', { name: 'Save on this device' }).click();
  await expect(says(page, 'Saved. It opens without a connection.')).toBeVisible();

  await world.web.stop();
  await leap(world, page, 20 * 60_000);
  await page.reload();
  await expect(times(page)).toBeVisible();
  await expect(says(page, 'Last checked at 14:00')).toBeVisible();
  await expect(says(page, 'Not connected')).toBeVisible();
  await page.goto('/m/example-north/visit');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Visit: Example North Mosque');

  await page.goto('/m/example-west');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are not connected');
  await expect(page.getByRole('link', { name: 'Example North Mosque' })).toBeVisible();

  // Tomorrow the kept page has nothing left that it may show.
  await leap(world, page, 11 * HOUR);
  await page.goto('/m/example-north');
  await expect(says(page, 'Waiting for the timetable. Check the connection.')).toBeVisible();
  await expect(page.getByText('14:30')).toHaveCount(0);
});

test('the hall screen restarts during an outage and still obeys the six-hour limit', async ({
  world,
  page,
}) => {
  await open(world, page, `${FRIDAY}T09:00:00Z`, '/display');
  await world.web.stop();
  await leap(world, page, 2 * HOUR);
  await page.reload();
  await expect(times(page)).toBeVisible();
  await expect(says(page, 'Last checked at 10:00')).toBeVisible();
  await leap(world, page, 4 * HOUR);
  await page.reload();
  await expect(page.getByText(/have not been checked for six hours/).first()).toBeVisible();
  await expect(times(page)).toHaveCount(0);
});

const kept = (page: Page) =>
  page.evaluate(async () => ({
    stored: Object.keys(localStorage),
    pages: await caches.keys(),
    workers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
const NOTHING = { stored: [], pages: [], workers: 0 };

async function saveIt(page: Page) {
  await page.getByRole('button', { name: 'Save on this device' }).click();
  await expect(says(page, 'Saved. It opens without a connection.')).toBeVisible();
}

test('removing the only saved mosque leaves nothing behind', async ({ world, page }) => {
  await open(world, page);
  await saveIt(page);
  expect((await kept(page)).workers).toBe(1);
  await page.getByRole('button', { name: 'Remove from this device' }).click();
  await expect(page.getByRole('button', { name: 'Save on this device' })).toBeEnabled();
  expect(await kept(page)).toEqual(NOTHING);
});

test('one saved mosque opens at once; several are listed and removed together', async ({
  world,
  page,
}) => {
  await open(world, page);
  await saveIt(page);
  await page.goto('/visit');
  await expect(page).toHaveURL(/\/m\/example-north\/visit$/);
  await page.goto('/m/example-central');
  await saveIt(page);
  await page.goto('/today');
  await expect(page.getByRole('main').getByRole('link')).toHaveCount(2);
  // A page that was only visited is not kept.
  await page.goto('/m/example-west');
  const pages = () =>
    page.evaluate(async () => {
      const keys = await (await caches.open('pages-1')).keys();
      return [
        ...new Set(keys.map((k) => new URL(k.url).pathname.split('/').slice(0, 3).join('/'))),
      ];
    });
  expect((await pages()).sort()).toEqual(['/m/example-central', '/m/example-north', '/offline']);
  // Removing one keeps the other.
  await page.goto('/m/example-central');
  await page.getByRole('button', { name: 'Remove from this device' }).click();
  await expect.poll(async () => (await pages()).sort()).toEqual(['/m/example-north', '/offline']);
  await saveIt(page);
  await page.goto('/today');
  await page.getByRole('button', { name: 'Remove all saved mosques' }).click();
  await expect(says(page, 'No mosque is saved on this device.')).toBeVisible();
  await expect.poll(() => kept(page)).toEqual(NOTHING);
});

test('nothing is kept on a device until somebody asks for it', async ({ world, page }) => {
  await open(world, page);
  expect(await kept(page)).toEqual(NOTHING);
  expect(await page.context().cookies()).toEqual([]);
});

test('an open screen moves to the new day by itself', async ({ world, page }) => {
  await sameClock(world, page, `${FRIDAY}T22:58:00Z`);
  await world.publish('a1', fridayInput());
  await world.publish('a1', ordinaryInput('2027-07-10'));
  await page.goto('/m/example-north/display');
  await expect(says(page, 'Friday 9 July 2027')).toBeVisible();
  await pass(world, [page], 180);
  await expect(says(page, 'Northtown · Saturday 10 July 2027')).toBeVisible();
  await expect(page.getByText(/^Current/)).toBeVisible();
});
