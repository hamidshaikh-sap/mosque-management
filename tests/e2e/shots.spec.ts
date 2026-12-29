import { fridayInput, ordinaryInput } from '@mosque/domain/testing';
import type { Page } from '@playwright/test';
import { colleague, expect, IDS, sameClock, test } from './world.js';

const OUT = process.env.SHOTS ?? '';
// People look at these, so they are as sharp as a modern screen.
test.use({ deviceScaleFactor: 2 });
test('screenshots', async ({ world, page }) => {
  await sameClock(world, page, '2027-07-09T13:00:00Z');
  await world.publish('a1', fridayInput('14:30', '14:45'));
  await world.notice('a1', {
    title: 'Car park closed on Friday',
    body: 'Please use Mill Street.\nStewards will help.',
    urgent: true,
  });
  const at = (path: string) => `${world.publicOrigin}${path}`;
  const shoot = async (
    name: string,
    path: string,
    size: { width: number; height: number },
    full = true,
  ) => {
    await page.setViewportSize(size);
    const res = await page.goto(at(path));
    expect(res?.status(), path).toBeLessThan(500);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  };
  const phone = { width: 390, height: 844 };
  const desk = { width: 1280, height: 800 };
  await shoot('find-phone', '/', phone);
  await shoot('find-desk', '/', desk);
  await shoot('results-desk', '/?q=example', desk);
  await shoot('site-phone', '/m/example-north', phone);
  await shoot('site-desk', '/m/example-north', desk);
  await shoot('visit-phone', '/m/example-north/visit', phone);
  await shoot('contact-phone', '/m/example-north/contact', phone);
  await shoot('events-phone', '/m/example-north/events', phone);
  await shoot('tv', '/m/example-north/display', { width: 1920, height: 1080 }, false);
  await shoot('print', '/m/example-north/print', { width: 794, height: 1123 });
  await page.context().addCookies([{ name: 'lang', value: 'ar', url: world.publicOrigin }]);
  await shoot('site-ar', '/m/example-north', phone);
  await shoot('tv-ar', '/m/example-north/display', { width: 1920, height: 1080 }, false);
  await page.context().addCookies([{ name: 'lang', value: 'ur', url: world.publicOrigin }]);
  await shoot('site-ur', '/m/example-north', phone);
  await shoot('tv-ur', '/m/example-north/display', { width: 1080, height: 1920 }, false);
  await page.context().addCookies([
    { name: 'lang', value: 'bn', url: world.publicOrigin },
    { name: 'text', value: 'large', url: world.publicOrigin },
  ]);
  await shoot('site-bn-large', '/m/example-north', { width: 320, height: 640 });
  await page.context().addCookies([{ name: 'lang', value: 'en', url: world.publicOrigin }]);
  await shoot('site-large', '/m/example-north', { width: 320, height: 640 });
});

test('screenshots of events and shifts', async ({ world, page, browser }) => {
  const at = '2027-07-05T09:00:00Z';
  await sameClock(world, page, at);
  await world.community('a1');
  const [date = ''] = await world.event('a1', {
    startDate: '2027-07-14',
    title: 'Example class for beginners',
    weeklyUntil: '2027-08-18',
    capacity: 12,
  });
  await world.event('a1', { startDate: '2027-07-16', title: 'Example lecture', capacity: null });
  await world.shift('a1', { startsAt: '2027-07-14T16:00:00Z', endsAt: '2027-07-14T18:00:00Z' });
  await world.notice('a1', { title: 'Book sale', body: 'After Asr in the side hall.' });
  await world.member(page.context(), 'Maryam Member');
  const shoot = async (p: Page, name: string, path: string) => {
    await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const event = `/m/example-north/events/${date}`;
  await page.setViewportSize({ width: 1280, height: 800 });
  await shoot(page, 'community-event-desk', event);
  await page.getByRole('button', { name: 'Book', exact: true }).click();
  await page.goto('/m/example-north/volunteer');
  await page.getByRole('button', { name: 'I can help' }).click();
  await expect(page.getByText('Waiting for the coordinator')).toBeVisible();
  await shoot(page, 'community-list-desk', '/m/example-north/events');
  await shoot(page, 'community-account-desk', '/account?at=example-north');
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, 'community-list-phone', '/m/example-north/events');
  await shoot(page, 'community-event-phone', event);
  await shoot(page, 'community-account-phone', '/account?at=example-north');
  await shoot(page, 'community-volunteer-phone', '/m/example-north/volunteer');
  await page.context().addCookies([{ name: 'lang', value: 'ar', url: world.publicOrigin }]);
  await shoot(page, 'community-event-ar', event);
  await shoot(page, 'community-account-ar', '/account?at=example-north');

  const token = await world.person('Hafsa Everything', [
    { role: 'content_editor', at: 'a1' },
    { role: 'content_approver', at: 'a1' },
    { role: 'coordinator', at: 'a1' },
  ]);
  const staff = await colleague(world, browser, token, at, {
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
  });
  const site = `/sites/${IDS.a1}`;
  await staff.goto(site);
  await staff.getByRole('link', { name: 'Sign in' }).click();
  await expect(staff.getByText('Hafsa Everything').first()).toBeVisible();
  await shoot(staff, 'staff-events', `${site}/events`);
  await staff.getByRole('button', { name: 'Prepare an event' }).click();
  await staff.getByLabel('Every week').check();
  await staff.getByLabel('First date').fill('2027-10-17');
  await staff.getByLabel('Last date').fill('2027-11-07');
  await staff.getByLabel('People need to book').check();
  await staff.screenshot({ path: `${OUT}/staff-event-form.png`, fullPage: true });
  await shoot(staff, 'staff-bookings', `${site}/bookings`);
  await shoot(staff, 'staff-bookings-one', `${site}/bookings/${date}`);
  await shoot(staff, 'staff-shifts', `${site}/shifts`);
});

test('screenshots of rooms and appointments', async ({ world, page, browser }) => {
  const at = '2027-07-05T09:00:00Z';
  await sameClock(world, page, at);
  await world.operations('a1');
  await world.facilities('a1');
  for (const hour of ['09', '11', '12'])
    for (const day of ['20', '22'])
      await world.slot('a1', {
        startsAt: `2027-07-${day}T${hour}:00:00Z`,
        endsAt: `2027-07-${day}T${hour}:20:00Z`,
        kind: 'nikah',
      });
  await world.member(page.context(), 'Maryam Member');
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const choose = async () => {
    await page.goto('/m/example-north/appointments');
    await page.locator('main input[name=kind]').first().check();
    await page.locator('main input[name=time]').nth(1).check();
  };
  await page.setViewportSize({ width: 390, height: 844 });
  await choose();
  await shoot(page, 'appointments-phone');
  await page.context().addCookies([{ name: 'lang', value: 'ur', url: world.publicOrigin }]);
  await choose();
  await shoot(page, 'appointments-ur');
  await page.context().addCookies([{ name: 'lang', value: 'en', url: world.publicOrigin }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await choose();
  await page.getByRole('button', { name: 'Take this time' }).click();
  await expect(page.getByRole('heading', { name: 'The time is yours.' })).toBeVisible();
  await shoot(page, 'appointments-taken-desk');
  await shoot(page, 'appointments-account-desk', '/account?at=example-north');

  const token = await world.person('Hafsa Everything', [
    { role: 'site_admin', at: 'a1' },
    { role: 'coordinator', at: 'a1' },
    { role: 'caretaker', at: 'a1' },
  ]);
  const site = `/sites/${IDS.a1}`;
  for (const [size, viewport] of [
    ['desk', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    const staff = await colleague(world, browser, token, at, { viewport, deviceScaleFactor: 2 });
    await staff.goto(site);
    await staff.getByRole('link', { name: 'Sign in' }).click();
    await expect(staff.getByText('Hafsa Everything').first()).toBeVisible();
    for (const path of ['rooms', 'equipment', 'repairs', 'appointments', 'report'])
      await shoot(staff, `staff-${path}-${size}`, `${site}/${path}`);
    await staff.goto(`${site}/rooms`);
    await staff.getByRole('button', { name: /Close for a time/ }).click();
    await shoot(staff, `staff-rooms-close-${size}`);
  }
});

test('screenshots of classes and children', async ({ world, browser, page }) => {
  const at = '2027-07-05T15:30:00Z';
  await sameClock(world, page, at);
  await world.education('a1');
  const token = await world.person('Hafsa Everything', [
    { role: 'safeguarding_lead', at: 'a1' },
    { role: 'teacher', at: 'a1' },
  ]);
  await world.member(page.context(), 'Maryam Member');
  const school = await world.school('a1', {
    teacher: 'Hafsa Everything',
    guardian: 'Maryam Member',
  });
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  for (const [size, viewport, lang] of [
    ['phone', { width: 390, height: 844 }, 'en'],
    ['ur', { width: 390, height: 844 }, 'ur'],
    ['desk', { width: 1280, height: 800 }, 'en'],
  ] as const) {
    await page.setViewportSize(viewport);
    await page.context().addCookies([{ name: 'lang', value: lang, url: world.publicOrigin }]);
    await page.goto('/m/example-north/classes');
    await page.locator('main button').first().click();
    await expect(page.locator('p.clock')).toBeVisible();
    await shoot(page, `classes-${size}`);
    await shoot(page, `child-${size}`, `/account/children/${school.child}`);
  }
  await shoot(page, 'account-child-desk', '/account');
  const site = `/sites/${IDS.a1}`;
  const teaching = `teaching/${school.course}`;
  for (const [size, viewport] of [
    ['desk', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    const staff = await colleague(world, browser, token, at, { viewport, deviceScaleFactor: 2 });
    await staff.goto(site);
    await staff.getByRole('link', { name: 'Sign in' }).click();
    await expect(staff.getByText('Hafsa Everything').first()).toBeVisible();
    for (const [name, path] of [
      ['classes', 'classes'],
      ['class', `classes/${school.course}`],
      ['child', `children/${school.child}`],
      ['teaching', 'teaching'],
      ['register', `${teaching}/lessons/${school.lesson}`],
      ['taught-child', `${teaching}/children/${school.child}`],
    ] as const)
      await shoot(staff, `staff-${name}-${size}`, `${site}/${path}`);
    await staff.getByRole('button', { name: 'Write a note' }).click();
    await shoot(staff, `staff-note-${size}`);
    await staff.goto(`${site}/classes`);
    await staff.getByRole('button', { name: 'Start a class' }).click();
    await staff.getByLabel('First day').fill('2027-07-05');
    await staff.getByLabel('Last day').fill('2027-09-27');
    await staff.getByLabel('Monday').check();
    await shoot(staff, `staff-class-start-${size}`);
  }
});

test('screenshots of private help', async ({ world, browser, page }) => {
  const at = '2027-07-05T09:30:00Z';
  await sameClock(world, page, at);
  await world.care('a1');
  const token = await world.person('Hafsa Everything', [
    { role: 'care_lead', at: 'a1' },
    { role: 'caseworker', at: 'a1' },
    { role: 'care_reviewer', at: 'a1' },
  ]);
  await world.helpers('a1');
  const care = await world.cases('a1', 'Hafsa Everything');
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  for (const [size, viewport, lang] of [
    ['phone', { width: 390, height: 844 }, 'en'],
    ['ar', { width: 390, height: 844 }, 'ar'],
    ['desk', { width: 1280, height: 800 }, 'en'],
  ] as const) {
    await page.setViewportSize(viewport);
    await page.context().addCookies([{ name: 'lang', value: lang, url: world.publicOrigin }]);
    await page.goto('/m/example-north/help');
    await page.locator('main input[type=checkbox]').first().check();
    await shoot(page, `help-${size}`);
    await page.locator('main form input').first().fill('Example Caller');
    await page.locator('main input[type=tel]').fill('07700 900123');
    await page.locator('main form button[type=submit]').first().click();
    const reference = await page.locator('p.clock').innerText();
    await page.locator('section[aria-labelledby=follow] input').fill(reference);
    await page.locator('section[aria-labelledby=follow] button[type=submit]').click();
    await expect(page.locator('section[aria-labelledby=follow] h3')).toBeVisible();
    await shoot(page, `help-sent-${size}`);
  }
  const site = `/sites/${IDS.a1}`;
  for (const [size, viewport] of [
    ['desk', { width: 1280, height: 800 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    const staff = await colleague(world, browser, token, at, { viewport, deviceScaleFactor: 2 });
    await staff.goto(site);
    await staff.getByRole('link', { name: 'Sign in' }).click();
    await expect(staff.getByText('Hafsa Everything').first()).toBeVisible();
    await shoot(staff, `staff-help-${size}`, `${site}/help`);
    await staff.getByRole('button', { name: 'Write down a request' }).click();
    await staff.getByRole('button', { name: 'Change hours' }).click();
    await staff.getByRole('button', { name: 'Give it to somebody else' }).first().click();
    await shoot(staff, `staff-help-forms-${size}`);
    await shoot(staff, `staff-cases-${size}`, `${site}/cases`);
    await staff.goto(`${site}/cases/${care.open}`);
    await staff.getByRole('button', { name: 'Write down a call or a note' }).click();
    await staff.getByRole('button', { name: 'Finish this case' }).click();
    await shoot(staff, `staff-case-${size}`);
    await shoot(staff, `staff-reviews-${size}`, `${site}/reviews`);
  }
});

test('screenshots of the staff workspace', async ({ world, browser }) => {
  const noon = '2027-07-09T11:00:00Z';
  world.setNow(noon);
  await world.publish('a1', fridayInput('14:15', '14:30'));
  for (const date of ['2027-07-10', '2027-07-11', '2027-07-12', '2027-07-13'])
    await world.publish('a1', ordinaryInput(date));
  await world.publish('a1', { withdraw: '2027-07-13' });
  await world.notice('a1', { title: 'Book sale', body: 'After Asr in the side hall.' });
  const editor = await world.person('Edris Editor', [{ role: 'timetable_editor', at: 'a1' }]);
  const lead = await world.person('Hafsa Everything', [
    { role: 'network_admin' },
    { role: 'operator_admin', at: 'orgA' },
    { role: 'site_admin', at: 'a1' },
    { role: 'timetable_approver', at: 'a1' },
    { role: 'content_editor', at: 'a1' },
    { role: 'content_approver', at: 'a1' },
  ]);
  const site = `/sites/${IDS.a1}`;
  const desk = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 };
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
  const open = async (token: string, options: object) => {
    const p = await colleague(world, browser, token, noon, options);
    await p.goto('/');
    return p;
  };
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const e = await open(editor, desk);
  await shoot(e, 'staff-sign-in');
  await e.getByRole('link', { name: 'Sign in' }).click();
  await expect(e.getByText('Edris Editor').first()).toBeVisible();
  await e.goto(`${site}/timetable/2027-07-09/edit`);
  const second = e.getByRole('group', { name: /session .?2/ });
  await second.getByLabel('Khutbah').fill('14:30');
  await second.getByLabel('Iqamah').fill('14:45');
  await shoot(e, 'staff-edit');
  await e.getByLabel('Source', { exact: true }).fill('Printed notice, 9 July 2027');
  await e.getByLabel('Note for your colleague').fill('The imam is delayed.');
  await e.getByRole('button', { name: 'Send for approval' }).click();
  await expect(e.getByText('You prepared this')).toBeVisible();
  await shoot(e, 'staff-mine');
  const l = await open(lead, desk);
  await l.getByRole('link', { name: 'Sign in' }).click();
  await shoot(l, 'staff-home', '/');
  await shoot(l, 'staff-today', site);
  await shoot(l, 'staff-month', `${site}/timetable`);
  await l.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(l.getByRole('heading', { name: 'Approve' })).toBeVisible();
  await shoot(l, 'staff-review');
  for (const page of ['notices', 'details', 'people', 'services', 'record'])
    await shoot(l, `staff-${page}`, `${site}/${page}`);
  await shoot(l, 'staff-operator', `/operators/${IDS.orgA}`);
  await shoot(l, 'staff-network', '/network');
  await shoot(l, 'staff-network-one', `/network/${IDS.orgA}`);
  const m = await open(lead, phone);
  await m.getByRole('link', { name: 'Sign in' }).click();
  await shoot(m, 'staff-phone-month', `${site}/timetable`);
  await m.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(m.getByRole('heading', { name: 'Approve' })).toBeVisible();
  await shoot(m, 'staff-phone-review');
});

test('screenshots of giving and money', async ({ world, browser, page }) => {
  test.setTimeout(120_000);
  const at = '2027-07-05T09:30:00Z';
  await sameClock(world, page, at);
  const { statement } = await world.finance('a1');
  const phone = { width: 390, height: 844 };
  const desk = { width: 1280, height: 800 };
  const shoot = async (p: Page, name: string, path?: string) => {
    if (path) await p.goto(path);
    await expect(p.getByText('Loading…')).toHaveCount(0);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const give = '/m/example-north/give';
  const language = (value: string) =>
    page.context().addCookies([{ name: 'lang', value, url: world.publicOrigin }]);
  for (const [size, viewport] of Object.entries({ phone, desk })) {
    await page.setViewportSize(viewport);
    await page.goto(give);
    await page.getByLabel('Amount in pounds').fill('25');
    await page.getByLabel('Add Gift Aid to this gift').check();
    await shoot(page, `give-${size}`);
  }
  await page.setViewportSize(phone);
  for (const lang of ['ar', 'ur', 'bn']) {
    await language(lang);
    await shoot(page, `give-${lang}`, give);
  }
  await language('en');
  await page.goto(give);
  await page.getByLabel('Amount in pounds').fill('25');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('link', { name: 'Go to the payment page' })).toBeVisible();
  await shoot(page, 'give-reference');
  await page.getByRole('link', { name: 'Go to the payment page' }).click();
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page).toHaveURL(/thanks$/);
  await world.settle('a1');
  await shoot(page, 'give-receipt', `${give}/thanks`);
  world.company.adjust('acct_Examplea1', -100);
  await world.company.deposit('acct_Examplea1');
  await world.settle('a1');

  const token = await world.person('Hafsa Everything', [
    { role: 'treasurer', at: 'a1' },
    { role: 'finance_reviewer', at: 'a1' },
  ]);
  const site = `/sites/${IDS.a1}/money`;
  for (const [size, viewport] of Object.entries({ phone, desk })) {
    const staff = await colleague(world, browser, token, at, { viewport, deviceScaleFactor: 2 });
    await staff.goto('/');
    await staff.getByRole('link', { name: 'Sign in' }).click();
    await expect(staff.getByText('Hafsa Everything').first()).toBeVisible();
    for (const [name, path] of [
      ['overview', ''],
      ['giving', '/giving'],
      ['entries', '/entries'],
      ['bank', '/bank'],
      ['statement', `/bank/${statement}`],
      ['gift-aid', '/gift-aid'],
      ['book', '/book'],
    ] as const)
      await shoot(staff, `money-${name}-${size}`, `${site}${path}`);
    await staff.goto(`${site}/entries`);
    await staff.getByRole('button', { name: 'Prepare a payment out' }).click();
    await staff.getByRole('button', { name: 'Add another fund' }).click();
    await shoot(staff, `money-payment-${size}`);
    await staff.goto(`${site}/gift-aid`);
    await staff
      .getByRole('button', { name: /^Show the names/ })
      .first()
      .click();
    await expect(staff.getByRole('button', { name: 'Copy the rows' })).toBeVisible();
    await shoot(staff, `money-names-${size}`);
  }
});
