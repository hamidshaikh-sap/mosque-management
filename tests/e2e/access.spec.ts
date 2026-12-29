import AxeBuilder from '@axe-core/playwright';
import { FRIDAY, fridayInput } from '@mosque/domain/testing';
import type { Page } from '@playwright/test';
import { expect, sameClock, test, type World } from './world.js';

const LANGUAGES = [
  ['en', 'ltr'],
  ['ar', 'rtl'],
  ['ur', 'rtl'],
  ['bn', 'ltr'],
] as const;
const PAGES = [
  '/',
  '/?q=example',
  '/?q=nowhere',
  '/today',
  '/visit',
  '/offline',
  '/m/example-north',
  '/m/example-north/visit',
  '/m/example-north/events',
  '/m/example-north/contact',
  '/m/example-north/print',
  '/m/example-north/display',
  '/m/example-west',
  '/m/example-west/display',
  '/m/nobody',
  '/m/example-north/volunteer',
  '/m/example-west/volunteer',
  '/m/example-north/appointments',
  '/m/example-west/appointments',
  '/m/example-north/classes',
  '/m/example-west/classes',
  '/m/example-north/help',
  '/m/example-west/help',
  '/m/example-north/give',
  '/m/example-west/give',
  '/m/example-north/give/thanks',
  '/m/example-west/give/thanks',
  '/account',
  '/account?at=example-north',
  '/sign-in?problem=expired',
  `/stop/${'x'.repeat(43)}`,
];
/** The events of the test, as pages and with someone signed in who takes part in them. */
let dates: string[] = [];

async function ready(world: World, page: Page, language: string, text = 'normal') {
  await sameClock(world, page, `${FRIDAY}T13:00:00Z`);
  await world.publish('a1', fridayInput());
  await world.notice('a1', {
    title: 'Main door blocked by building work until the end of August',
    body: 'Please use Sample Lane.\nStewards will help anyone who needs the lift.\n'.repeat(4),
    urgent: true,
  });
  await world.notice('a1', { title: 'Book sale', body: 'After Asr in the side hall.' });
  await world.community('a1');
  await world.operations('a1');
  await world.education('a1');
  await world.care('a1');
  await world.helpers('a1');
  await world.cases('a1', 'Fixture Approver');
  await world.finance('a1');
  const [open, full] = [
    await world.event('a1', { startDate: '2027-07-14', title: 'Example class for beginners' }),
    await world.event('a1', { startDate: '2027-07-15', title: 'Example lecture', capacity: null }),
  ];
  dates = [open[0], full[0]].map((id) => `/m/example-north/events/${id ?? ''}`);
  await world.shift('a1', { startsAt: '2027-07-14T16:00:00Z', endsAt: '2027-07-14T18:00:00Z' });
  const url = world.publicOrigin;
  await page.context().addCookies([
    { name: 'lang', value: language, url },
    { name: 'text', value: text, url },
  ]);
}

for (const [language, direction] of LANGUAGES) {
  test(`every public page passes the automatic accessibility rules in ${language}`, async ({
    world,
    page,
  }) => {
    await ready(world, page, language);
    for (const path of [...PAGES, ...dates]) {
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.locator('html')).toHaveAttribute('dir', direction);
      await expect(page.locator('h1')).toHaveCount(1);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
        .analyze();
      const found = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`);
      expect.soft(found, `${language} ${path}`).toEqual([]);
    }
  });

  // 320 pixels wide is what a 1280 pixel window becomes at 400% zoom.
  test(`nothing runs off a narrow screen with large text in ${language}`, async ({
    world,
    page,
  }) => {
    await ready(world, page, language, 'large');
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of [...PAGES, ...dates].filter((p) => !p.endsWith('/display'))) {
      await page.goto(path);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect.soft(width, `${language} ${path}`).toBeLessThanOrEqual(320);
    }
  });

  test(`the hall screen shows its last line on every common screen in ${language}`, async ({
    world,
    page,
  }) => {
    await ready(world, page, language);
    for (const [width, height] of [
      [1920, 1080],
      [1280, 720],
      [1080, 1920],
      [1024, 768],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/m/example-north/display');
      const size = `${language} ${width}x${height}`;
      await expect.soft(page.locator('footer'), size).toBeInViewport({ ratio: 1 });
      await expect.soft(page.locator('main'), size).toBeInViewport({ ratio: 1 });
      // The answer itself stays large enough to read from the back of a hall.
      const tall = await page
        .locator('h2 ~ p time')
        .evaluate((e) => e.clientHeight || e.getBoundingClientRect().height);
      expect.soft(tall, size).toBeGreaterThan(Math.min(width, height) * 0.14);
    }
  });
}

test('the keyboard reaches everything in reading order, with a visible mark', async ({
  world,
  page,
}) => {
  await ready(world, page, 'en');
  await page.goto('/m/example-north');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the main content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();

  await page.goto('/');
  const order: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const s = getComputedStyle(e);
      const name = e.getAttribute('aria-label') ?? e.textContent.trim();
      return {
        name: name || e.id,
        mark: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2,
      };
    });
    if (!at) break;
    expect(at.mark, `${at.name} shows focus`).toBe(true);
    order.push(at.name);
  }
  const place = (name: string) => order.findIndex((n) => n.includes(name));
  expect(place('Larger text')).toBeGreaterThan(place('UK Mosque Network'));
  // With no mosque chosen there is no mosque menu: the search comes straight after the header.
  expect(place('Contact')).toBe(-1);
  expect(place('Search')).toBeGreaterThan(place('العربية'));
  expect(place('Example West Mosque')).toBeGreaterThan(place('Search'));
});

test('larger text is one press and is remembered', async ({ world, page }) => {
  await ready(world, page, 'en');
  await page.goto('/m/example-north');
  const size = () => page.locator('h1').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  const before = await size();
  await page.getByRole('button', { name: 'Larger text' }).click();
  expect(await size()).toBeGreaterThan(before * 1.25);
  await page.goto('/m/example-north/visit');
  await expect(page.getByRole('button', { name: 'Larger text' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('the language switch keeps the page and is remembered', async ({ world, page }) => {
  await ready(world, page, 'en');
  await page.goto('/m/example-north/visit');
  await page.getByRole('link', { name: 'العربية' }).click();
  await expect(page).toHaveURL(/\/m\/example-north\/visit\?lang=ar$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await page.goto('/m/example-north');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  // Times keep their left-to-right order inside right-to-left text.
  const clock = page.locator('table .clock').first();
  await expect(clock).toHaveCSS('direction', 'ltr');
  await expect(clock).toHaveText('03:10');
});

test('every digit of a time takes the same room, so columns line up', async ({ world, page }) => {
  await ready(world, page, 'en');
  await page.goto('/m/example-north');
  await page.evaluate(() => document.fonts.ready);
  const widths = await page
    .locator('table td:last-child .clock')
    .evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().width * 4) / 4));
  expect(widths.length).toBeGreaterThan(5);
  // The next congregation is bolder, so it may differ by a hair.
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1.5);
});
