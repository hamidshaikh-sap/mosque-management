import AxeBuilder from '@axe-core/playwright';
import type { Browser, Locator, Page } from '@playwright/test';
import {
  colleague,
  device,
  expect,
  IDS,
  sameClock,
  says,
  test,
  watch,
  type World,
} from './world.js';

/** 16:30 in the UK. The class starts at 17:00, so its register is open. */
const NOW = '2027-07-05T15:30:00Z';
const STAFF = `/sites/${IDS.a1}`;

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
  const page = await colleague(world, browser, await world.person(name, [{ role, at: 'a1' }]), NOW);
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
const panel = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });

test('a class from its first plan to a parent who sees it, and no longer', async ({
  world,
  browser,
  page: phone,
}) => {
  test.setTimeout(90_000);
  await sameClock(world, phone, NOW);
  await world.education('a1');
  const teacher = await staff(world, browser, 'Tariq Teacher', 'teacher');
  await teacher.getByRole('link', { name: 'Your classes' }).click();
  await expect(says(teacher, 'No class is given to you now.')).toBeVisible();

  // The lead plans the class. The first Monday is today and one Monday is a holiday.
  const lead = await staff(world, browser, 'Layla Lead', 'safeguarding_lead');
  await lead.getByRole('link', { name: 'Classes', exact: true }).click();
  await button(lead, 'Start a class').click();
  await lead.getByLabel('Name', { exact: true }).fill('Example reading class');
  await lead.getByLabel('Where it meets').fill('Room 1');
  await lead.getByLabel('First day').fill('2027-07-05');
  await lead.getByLabel('Last day').fill('2027-07-26');
  await lead.getByLabel('Monday').check();
  await lead.getByLabel('Starts at (UK time)').fill('1700');
  await expect(says(lead, '4 lessons.')).toBeVisible();
  await lead.getByLabel('Mon 19 Jul 2027').uncheck();
  await expect(says(lead, '3 lessons.')).toBeVisible();
  await button(lead, 'Start the class').click();
  await expect(says(lead, 'No teacher')).toBeVisible();
  await lead.getByRole('link', { name: 'Example reading class' }).click();
  await expect(panel(lead, 'Coming lessons').getByRole('listitem')).toHaveCount(3);
  await button(lead, 'Give it to a teacher').click();
  await lead.getByLabel('Teacher', { exact: true }).selectOption('Tariq Teacher');
  await button(lead, 'Give the class').click();
  await expect(says(panel(lead, 'Teachers'), 'Until Mon 26 Jul 2027')).toBeVisible();
  await button(lead, 'Add a child').click();
  await lead.getByLabel('Name of the child').fill('Example Child');
  await lead.getByLabel('Who may collect the child').fill('Maryam Mother or Aunt Example');
  await button(lead, 'Add the child').click();
  await expect(says(lead, 'No guardian is linked')).toBeVisible();

  // The parent stands at the desk with a phone.
  await world.member(phone.context(), 'Maryam Mother');
  await phone.goto('/m/example-north/contact');
  await phone.getByRole('link', { name: 'Classes for children' }).click();
  await button(phone, 'Show my code').click();
  await expect(says(phone, 'It works until 16:30, Tuesday 6 July 2027.')).toBeVisible();
  const code = await phone.locator('p.clock').innerText();
  await lead.getByRole('link', { name: 'Example Child' }).click();
  await button(lead, 'Link a parent or guardian').click();
  await lead.getByLabel('Their code').fill('ZZZZZZ');
  await button(lead, 'Find them').click();
  await expect(lead.getByRole('alert').filter({ hasText: 'code' })).toBeVisible();
  await lead.getByLabel('Their code').fill(code.toLowerCase());
  await button(lead, 'Find them').click();
  await expect(says(lead, 'This code belongs to Maryam Mother.')).toBeVisible();
  await lead.getByLabel('Who they are to the child').selectOption('Parent');
  await lead.getByLabel('What you saw').selectOption('Birth certificate or adoption paper');
  await lead.getByLabel('Phone').fill('01632 960001');
  await button(lead, 'Link Maryam Mother').click();
  await expect(button(lead, 'End now : Maryam Mother')).toBeVisible();

  // The teacher marks the register and writes two notes.
  await teacher.reload();
  await teacher.getByRole('link', { name: 'Example reading class' }).click();
  await teacher.getByRole('link', { name: 'Mon 5 Jul 2027' }).click();
  await teacher.getByRole('group', { name: 'Example Child' }).getByLabel('Late').check();
  await button(teacher, 'Save the register').click();
  await expect(says(teacher, 'Saved. Guardians can see it now.')).toBeVisible();
  await teacher.getByRole('link', { name: 'Example Child' }).click();
  await expect(says(teacher, 'Maryam Mother or Aunt Example')).toBeVisible();
  await expect(teacher.getByRole('link', { name: '01632 960001' })).toBeVisible();
  for (const [readers, words] of [
    ['Parents and guardians', 'Reads with care'],
    ['Staff only', 'Words for the staff'],
  ] as const) {
    await button(teacher, 'Write a note').click();
    await teacher.getByLabel(readers).check();
    await teacher.getByLabel('Note', { exact: true }).fill(words);
    await button(teacher, 'Save the note').click();
    await expect(says(teacher, words)).toBeVisible();
  }

  // The parent sees the mark and one of the notes, and nothing about collection.
  await phone.goto('/account');
  await phone.getByRole('link', { name: 'Example Child' }).click();
  await expect(phone.getByRole('heading', { name: 'Example reading class' })).toBeVisible();
  await expect(says(phone, 'Late')).toBeVisible();
  await expect(says(phone, 'Reads with care')).toBeVisible();
  const words = await phone.locator('main').innerText();
  for (const secret of ['Words for the staff', 'Aunt', '960001', 'Tariq'])
    expect(words).not.toContain(secret);
  const { violations } = await new AxeBuilder({ page: phone }).analyze();
  expect(violations).toEqual([]);

  // The lead reads both notes, then ends the link. The parent's open page closes on its next look.
  await lead.reload();
  await expect(says(lead, 'Words for the staff')).toBeVisible();
  await button(lead, 'End now : Maryam Mother').click();
  await yes(lead, 'End it now');
  await expect(says(lead, 'Nobody is linked')).toBeVisible();
  await phone.reload();
  await expect(says(phone, 'This is no longer available here.')).toBeVisible();
  await expect(phone.getByText('Example reading class')).toHaveCount(0);
  await phone.goto('/account');
  await expect(phone.getByRole('heading', { name: 'Your bookings' })).toBeVisible();
  await expect(phone.getByRole('heading', { name: 'Your children' })).toHaveCount(0);
});

test('a child who moves leaves the old teacher with an empty register', async ({
  world,
  browser,
}) => {
  world.setNow(NOW);
  await world.education('a1');
  const teacher = await staff(world, browser, 'Tariq Teacher', 'teacher');
  await world.member(await browser.newContext(), 'Maryam Mother');
  const school = await world.school('a1', { teacher: 'Tariq Teacher', guardian: 'Maryam Mother' });
  const child = `${STAFF}/teaching/${school.course}/children/${school.child}`;
  await teacher.goto(child);
  await expect(says(teacher, 'Private words')).toBeVisible();
  const lead = await staff(world, browser, 'Layla Lead', 'safeguarding_lead');
  await lead.goto(`${STAFF}/children/${school.child}`);
  await button(lead, 'Leave : Example class').click();
  await yes(lead, 'End it now');
  await expect(says(lead, 'In no class since Mon 5 Jul 2027.')).toBeVisible();
  await teacher.reload();
  await expect(says(teacher, 'This child was not found')).toBeVisible();
  await expect(teacher.getByText('Private words')).toHaveCount(0);
  await teacher.goto(`${STAFF}/teaching/${school.course}/lessons/${school.lesson}`);
  await expect(says(teacher, 'No child is in this class.')).toBeVisible();
});

test('a site administrator has no way in to classes or children', async ({ world, browser }) => {
  world.setNow(NOW);
  await world.education('a1');
  await world.member(await browser.newContext(), 'Maryam Mother');
  const school = await world.school('a1', { guardian: 'Maryam Mother' });
  const admin = await staff(world, browser, 'Sara Admin', 'site_admin');
  await expect(admin.getByRole('link', { name: 'People' })).toBeVisible();
  await expect(admin.getByRole('link', { name: /classes/i })).toHaveCount(0);
  for (const path of [
    'classes',
    `classes/${school.course}`,
    `children/${school.child}`,
    'teaching',
    `teaching/${school.course}/children/${school.child}`,
  ]) {
    await admin.goto(`${STAFF}/${path}`);
    await expect(admin.getByRole('main').getByRole('alert').first(), path).toBeVisible();
    await expect(admin.getByText('Example Child'), path).toHaveCount(0);
  }
});

test('a mosque without classes says nothing about them', async ({ world, browser }) => {
  const page = await device(world, browser, NOW);
  await page.goto('/m/example-north/contact');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Classes for children' })).toHaveCount(0);
  expect((await page.goto('/m/example-north/classes'))?.status()).toBe(404);
});
