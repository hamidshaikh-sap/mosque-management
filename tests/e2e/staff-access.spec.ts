import AxeBuilder from '@axe-core/playwright';
import { FRIDAY, fridayInput } from '@mosque/domain/testing';
import type { Browser, Page } from '@playwright/test';
import { colleague, expect, IDS, test, watch, type World } from './world.js';

const AT_TWO = `${FRIDAY}T13:00:00Z`;
const SITE = `/sites/${IDS.a1}`;
const PAGES = [
  '/',
  SITE,
  `${SITE}/timetable`,
  `${SITE}/timetable/${FRIDAY}`,
  `${SITE}/timetable/${FRIDAY}/edit`,
  `${SITE}/timetable/2027-07-12`,
  `${SITE}/timetable/import`,
  `${SITE}/timetable/nonsense`,
  `${SITE}/notices`,
  `${SITE}/details`,
  `${SITE}/people`,
  `${SITE}/services`,
  `${SITE}/events`,
  `${SITE}/bookings`,
  `${SITE}/shifts`,
  `${SITE}/rooms`,
  `${SITE}/equipment`,
  `${SITE}/repairs`,
  `${SITE}/appointments`,
  `${SITE}/report`,
  `${SITE}/classes`,
  `${SITE}/teaching`,
  `${SITE}/help`,
  `${SITE}/cases`,
  `${SITE}/reviews`,
  `${SITE}/money`,
  `${SITE}/money/giving`,
  `${SITE}/money/entries`,
  `${SITE}/money/bank`,
  `${SITE}/money/gift-aid`,
  `${SITE}/money/book`,
  `${SITE}/record`,
  `/operators/${IDS.orgA}`,
  '/network',
  `/network/${IDS.orgA}`,
  '/nowhere',
  `/sites/${IDS.b1}`,
];

/** One person who sees every page, with something on each of them. */
async function everything(world: World, browser: Browser, options = {}) {
  world.setNow(AT_TWO);
  await world.publish('a1', fridayInput());
  await world.notice('a1', { title: 'Book sale', body: 'After Asr in the side hall.' });
  await world.community('a1');
  await world.operations('a1');
  await world.education('a1');
  await world.care('a1');
  await world.facilities('a1');
  await world.event('a1', {
    startDate: '2027-07-14',
    title: 'Example class',
    weeklyUntil: '2027-08-25',
  });
  await world.shift('a1', { startsAt: '2027-07-14T16:00:00Z', endsAt: '2027-07-14T18:00:00Z' });
  const token = await world.person('Hafsa Everything', [
    { role: 'network_admin' },
    { role: 'operator_admin', at: 'orgA' },
    { role: 'site_admin', at: 'a1' },
    { role: 'timetable_editor', at: 'a1' },
    { role: 'content_editor', at: 'a1' },
    { role: 'content_approver', at: 'a1' },
    { role: 'coordinator', at: 'a1' },
    { role: 'caretaker', at: 'a1' },
    { role: 'safeguarding_lead', at: 'a1' },
    { role: 'teacher', at: 'a1' },
    { role: 'care_lead', at: 'a1' },
    { role: 'caseworker', at: 'a1' },
    { role: 'care_reviewer', at: 'a1' },
    { role: 'treasurer', at: 'a1' },
    { role: 'finance_reviewer', at: 'a1' },
  ]);
  const school = await world.school('a1', {
    teacher: 'Hafsa Everything',
    guardian: 'Fixture Approver',
  });
  const teaching = `${SITE}/teaching/${school.course}`;
  const care = await world.cases('a1', 'Hafsa Everything');
  const money = await world.finance('a1');
  const classes = [
    `${SITE}/classes/${school.course}`,
    `${SITE}/children/${school.child}`,
    teaching,
    `${teaching}/lessons/${school.lesson}`,
    `${teaching}/children/${school.child}`,
    `${SITE}/cases/${care.open}`,
    `${SITE}/money/bank/${money.statement}`,
  ];
  const page = await colleague(world, browser, token, AT_TWO, options);
  const faults = watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  return { page, faults, classes };
}

/** The automatic accessibility rules, on what the page shows now. */
const checker =
  (page: Page) =>
  async (where: string): Promise<void> => {
    await expect(page.locator('h1'), where).toHaveCount(1);
    await expect(page.getByText('Loading…')).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
      .analyze();
    const found = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`);
    expect.soft(found, where).toEqual([]);
  };

test('every staff page passes the automatic accessibility rules', async ({ world, browser }) => {
  test.setTimeout(90_000);
  const { page, faults, classes } = await everything(world, browser);
  const check = checker(page);
  await check('signed out');
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText('Hafsa Everything').first()).toBeVisible();
  for (const path of [...PAGES, ...classes]) {
    await page.goto(path);
    await check(path);
  }
  expect(faults).toEqual([]);
});

test('so does every open form, also with mistakes in it', async ({ world, browser }) => {
  test.setTimeout(90_000);
  const { page, faults, classes } = await everything(world, browser);
  const check = checker(page);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText('Hafsa Everything').first()).toBeVisible();
  await page.goto(`${SITE}/timetable/${FRIDAY}/edit`);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText('Correct these before you send the day:')).toBeVisible();
  await check('the editor with problems');
  await page.goto(`${SITE}/bookings`);
  await page
    .getByRole('link', { name: /Example class/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Book', exact: true })).toBeVisible();
  await check('the bookings of one date');
  await page.goto(`${SITE}/shifts`);
  await page.getByRole('button', { name: 'Ask for help' }).click();
  await check('asking for help');
  await page.goto(`${SITE}/rooms`);
  await page.getByRole('button', { name: 'Close for a time : Example hall' }).click();
  await page.getByRole('button', { name: 'Close the room' }).click();
  await expect(page.getByText('Fill this in.').first()).toBeVisible();
  await check('closing a room with problems');
  await page.goto(`${SITE}/repairs`);
  await page.getByRole('button', { name: 'Report something' }).click();
  await check('reporting a repair');
  await page.goto(`${SITE}/appointments`);
  await page.getByRole('button', { name: 'Offer times' }).click();
  await check('offering times');
  await page.goto(`${SITE}/classes`);
  await page.getByRole('button', { name: 'Start a class' }).click();
  await page.getByRole('button', { name: 'Start the class' }).click();
  await expect(page.getByText('Fill this in.').first()).toBeVisible();
  await check('a class with problems');
  await page.goto(classes[1] ?? '');
  await page.getByRole('button', { name: 'Check again : Fixture Approver' }).click();
  await page.getByRole('button', { name: 'Link a parent or guardian' }).click();
  await check('checking a guardian');
  await page.goto(classes[4] ?? '');
  await page.getByRole('button', { name: 'Write a note' }).click();
  await page.getByRole('button', { name: 'Save the note' }).click();
  await expect(page.getByText('Fill this in.').first()).toBeVisible();
  await check('a note with problems');
  await page.goto(`${SITE}/help`);
  await page.getByRole('button', { name: 'Write down a request' }).click();
  await page.getByRole('button', { name: 'Save the request' }).click();
  await expect(page.getByText('Fill this in.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Give it to somebody else' }).click();
  await page.getByRole('button', { name: 'Change hours' }).click();
  await check('private help with problems');
  await page.goto(classes[5] ?? '');
  await page.getByRole('button', { name: 'Write down a call or a note' }).click();
  await page.getByRole('button', { name: 'Save it' }).click();
  await page.getByRole('button', { name: 'Finish this case' }).click();
  await page.getByRole('button', { name: 'Finish it now' }).click();
  await expect(page.getByText('Choose one.')).toHaveCount(2);
  await check('a case with problems');
  await page.goto(`${SITE}/events`);
  await page.getByRole('button', { name: 'Prepare an event' }).click();
  await page.getByLabel('Every week').check();
  await page.getByLabel('People need to book').check();
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText('Fill this in.').first()).toBeVisible();
  await check('an event with problems');
  await page.goto(`${SITE}/notices`);
  await page.getByRole('button', { name: 'Take it down' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await check('a question before a final step');
  expect(faults).toEqual([]);
});

test('nothing runs off a narrow screen', async ({ world, browser }) => {
  const { page, faults, classes } = await everything(world, browser, {
    viewport: { width: 320, height: 640 },
  });
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText('Hafsa Everything').first()).toBeVisible();
  for (const path of [...PAGES, ...classes]) {
    await page.goto(path);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByText('Loading…')).toHaveCount(0);
    const wide = await page.evaluate(() =>
      document.documentElement.scrollWidth <= 320
        ? []
        : [...document.querySelectorAll('main *, header *, nav *')]
            .filter((e) => e.getBoundingClientRect().right > 320)
            .map((e) => e.outerHTML.slice(0, 120)),
    );
    expect.soft(wide, path).toEqual([]);
  }
  // The iqamah is the last column. Nobody should approve a day without seeing it.
  await page.goto(`${SITE}/timetable/${FRIDAY}`);
  const times = page.getByRole('region', { name: 'Times for this day' });
  await expect(times).toBeVisible();
  expect(await times.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(faults).toEqual([]);
});
