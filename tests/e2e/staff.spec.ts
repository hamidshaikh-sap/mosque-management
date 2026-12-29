import { FRIDAY, fridayInput, ordinaryInput } from '@mosque/domain/testing';
import type { Browser, Page } from '@playwright/test';
import {
  colleague,
  device,
  expect,
  IDS,
  pass,
  plain,
  sameClock,
  says,
  test,
  watch,
  type World,
} from './world.js';

const AT_TWO = `${FRIDAY}T13:00:00Z`; // 14:00 in the United Kingdom
const NORTH = `/sites/${IDS.a1}`;

/** Someone who signs in and lands on `path`. Any script error on their page fails the test. */
async function works(
  world: World,
  browser: Browser,
  name: string,
  grants: Parameters<World['person']>[1],
  path: string,
  options = {},
) {
  // The session starts on the test's own day, or it would have ended long ago.
  world.setNow(AT_TWO);
  const page = await colleague(world, browser, await world.person(name, grants), AT_TWO, options);
  faults.push(watch(page));
  await page.goto(path);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page;
}
let faults: string[][] = [];
test.beforeEach(() => {
  faults = [];
});
test.afterEach(() => expect(faults.flat()).toEqual([]));

const editor = [{ role: 'timetable_editor', at: 'a1' }] as const;
const approver = [{ role: 'timetable_approver', at: 'a1' }] as const;
const service = (page: Page, name: string) =>
  page.getByRole('group', { name: plain(name), exact: true });

test('two people correct a time, and phones and hall screens follow within a minute', async ({
  world,
  page: phone,
  browser,
}) => {
  await sameClock(world, phone, AT_TWO);
  await world.publish('a1', fridayInput('14:15', '14:30'));
  const hall = await device(world, browser, AT_TWO, { viewport: { width: 1920, height: 1080 } });
  await phone.goto('/m/example-north');
  await hall.goto('/m/example-north/display');
  for (const p of [phone, hall])
    await expect(p.getByText('14:30', { exact: true }).first()).toBeVisible();

  const edris = await works(world, browser, 'Edris Editor', [...editor], '/');
  // One mosque and nothing else to choose, so the work starts there.
  await expect(edris).toHaveURL(new RegExp(`${NORTH}$`));
  await edris.getByRole('link', { name: 'Timetable', exact: true }).click();
  await edris.getByRole('link', { name: /^Friday 9 July 2027, today, live/ }).click();
  await edris.getByRole('link', { name: 'Prepare a change' }).click();
  const second = service(edris, 'Jumu’ah, session 2');
  await expect(second.getByLabel('Khutbah')).toHaveValue('14:15');
  await second.getByLabel('Khutbah').fill('1430');
  await second.getByLabel('Iqamah').fill('14.45');
  await edris.getByLabel('Source', { exact: true }).fill('Printed notice, 9 July 2027');
  await edris.getByLabel('Note for your colleague').fill('The imam is delayed.');
  await edris.getByRole('button', { name: 'Send for approval' }).click();
  await expect(edris.getByText('You prepared this')).toBeVisible();
  await expect(edris.getByRole('button', { name: /^Approve/ })).toHaveCount(0);

  const rukhsana = await works(world, browser, 'Rukhsana Reviewer', [...approver], NORTH);
  await rukhsana.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(
    rukhsana.getByRole('heading', { name: '3 changes to the live times' }),
  ).toBeVisible();
  const row = rukhsana.getByRole('row', { name: plain('Jumu’ah, session 2') });
  await expect(row).toContainText('14:30was 14:15');
  await expect(row).toContainText('14:45was 14:30');
  await expect(rukhsana.getByText('The imam is delayed.')).toBeVisible();
  await expect(rukhsana.getByText('Printed notice, 9 July 2027')).toBeVisible();
  await expect(rukhsana.getByText('was Fictional timetable for testing')).toBeVisible();
  await rukhsana.getByRole('button', { name: 'Approve and make it live' }).click();
  await expect(rukhsana.getByText(/Revision 2\. Prepared by Edris Editor/)).toContainText(
    'approved by Rukhsana Reviewer',
  );

  await pass(world, [phone, hall], 60);
  for (const p of [phone, hall])
    await expect(p.getByText('14:45', { exact: true }).first()).toBeVisible();
  await expect(says(phone, 'Revision 2, approved')).toBeVisible();
});

test('a reviewer sends a day back and its author corrects it', async ({ world, browser }) => {
  world.setNow(AT_TWO);
  await world.publish('a1', ordinaryInput('2027-07-12'));
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/2027-07-12/edit`,
  );
  await service(edris, 'Asr').getByLabel('Iqamah').fill('18:45');
  await edris.getByLabel('Source', { exact: true }).fill('Phone call with the office');
  await edris.getByRole('button', { name: 'Send for approval' }).click();
  await expect(edris.getByText('You prepared this')).toBeVisible();

  const rukhsana = await works(world, browser, 'Rukhsana Reviewer', [...approver], NORTH);
  await rukhsana.getByRole('link', { name: 'Mon 12 Jul 2027' }).click();
  await rukhsana.getByRole('button', { name: 'Send it back' }).click();
  await expect(rukhsana.getByText('Say what needs correcting.')).toBeVisible();
  await rukhsana.getByLabel('What needs correcting').fill('The board says 18:40.');
  await rukhsana.getByRole('button', { name: 'Send it back' }).click();
  await expect(rukhsana.getByRole('heading', { name: 'Live now' })).toBeVisible();

  await edris.reload();
  await expect(edris.getByText('Sent back')).toBeVisible();
  await edris.getByRole('link', { name: 'Correct it and send again' }).click();
  await expect(edris.getByText('The board says 18:40.')).toBeVisible();
  // The form holds what the author wrote, not the live time.
  await expect(service(edris, 'Asr').getByLabel('Iqamah')).toHaveValue('18:45');
});

test('a draft that the live times have overtaken cannot be approved', async ({
  world,
  browser,
}) => {
  world.setNow(AT_TWO);
  await world.publish('a1', fridayInput('14:15', '14:30'));
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/${FRIDAY}/edit`,
  );
  await service(edris, 'Asr').getByLabel('Iqamah').fill('18:45');
  await edris.getByLabel('Source', { exact: true }).fill('Printed notice');
  await edris.getByRole('button', { name: 'Send for approval' }).click();
  await expect(edris.getByText('You prepared this')).toBeVisible();
  const rukhsana = await works(world, browser, 'Rukhsana Reviewer', [...approver], NORTH);
  await rukhsana.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(rukhsana.getByRole('button', { name: 'Approve and make it live' })).toBeEnabled();

  await world.publish('a1', fridayInput('14:30', '14:45'));
  await rukhsana.getByRole('button', { name: 'Approve and make it live' }).click();
  await rukhsana.getByRole('button', { name: 'Show the current times' }).click();
  await expect(rukhsana.getByText(/The live times changed after this draft/)).toBeVisible();
  await expect(rukhsana.getByRole('button', { name: 'Approve and make it live' })).toBeDisabled();
});

test('taking a day down needs a reason and a second person', async ({
  world,
  page: phone,
  browser,
}) => {
  await sameClock(world, phone, AT_TWO);
  await world.publish('a1', fridayInput());
  await phone.goto('/m/example-north');
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/${FRIDAY}`,
  );
  await edris.getByRole('button', { name: 'Ask to take it down' }).click();
  await expect(edris.getByText('Say why these times should come down.')).toBeVisible();
  await edris.getByLabel('Reason').fill('The wrong month was printed.');
  await edris.getByRole('button', { name: 'Ask to take it down' }).click();
  await expect(edris.getByRole('heading', { name: 'Take this day down' })).toBeVisible();

  const rukhsana = await works(world, browser, 'Rukhsana Reviewer', [...approver], NORTH);
  await rukhsana.getByRole('link', { name: 'Fri 9 Jul 2027' }).click();
  await expect(rukhsana.getByText('The wrong month was printed.')).toBeVisible();
  await rukhsana.getByRole('button', { name: 'Take this day down' }).click();
  await expect(rukhsana.getByRole('heading', { name: 'Withdrawn' })).toBeVisible();
  await pass(world, [phone], 60);
  await expect(phone.getByText('14:30', { exact: true })).toHaveCount(0);
});

test('the editor asks which 01:30 is meant and refuses one that does not exist', async ({
  world,
  browser,
}) => {
  const night = (page: Page) =>
    service(page, 'Isha').filter({ hasText: 'after midnight' }).getByLabel('Iqamah');
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/2027-10-31/edit`,
  );
  await edris
    .getByLabel('Add a service')
    .selectOption({ label: 'Last night’s Isha, after midnight' });
  await night(edris).fill('0130');
  await night(edris).blur();
  await expect(night(edris)).toHaveValue('01:30');
  await edris.getByLabel('Which 01:30?').selectOption({ label: 'First, summer time (+01:00)' });
  await expect(night(edris)).toHaveValue('01:30+01:00');

  await edris.goto(`${NORTH}/timetable/2028-03-26/edit`);
  await edris
    .getByLabel('Add a service')
    .selectOption({ label: 'Last night’s Isha, after midnight' });
  await night(edris).fill('0130');
  await night(edris).blur();
  await expect(edris.getByLabel('Which 01:30?')).toHaveCount(0);
  await expect(edris.getByText(/01:30 does not exist/).first()).toBeVisible();
});

test('nothing is lost when the connection drops during a send', async ({ world, browser }) => {
  world.setNow(AT_TWO);
  await world.publish('a1', fridayInput());
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/${FRIDAY}/edit`,
  );
  await service(edris, 'Asr').getByLabel('Iqamah').fill('18:45');
  await edris.getByLabel('Source', { exact: true }).fill('Printed notice');
  // The first answer is lost after the service has stored the draft.
  await edris.route(
    '**/drafts',
    async (route) => {
      // Only the browser knows that staff.localhost is this machine. Use the name, not a number:
      // localhost is 127.0.0.1 on some machines and ::1 on others.
      const url = new URL(route.request().url());
      const headers = { ...(await route.request().allHeaders()), host: url.host };
      url.hostname = 'localhost';
      expect((await route.fetch({ url: url.href, headers })).status()).toBe(201);
      await route.abort();
    },
    { times: 1 },
  );
  await edris.getByRole('button', { name: 'Send for approval' }).click();
  await expect(edris.getByText('No answer came back.')).toBeVisible();
  await edris.getByRole('button', { name: 'Send for approval' }).click();
  await expect(edris.getByText('You prepared this')).toBeVisible();
  await edris.getByRole('link', { name: 'Timetable', exact: true }).click();
  await expect(edris.getByText('By you')).toHaveCount(1);
});

test('a notice and its translation each need a second person', async ({
  world,
  page: phone,
  browser,
}) => {
  await sameClock(world, phone, AT_TWO);
  const writer = await works(
    world,
    browser,
    'Nadir Writer',
    [{ role: 'content_editor', at: 'a1' }],
    `${NORTH}/notices`,
  );
  await writer.getByRole('button', { name: 'Write a notice' }).click();
  await writer.getByRole('button', { name: 'Send for approval' }).click();
  await expect(writer.getByText('Fill this in.').first()).toBeVisible();
  await writer.getByLabel('Title').fill('Car park closed');
  await writer.getByLabel('Text').fill('Please use Mill Street.');
  await writer.getByLabel('Show until').fill('2027-07-10T18:00');
  await writer.getByRole('button', { name: 'Send for approval' }).click();
  await expect(writer.getByText('Sent for approval.')).toBeVisible();
  await writer.getByRole('button', { name: 'Add العربية' }).click();
  await writer.getByLabel('Title').fill('موقف السيارات مغلق');
  await writer.getByLabel('Text').fill('يرجى استخدام شارع الطاحونة.');
  await writer.getByRole('button', { name: 'Save for approval' }).click();
  await expect(writer.getByRole('button', { name: 'Edit العربية' })).toBeVisible();
  await expect(writer.getByRole('button', { name: /^Approve/ })).toHaveCount(0);

  await phone.goto('/m/example-north');
  await expect(phone.getByText('Car park closed')).toHaveCount(0);
  const reviewer = await works(
    world,
    browser,
    'Rania Reviewer',
    [{ role: 'content_approver', at: 'a1' }],
    `${NORTH}/notices`,
  );
  await reviewer.getByRole('button', { name: 'Approve English' }).click();
  await expect(reviewer.getByText('Showing now')).toBeVisible();
  await reviewer.getByRole('button', { name: 'Approve العربية' }).click();
  await expect(reviewer.getByRole('button', { name: /^Approve/ })).toHaveCount(0);
  await phone.reload();
  await expect(phone.getByText('Car park closed')).toBeVisible();
  await phone.goto('/m/example-north?lang=ar');
  await expect(phone.getByText('موقف السيارات مغلق')).toBeVisible();

  await reviewer.getByRole('button', { name: 'Take it down' }).click();
  await reviewer.getByRole('button', { name: 'Take it down now' }).click();
  await expect(reviewer.getByText('Taken down')).toBeVisible();
  await phone.reload();
  await expect(phone.getByText('موقف السيارات مغلق')).toHaveCount(0);
});

test('an invitation link is shown once and removing access works at once', async ({
  world,
  browser,
}) => {
  world.setNow(AT_TWO);
  await world.publish('a1', fridayInput());
  const edris = await works(world, browser, 'Edris Editor', [...editor], `${NORTH}/timetable`);
  const sara = await works(
    world,
    browser,
    'Sara Site',
    [{ role: 'site_admin', at: 'a1' }],
    `${NORTH}/people`,
  );
  await sara.getByLabel('Role').selectOption({ label: 'Timetable approver' });
  await sara.getByLabel('Their email address').fill('not an address');
  await sara.getByRole('button', { name: 'Create the invitation link' }).click();
  await expect(sara.getByText('Enter an email address such as name@example.org.')).toBeVisible();
  await sara.getByLabel('Their email address').fill('new.person@example.org');
  await sara.getByLabel('Why they need it').fill('Checks the monthly timetable');
  await sara.getByRole('button', { name: 'Create the invitation link' }).click();
  await expect(sara.getByText(/\/v1\/auth\/login\?invitation=/)).toBeVisible();
  await expect(
    sara.getByRole('listitem').filter({ hasText: 'new.person@example.org' }),
  ).toContainText('Timetable approver');
  await sara.reload();
  await expect(sara.getByText('Invited, not yet joined')).toBeVisible();
  await expect(sara.getByText(/\/v1\/auth\/login\?invitation=/)).toHaveCount(0);

  await sara.getByRole('button', { name: 'Remove Edris Editor' }).click();
  const box = sara.getByRole('alertdialog', { name: 'Remove Edris Editor?' });
  await expect(box.getByRole('button', { name: 'Go back' })).toBeFocused();
  await sara.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await expect(sara.getByRole('button', { name: 'Remove Edris Editor' })).toBeFocused();
  await sara.getByRole('button', { name: 'Remove Edris Editor' }).click();
  await box.getByRole('button', { name: 'Remove access' }).click();
  await expect(sara.getByText('Access that has ended (1)')).toBeVisible();
  await edris.reload();
  await expect(
    edris.getByText('You have no access yet').or(edris.getByText('You do not work at this mosque')),
  ).toBeVisible();
});

test('changing who has access needs a recent sign-in, and nothing typed is thrown away', async ({
  world,
  browser,
}) => {
  const sara = await works(
    world,
    browser,
    'Sara Site',
    [{ role: 'site_admin', at: 'a1' }],
    `${NORTH}/people`,
  );
  await sara.getByLabel('Their email address').fill('new.person@example.org');
  await sara.getByLabel('Why they need it').fill('Checks the monthly timetable');
  world.advance(11 * 60_000);
  await sara.getByRole('button', { name: 'Create the invitation link' }).click();
  await expect(sara.getByText(/Sign in again to continue/).first()).toBeVisible();
  await expect(sara.getByLabel('Their email address')).toHaveValue('new.person@example.org');
  await expect(sara.getByRole('link', { name: 'Sign in again' }).first()).toHaveAttribute(
    'href',
    /stepUp=1/,
  );
});

test('the network team checks an operator before its mosque becomes public', async ({
  world,
  page: phone,
  browser,
}) => {
  await sameClock(world, phone, AT_TWO);
  const nadia = await works(
    world,
    browser,
    'Nadia Network',
    [{ role: 'network_admin' }],
    '/network',
  );
  await nadia.getByRole('button', { name: 'Add an operator' }).click();
  await nadia.getByLabel('Name', { exact: true }).fill('Example Operator C');
  await nadia.getByLabel('Legal name').fill('Example Operator C Trust');
  await nadia.getByLabel('Email for privacy questions').fill('privacy@example.org');
  await nadia.getByRole('button', { name: 'Add the operator' }).click();
  await expect(nadia.getByRole('heading', { level: 1 })).toHaveText('Example Operator C');
  await nadia.getByRole('button', { name: 'Add a mosque' }).click();
  await nadia.getByLabel('Mosque name').fill('Example East Mosque');
  await nadia.getByLabel('Web address').fill('example-east');
  await nadia.getByLabel('Address', { exact: true }).fill('1 Sample Street');
  await nadia.getByLabel('Town').fill('Easttown');
  await nadia.getByLabel('First half of the postcode').fill('zz9');
  await nadia.getByLabel('Office phone').fill('01632 960000');
  await nadia.getByRole('button', { name: 'Add the mosque' }).click();
  await expect(nadia.getByText('Check the operator first.')).toBeVisible();
  await nadia.getByRole('button', { name: 'Record the checks' }).click();
  await nadia.getByLabel(/what was checked/).fill('Register entry and trustees checked.');
  await nadia.getByRole('button', { name: 'Record the checks' }).click();
  await nadia.getByRole('button', { name: 'Make Example East Mosque public' }).click();
  await nadia.getByLabel(/what was checked/).fill('Address and phone confirmed.');
  await nadia.getByRole('button', { name: 'Make Example East Mosque public' }).click();
  await expect(nadia.getByText('Public', { exact: true })).toBeVisible();
  await phone.goto('/?q=easttown');
  await expect(phone.getByRole('link', { name: 'Example East Mosque' })).toBeVisible();
});

test('an emptied address is refused, and a corrected one is public at once', async ({
  world,
  page: phone,
  browser,
}) => {
  await sameClock(world, phone, AT_TWO);
  const sara = await works(
    world,
    browser,
    'Sara Site',
    [{ role: 'site_admin', at: 'a1' }],
    `${NORTH}/details`,
  );
  await sara.getByLabel('Address').fill('');
  await sara.getByRole('button', { name: 'Save changes' }).click();
  await expect(sara.getByText('Fill this in.')).toBeVisible();
  await expect(sara.getByText('Saved.')).toHaveCount(0);
  await sara.getByLabel('Address').fill('22 Changed Lane');
  await sara.getByRole('group', { name: 'Step-free access' }).getByLabel('Not confirmed').check();
  await sara.getByRole('button', { name: 'Save changes' }).click();
  await expect(sara.getByText('Saved.')).toBeVisible();
  await phone.goto('/m/example-north/contact');
  await expect(phone.getByText('22 Changed Lane').first()).toBeVisible();
});

test('a timetable file is checked, then sent for approval in one step', async ({
  world,
  browser,
}) => {
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/import`,
  );
  const lines = (asr: string) =>
    `date,sunrise,fajr_iqamah,dhuhr_iqamah,asr_iqamah,maghrib_iqamah,isha_iqamah\n2027-07-12,04:53,04:00,13:30,${asr},21:35,23:00\n2027-07-13,04:54,04:00,13:30,18:30,21:35,23:00`;
  await edris.getByLabel('Choose a CSV file').setInputFiles({
    name: 'july.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(lines('25:00')),
  });
  await expect(edris.getByLabel('Or paste its lines')).toHaveValue(/25:00/);
  await edris.getByLabel('Source', { exact: true }).fill('Printed timetable, July 2027');
  await edris.getByRole('button', { name: 'Check the file' }).click();
  await expect(edris.getByText('This file needs correcting')).toBeVisible();
  await edris.getByLabel('Or paste its lines').fill(lines('18:30'));
  await expect(edris.getByText('This file needs correcting')).toHaveCount(0);
  await edris.getByRole('button', { name: 'Check the file' }).click();
  await edris.getByRole('button', { name: 'Send 2 days for approval' }).click();
  await expect(edris.getByText('2 days are waiting for a second person.')).toBeVisible();
  await edris.getByRole('link', { name: 'See the timetable' }).click();
  await expect(edris.getByRole('link', { name: 'Mon 12 Jul 2027' })).toBeVisible();
});

test('a session that ends asks for a sign-in and returns to the same page', async ({
  world,
  browser,
}) => {
  world.setNow(AT_TWO);
  await world.publish('a1', fridayInput());
  const edris = await works(
    world,
    browser,
    'Edris Editor',
    [...editor],
    `${NORTH}/timetable/${FRIDAY}`,
  );
  await expect(edris.getByRole('heading', { name: 'Live now' })).toBeVisible();
  await edris.context().clearCookies();
  await edris.getByRole('link', { name: 'Day after' }).click();
  await edris.getByRole('link', { name: 'Sign in' }).click();
  await expect(edris).toHaveURL(new RegExp('timetable/2027-07-10$'));
  await expect(edris.getByRole('heading', { name: 'Saturday 10 July 2027' })).toBeVisible();
});
