import { FRIDAY, fridayInput } from '@mosque/domain/testing';
import { expect, plain, sameClock, says, test } from './world.js';

const AT_TWO = `${FRIDAY}T13:00:00Z`;

test('the paper copy is dated and says when to throw it away', async ({ world, page }) => {
  await sameClock(world, page, AT_TWO);
  await world.publish('a1', fridayInput());
  await page.goto('/m/example-north');
  await page.getByRole('link', { name: 'Print this day' }).click();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(plain('Friday 9 July 2027'));
  await expect(says(page, 'Revision 1, approved 14:00, Friday 9 July 2027')).toBeVisible();
  await expect(says(page, 'Printed 14:00, Friday 9 July 2027')).toBeVisible();
  await expect(
    page.getByText(/Remove this sheet when a newer revision is published/),
  ).toBeVisible();
  await expect(page.getByText(/01632 960101/)).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
});

test('unknown facilities are said to be unknown, never guessed', async ({ page }) => {
  await page.goto('/');
  const west = page.getByRole('listitem').filter({ hasText: 'Example West Mosque' });
  await expect(says(west, 'Not confirmed')).toBeVisible();
  await expect(west.getByText('No', { exact: true })).toBeVisible();
  await page.getByLabel('Women’s space confirmed').check();
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('heading', { name: '2 mosques' })).toBeVisible();
  await expect(page.getByText('Example West Mosque')).toHaveCount(0);
});

test('a chosen mosque is where the site opens, until another is chosen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Example North Mosque' }).click();
  await expect(page).toHaveURL('/m/example-north');
  await expect(says(page, 'Your mosque')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await page.goto('/');
  await expect(page).toHaveURL('/m/example-north');
  await page.getByRole('link', { name: 'Change mosque' }).click();
  await expect(page.getByRole('heading', { name: 'Find your mosque' })).toBeVisible();
  await page.getByRole('link', { name: 'Example West Mosque' }).click();
  await page.goto('/');
  await expect(page).toHaveURL('/m/example-west');
});

test('a mosque opened from a link can be made the chosen one', async ({ page }) => {
  await page.goto('/m/example-central');
  await page.getByRole('button', { name: 'Make this my mosque' }).click();
  await expect(says(page, 'Your mosque')).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL('/m/example-central');
});

test('search explains itself when nothing matches', async ({ page }) => {
  await page.goto('/?q=nowhere&womensSpace=yes');
  await expect(page.getByRole('heading', { name: 'No mosques match' })).toBeVisible();
  await expect(page.getByText(/Try a nearby town/)).toBeVisible();
  await page.getByRole('link', { name: 'Clear the search' }).click();
  await expect(page.getByRole('heading', { name: '3 mosques' })).toBeVisible();
});

test('a full postcode is cut to its first part before it is sent', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Mosque name, town or postcode district').fill('ZZ1 4AB');
  const [request] = await Promise.all([
    page.waitForRequest((r) => r.isNavigationRequest()),
    page.getByRole('button', { name: 'Search' }).click(),
  ]);
  expect(new URL(request.url()).searchParams.get('q')).toBe('ZZ1');
  await expect(page.getByRole('heading', { name: '1 mosque' })).toBeVisible();
});

test('the contact page gives a number to call for a funeral, not a form', async ({ page }) => {
  await page.goto('/m/example-north/contact');
  await expect(says(page, 'Urgent, including a funeral (janazah)')).toBeVisible();
  await expect(page.getByRole('link', { name: /01632 960101/ }).first()).toHaveAttribute(
    'href',
    'tel:01632960101',
  );
  await expect(page.locator('form, input, textarea')).toHaveCount(0);
});

test('each host serves only its own side', async ({ world, page, request }) => {
  const staff = (path: string) =>
    request.get(`${world.publicOrigin}${path}`, {
      headers: { host: new URL(world.staffOrigin).host },
    });
  expect((await staff('/sw.js')).status()).toBe(404);
  expect((await staff('/manifest.webmanifest')).status()).toBe(404);
  expect((await staff('/m/example-north')).status()).toBe(404);
  expect((await page.goto('/staff'))?.status()).toBe(404);
  const other = await request.get('/', { headers: { host: 'evil.example' } });
  expect(other.status()).toBe(421);
  const wrongApi = await request.get('/v1/session', { headers: { host: 'evil.example' } });
  expect(wrongApi.status()).toBe(421);
});

test('pages send the security headers and no third party is contacted', async ({ world, page }) => {
  await world.publish('a1', fridayInput());
  const hosts = new Set<string>();
  page.on('request', (r) => hosts.add(new URL(r.url()).host));
  const response = await page.goto('/m/example-north');
  await page.waitForLoadState('networkidle');
  expect([...hosts]).toEqual([new URL(world.publicOrigin).host]);
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
  );
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(await page.context().cookies()).toEqual([]);
});
