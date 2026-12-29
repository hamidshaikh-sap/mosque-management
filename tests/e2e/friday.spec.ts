import { FRIDAY, fridayInput, ordinaryInput } from '@mosque/domain/testing';
import { device, expect, pass, plain, sameClock, says, test } from './world.js';

const AT_TWO = `${FRIDAY}T13:00:00Z`; // 14:00 in the United Kingdom

test('a visitor finds a mosque and reads its next congregation', async ({ world, page }) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput('14:30', '14:45'));
  await page.goto('/');
  await page.getByLabel('Mosque name, town or postcode district').fill('northtown');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('heading', { name: '1 mosque' })).toBeVisible();
  const card = page.getByRole('listitem').filter({ hasText: 'Example North Mosque' });
  await expect(card).toContainText('Northtown');
  await expect(card).toContainText(plain('Friday 9 July 2027'));
  await expect(card).toContainText('14:45');
  await expect(card).toContainText('Iqamah');

  await card.getByRole('link', { name: 'Example North Mosque' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Example North Mosque');
  await expect(says(page, 'Northtown · Friday 9 July 2027')).toBeVisible();
  const next = page.getByRole('row', { name: plain('Jumu’ah, session 2') });
  await expect(next).toHaveAttribute('aria-current', 'true');
  await expect(next).toContainText('Khutbah 14:30');
  await expect(says(page, 'In 45 minutes')).toBeVisible();
  await expect(says(page, 'Current. Checked at 14:00.')).toBeVisible();
});

test('a correction reaches a phone and the hall screen within a minute', async ({
  world,
  page,
  browser,
}) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput('14:15', '14:30'));
  const hall = await device(world, browser, AT_TWO, { viewport: { width: 1920, height: 1080 } });
  await page.goto('/m/example-north');
  await hall.goto('/m/example-north/display');
  for (const p of [page, hall])
    await expect(p.getByText('14:30', { exact: true }).first()).toBeVisible();
  await expect(says(page, 'In 30 minutes')).toBeVisible();

  await world.publish('a1', fridayInput('14:30', '14:45'));
  await pass(world, [page, hall], 60);
  for (const p of [page, hall]) {
    await expect(p.getByText('14:45', { exact: true }).first()).toBeVisible();
    await expect(says(p, 'In 44 minutes')).toBeVisible();
  }
  // A screen reader hears the new answer once.
  await expect(page.getByRole('status').first()).toHaveText(
    plain('Next congregation: Jumu’ah, session 2, 14:45'),
  );
  await expect(says(page, 'Revision 2, approved 14:00')).toBeVisible();
});

test('a withdrawn day clears from connected screens within a minute', async ({
  world,
  page,
  browser,
}) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput());
  const hall = await device(world, browser, AT_TWO, { viewport: { width: 1920, height: 1080 } });
  await page.goto('/m/example-north');
  await hall.goto('/m/example-north/display');
  for (const p of [page, hall]) await expect(p.getByRole('table')).toBeVisible();

  await world.publish('a1', { withdraw: FRIDAY });
  await pass(world, [page, hall], 60);
  for (const p of [page, hall]) {
    await expect(says(p, 'The mosque has withdrawn the times for today.')).toBeVisible();
    await expect(p.getByRole('table')).toHaveCount(0);
    await expect(p.getByText('14:30')).toHaveCount(0);
    await expect(p.getByRole('link', { name: /01632 960101/ })).toBeVisible();
  }
});

test('a mosque taken off the list clears from an open screen', async ({ world, page }) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput());
  await world.notice('a1', { title: 'Book sale', body: 'After Asr.' });
  await page.goto('/m/example-north');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByText('Book sale')).toBeVisible();
  await world.t.admin.query(`update pub.site set visible = false where slug = 'example-north'`);
  await pass(world, [page], 60);
  await expect(says(page, 'This mosque is not listed at the moment.')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByText('Book sale')).toHaveCount(0);
});

test('the answer moves on as each congregation starts, and says when it cannot', async ({
  world,
  page,
}) => {
  await sameClock(world, page, `${FRIDAY}T21:55:00Z`);
  await world.publish('a1', fridayInput());
  await page.goto('/m/example-north');
  await expect(says(page, 'In 5 minutes')).toBeVisible();
  await pass(world, [page], 360);
  // Isha has started and tomorrow has no approved times, so the site does not guess.
  await expect(
    says(page, 'No more congregations are listed today. The mosque has not approved tomorrow yet.'),
  ).toBeVisible();

  await world.publish('a1', ordinaryInput('2027-07-10'));
  await pass(world, [page], 30);
  await expect(says(page, 'Tomorrow, Saturday 10 July 2027')).toBeVisible();
  await expect(says(page, '04:00')).toBeVisible();
});

test('a phone set to another country still shows the mosque’s own time', async ({
  world,
  browser,
}) => {
  await world.publish('a1', fridayInput());
  const phone = await device(world, browser, AT_TWO, { timezoneId: 'Asia/Karachi' });
  await phone.goto('/m/example-north');
  await expect(says(phone, 'Northtown')).toBeVisible();
  await expect(says(phone, 'Friday 9 July 2027')).toBeVisible();
  await expect(says(phone, 'In 30 minutes')).toBeVisible();
  await expect(says(phone, 'Current. Checked at 14:00.')).toBeVisible();
});

test('an urgent notice appears on the hall screen and leaves when it ends', async ({
  world,
  page,
}) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput());
  await page.goto('/m/example-north/display');
  await expect(page.getByRole('table')).toBeVisible();
  await world.notice('a1', {
    title: 'Main door blocked',
    body: 'Use Sample Lane.',
    urgent: true,
    hours: 1,
  });
  await world.notice('a1', { title: 'Book sale', body: 'After Asr.' });
  await pass(world, [page], 30);
  await expect(says(page, 'Main door blocked')).toBeVisible();
  // Only urgent notices interrupt the hall.
  await expect(page.getByText('Book sale')).toHaveCount(0);
  await pass(world, [page], 3600);
  await expect(page.getByText('Main door blocked')).toHaveCount(0);
});
