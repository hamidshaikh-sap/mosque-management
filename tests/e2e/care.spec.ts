import AxeBuilder from '@axe-core/playwright';
import type { Browser, Locator, Page } from '@playwright/test';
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

/** Monday, 10:30 in the UK. */
const NOW = '2027-07-05T09:30:00Z';
const STAFF = `/sites/${IDS.a1}`;
const HELP = '/m/example-north/help';

let faults: string[][] = [];
test.beforeEach(() => {
  faults = [];
});
test.afterEach(() => expect(faults.flat()).toEqual([]));

type Role = Parameters<World['person']>[1][number]['role'];
async function staff(world: World, browser: Browser, name: string, role: Role, at = NOW) {
  return signIn(world, browser, name, await world.person(name, [{ role, at: 'a1' }]), at);
}
async function signIn(world: World, browser: Browser, name: string, token: string, at: string) {
  const page = await colleague(world, browser, token, at);
  faults.push(watch(page));
  await page.goto(STAFF);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page;
}
const button = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole('button', { name, exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const yes = (page: Page, name: string) =>
  page.getByRole('alertdialog').getByRole('button', { name }).click();
const panel = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });

/** The states that the lists of pages do not reach. */
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
}

/** The lead writes down when somebody answers the telephone, and opens the form. */
async function openForm(lead: Page, open = true) {
  await link(lead, 'Private help').click();
  await button(lead, 'Write down the hours').click();
  await lead.getByLabel('Number to call').fill('020 7946 0000');
  for (const day of ['Monday', 'Tuesday', 'Wednesday']) await lead.getByLabel(day).check();
  await lead.getByLabel('From (UK time)').fill('1000');
  await lead.getByLabel('Until (UK time)').fill('1600');
  if (open) await lead.getByLabel('The form is open').check();
  await button(lead, 'Save the hours').click();
}

test('from a private request to a volunteer, an answer and a second look', async ({
  world,
  browser,
  page: phone,
}) => {
  test.setTimeout(90_000);
  await sameClock(world, phone, NOW);
  await phone.goto('/m/example-north/contact');
  await expect(link(phone, 'Ask for a private call')).toHaveCount(0);
  expect((await phone.goto(HELP))?.status()).toBe(404);
  await world.care('a1');
  const lead = await staff(world, browser, 'Layla Lead', 'care_lead');
  const volunteer = await staff(world, browser, 'Vera Volunteer', 'caseworker');

  // Without a second person to review, the form cannot open.
  await openForm(lead);
  await expect(
    says(lead, 'It needs a care lead, a volunteer who is somebody else, and a reviewer'),
  ).toBeVisible();
  await phone.goto('/m/example-north/contact');
  await link(phone, 'Ask for a private call').click();
  await expect(says(phone, 'The form is closed at the moment.')).toBeVisible();
  const reviewer = await staff(world, browser, 'Rana Reviewer', 'care_reviewer');
  await lead.reload();
  await expect(says(lead, 'The form is open to everybody.')).toBeVisible();

  // The person who asks says who they are and when it is safe, and nothing else.
  await phone.reload();
  await expect(says(phone, 'In danger now? Call')).toBeVisible();
  await expect(phone.getByRole('link', { name: plain('999') })).toHaveAttribute('href', 'tel:999');
  await expect(phone.locator('main textarea')).toHaveCount(0);
  await button(phone, 'Ask for a call').click();
  await phone.getByLabel('What should we call you?').fill('Example Caller');
  await phone.getByLabel('Your phone number').fill('07700 900123');
  await button(phone, 'Ask for a call').click();
  await expect(says(phone, 'Choose at least one day.')).toBeVisible();
  await accessible(phone);
  await phone.getByLabel('Monday').check();
  await phone.getByLabel('Tuesday').check();
  await phone.getByLabel('Until', { exact: true }).selectOption('12:00');
  await phone.getByLabel('A woman').check();
  await phone.getByLabel('Language for the call').selectOption('ur');
  await button(phone, 'Ask for a call').click();
  await expect(phone.getByRole('heading', { name: 'We have your request.' })).toBeFocused();
  await expect(says(phone, 'We aim to call you by 12:00 on Tuesday 6 July 2027.')).toBeVisible();
  const reference = await phone.locator('p.clock').innerText();
  expect(reference).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await expect(says(phone, 'We will call 07700 900123.')).toBeVisible();
  await accessible(phone);
  await button(phone, 'I have written it down').click();
  await expect(phone.getByRole('heading', { name: 'We have your request.' })).toBeFocused();
  expect(await phone.locator('main').innerText()).not.toMatch(/900123|[0-9A-Z]{4}-[0-9A-Z]{4}-/);

  // The lead sees a name and the times. The number is not on the page.
  await lead.reload();
  const waiting = panel(lead, 'Open requests');
  await expect(says(waiting, 'Nobody has it yet.')).toBeVisible();
  await expect(
    says(waiting, 'Mon and Tue, 10:00 to 12:00. Language: اردو. Wants a woman to call.'),
  ).toBeVisible();
  expect(await lead.content()).not.toContain('900123');
  await button(lead, 'Give it to a volunteer : Example Caller').click();
  await lead.getByLabel('Volunteer for Example Caller').selectOption({ index: 1 });
  await button(lead, 'Give it now').click();
  await expect(says(waiting, 'Vera Volunteer has it.')).toBeVisible();

  await link(volunteer, 'Your cases').click();
  await expect(says(volunteer, 'Safe to call now')).toBeVisible();
  await link(volunteer, 'Example Caller').click();
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
  await expect(volunteer.getByRole('link', { name: plain('07700 900123') })).toHaveAttribute(
    'href',
    'tel:07700900123',
  );
  await button(volunteer, 'Finish this case').click();
  await volunteer.getByLabel('We could not help').check();
  await volunteer.getByLabel('Why').fill('Secret reason of the volunteer');
  await button(volunteer, 'Finish it now').click();
  await expect(says(volunteer, 'Speak to the person first')).toBeVisible();
  await button(volunteer, 'Write down a call or a note').click();
  await volunteer.getByLabel('Spoke to them').check();
  await volunteer.getByLabel('In a few words').fill('Secret words of the call');
  await button(volunteer, 'Save it').click();
  await expect(says(volunteer, 'Secret words of the call')).toBeVisible();
  await expect(says(volunteer, 'You have spoken to them.')).toBeVisible();
  await volunteer.getByLabel('I told them the answer').check();
  await button(volunteer, 'Finish it now').click();
  await expect(says(volunteer, 'You have no case now.')).toBeVisible();
  await volunteer.goBack();
  await expect(volunteer.getByRole('heading', { name: 'Example Caller' })).toHaveCount(0);
  expect(await volunteer.content()).not.toMatch(/Secret|900123/);

  // Only the reference finds the request, on any device, and it says nothing of the answer.
  const other = await device(world, browser, NOW, { viewport: { width: 390, height: 844 } });
  faults.push(watch(other));
  await other.goto(HELP);
  await other.getByLabel('Your reference').fill('AAAA-AAAA-AAAA');
  await button(other, 'See how far it is').click();
  await expect(says(other, 'We did not find this reference.')).toBeVisible();
  await other.getByLabel('Your reference').fill(reference.toLowerCase().replaceAll('-', ' '));
  await button(other, 'See how far it is').click();
  await expect(says(other, 'The mosque has finished with your request.')).toBeVisible();
  expect(await other.content()).not.toMatch(/Secret|Vera|Caller|900123/);
  await expect(says(other, 'until Monday 2 August 2027')).toBeVisible();
  await accessible(other);
  await button(other, 'Ask for a review').click();
  await expect(says(other, 'Somebody who did not deal with your request')).toBeVisible();

  // Nobody sees whose review it is before they take it.
  await link(reviewer, 'Case reviews').click();
  await expect(says(reviewer, 'Nobody has it yet.')).toBeVisible();
  expect(await reviewer.content()).not.toContain('Example Caller');
  await reviewer.getByRole('button', { name: /^Take it : asked/ }).click();
  await expect(reviewer.getByRole('heading', { name: 'Review: Example Caller' })).toBeVisible();
  await expect(says(reviewer, 'Secret reason of the volunteer')).toBeVisible();
  await expect(says(reviewer, 'Secret words of the call')).toBeVisible();
  await button(reviewer, 'Finish this review').click();
  await accessible(reviewer);
  await reviewer.getByLabel('Somebody should look at it afresh').check();
  await reviewer.getByLabel('Why').fill('Secret reason of the reviewer');
  await button(reviewer, 'Finish it now').click();
  await expect(says(reviewer, 'No review is waiting.')).toBeVisible();

  // It is with the lead again, who still reads neither reason.
  await lead.reload();
  await expect(says(waiting, 'Nobody has it yet.')).toBeVisible();
  expect(await lead.content()).not.toContain('Secret reason');
  await button(lead, 'They need no call : Example Caller').click();
  await yes(lead, 'Take it back now');
  await expect(says(waiting, 'Nobody is waiting.')).toBeVisible();
  await expect(says(panel(lead, 'Finished'), 'the name is erased')).toBeVisible();
  await panel(lead, 'Finished').getByText('They want it erased').click();
  await expect(says(panel(lead, 'Finished'), 'give this number, and not the name')).toBeVisible();
  await button(other, 'Hide this').click();
  await other.getByLabel('Your reference').fill(reference);
  await button(other, 'See how far it is').click();
  await expect(says(other, 'The name and number are erased.')).toBeVisible();
});

test('the person who asks leaves no trace on the device, and a way out is always there', async ({
  world,
  browser,
  page,
}) => {
  await sameClock(world, page, NOW);
  await world.care('a1');
  await world.helpers('a1');
  await world.cases('a1', 'Fixture Approver');
  await world.member(page.context(), 'Maryam Member');
  // The hardest case: somebody is signed in and this mosque is saved on the device, so its pages open without a connection.
  await page.goto('/m/example-north');
  await button(page, 'Save on this device').click();
  await expect(says(page, 'Saved. It opens without a connection.')).toBeVisible();
  // Whoever asks for it, the offline copy leaves this page out.
  const done = await page.evaluate(async (help) => {
    const { active } = await navigator.serviceWorker.ready;
    return new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (e) => resolve(e.data);
      active?.postMessage({ type: 'save', urls: [help, '/m/example-north/visit'] }, [port2]);
    });
  }, HELP);
  expect(done).toBe(true);
  const before = await page.evaluate(() => Object.keys(localStorage));

  const answer = await page.goto(HELP);
  expect(answer?.headers()['cache-control']).toBe('no-store');
  expect(answer?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(page).toHaveTitle('Ask for a call, Example North Mosque · UK Mosque Network');
  const out = link(page, 'Leave this page');
  await expect(out).toBeInViewport();
  await page.getByLabel('What should we call you?').fill('Example Caller');
  await page.getByLabel('Your phone number').fill('07700 900123');
  await page.getByLabel('Monday').check();
  // The cookie of the account stays behind, so nothing links the request to it.
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/help'));
  await button(page, 'Ask for a call').click();
  expect((await (await sent).allHeaders()).cookie).toBeUndefined();
  await expect(says(page, 'We have your request.')).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(out).toBeInViewport({ ratio: 1 });

  const kept = await page.evaluate(async () => {
    const names = await caches.keys();
    const all = await Promise.all(names.map(async (n) => (await caches.open(n)).keys()));
    return {
      urls: all.flat().map((r) => new URL(r.url).pathname),
      stored: Object.keys(localStorage),
      session: Object.values(sessionStorage).join(' '),
      cookies: document.cookie,
    };
  });
  expect(kept.urls).toContain('/m/example-north/visit');
  expect(kept.urls.filter((u) => u.includes('help'))).toEqual([]);
  expect(kept.stored).toEqual(before);
  expect(kept.session).not.toMatch(/Caller|900123/);
  expect(kept.cookies).not.toMatch(/Caller|900123|help/);

  // The way out replaces this page, so going back does not return to it.
  await page.route('https://www.bbc.co.uk/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Weather</title>' }),
  );
  await out.click();
  await expect(page).toHaveTitle('Weather');
  await page.goBack();
  await expect(page).toHaveURL('/m/example-north');
  // Without a connection the page is simply not there, although the mosque is.
  await page.context().setOffline(true);
  await page.goto(HELP);
  await expect(page.getByRole('heading', { level: 1 })).not.toContainText('Private help');
  await expect(page.getByLabel('What should we call you?')).toHaveCount(0);

  // A volunteer who opens the page of somebody else, and a site administrator, find nothing.
  const admin = await staff(world, browser, 'Sara Site', 'site_admin');
  for (const name of ['Private help', 'Your cases', 'Case reviews'])
    await expect(link(admin, name)).toHaveCount(0);
  for (const path of ['help', 'cases', 'reviews']) {
    await admin.goto(`${STAFF}/${path}`);
    await expect(admin.locator('main')).not.toContainText('Example Caller');
  }
});

test('outside the safe time the number waits behind a question', async ({ world, browser }) => {
  // Fourteen minutes before noon, when the safe time of the example ends.
  const at = '2027-07-05T10:46:00Z';
  world.setNow(at);
  await world.care('a1');
  const volunteer = await staff(world, browser, 'Vera Volunteer', 'caseworker', at);
  const { open } = await world.cases('a1', 'Vera Volunteer');
  await volunteer.goto(`${STAFF}/cases/${open}`);
  const number = volunteer.getByRole('link', { name: plain('020 7946 0999') });
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
  await expect(number).toBeVisible();
  // The page stays open while the time runs out. Somebody still looks at it.
  await pass(world, [volunteer], 8 * 60);
  await volunteer.mouse.move(200, 200);
  await pass(world, [volunteer], 7 * 60);
  await expect(says(volunteer, 'Do not call now')).toBeVisible();
  await expect(number).toBeHidden();
  await expect(says(volunteer, 'Next safe time: Tue 6 Jul 2027, 10:00 to 12:00.')).toBeVisible();
  await volunteer.getByText('They asked me to call at another time').click();
  await expect(number).toBeVisible();

  // Somebody who knows the family gives the case back, and cannot open it again.
  await button(volunteer, 'Give it back').click();
  await yes(volunteer, 'Give it back now');
  await expect(says(volunteer, 'You have no case now.')).toBeVisible();
  await volunteer.goto(`${STAFF}/cases/${open}`);
  await expect(volunteer.locator('main')).not.toContainText('Example Caller');
  await expect(number).toHaveCount(0);
});

test('the lead writes down a request for somebody who called', async ({ world, browser }) => {
  world.setNow(NOW);
  await world.care('a1');
  const lead = await staff(world, browser, 'Layla Lead', 'care_lead');
  await openForm(lead, false);
  await button(lead, 'Write down a request').click();
  await lead.getByLabel('What should we call them?').fill('07700 900123');
  await lead.getByLabel('Their phone number').fill('07700 900123');
  await lead.getByLabel('Monday').check();
  await expect(lead.getByLabel('Friday')).toHaveCount(0);
  await button(lead, 'Save the request').click();
  await expect(says(lead, 'Use up to 40 letters.')).toBeVisible();
  await lead.getByLabel('What should we call them?').fill('Example Caller');
  await button(lead, 'Save the request').click();
  await expect(lead.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/)).toBeVisible();
  await expect(says(lead, 'We aim to call them by 16:00, Mon 12 Jul 2027.')).toBeVisible();
  await expect(says(lead, '07700 900123')).toBeVisible();
  await button(lead, 'They have written it down').click();
  await expect(lead.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/)).toHaveCount(0);
  await expect(says(panel(lead, 'Open requests'), 'Example Caller')).toBeVisible();
});

/** A volunteer with the page of an open case, at a safe time. */
async function openCase(world: World, browser: Browser) {
  world.setNow(NOW);
  await world.care('a1');
  const volunteer = await staff(world, browser, 'Vera Volunteer', 'caseworker');
  const { open } = await world.cases('a1', 'Vera Volunteer');
  await volunteer.goto(`${STAFF}/cases/${open}`);
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
  await expect(says(volunteer, 'Secret case words')).toBeVisible();
  return { volunteer, open };
}
const main = (page: Page) => page.locator('main').innerText();

test('an open page closes when the case goes to somebody else', async ({ world, browser }) => {
  const { volunteer } = await openCase(world, browser);
  // The history of the browser keeps the title, so it never holds the name.
  await expect(volunteer).toHaveTitle('Your case · Staff workspace');
  await world.person('Nadia Newcomer', [{ role: 'caseworker', at: 'a1' }]);
  const lead = await staff(world, browser, 'Layla Lead', 'care_lead');
  await link(lead, 'Private help').click();
  await lead.getByRole('button', { name: /^Give it to somebody else/ }).click();
  const choice = lead.getByLabel(/^Volunteer for/);
  const option = choice.locator('option', { hasText: 'Nadia Newcomer' });
  await choice.selectOption((await option.getAttribute('value')) ?? '');
  // No reviewer is here at all, so the lead hears it before it is too late.
  await expect(says(lead, 'nobody could review the answer')).toBeVisible();
  await button(lead, 'Give it now').click();
  await expect(says(lead, 'Nadia Newcomer has it.')).toBeVisible();
  await expect(says(lead, 'Nobody can take this review')).toBeVisible();
  await pass(world, [volunteer], 70);
  await expect(volunteer.getByRole('heading', { name: 'Your case' })).toBeVisible();
  expect(await main(volunteer)).not.toMatch(/Example Caller|7946 0999|Secret|safe to call/i);
});

test('without a connection the page does not say that a call is safe', async ({
  world,
  browser,
}) => {
  const { volunteer } = await openCase(world, browser);
  const number = volunteer.getByRole('link', { name: plain('020 7946 0999') });
  await volunteer.context().setOffline(true);
  await pass(world, [volunteer], 2 * 60);
  await expect(number).toBeVisible();
  await pass(world, [volunteer], 2 * 60);
  await expect(says(volunteer, 'Do not call now')).toBeVisible();
  await expect(number).toHaveCount(0);
  await accessible(volunteer);
  await volunteer.context().setOffline(false);
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
  await expect(number).toBeVisible();

  // The same when only the service is away. Then somebody can ask again by hand.
  const cases = /\/cases\/[^/]+$/;
  await volunteer.route(cases, (route) => route.abort());
  await pass(world, [volunteer], 4 * 60);
  await expect(says(volunteer, 'Do not call now')).toBeVisible();
  await expect(number).toHaveCount(0);
  await volunteer.unroute(cases);
  await button(volunteer, 'Check again').click();
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
});

test('a page that nobody uses hides itself, and lets the sign-in end', async ({
  world,
  browser,
}) => {
  const { volunteer } = await openCase(world, browser);
  await button(volunteer, 'Write down a call or a note').click();
  await volunteer.getByLabel('In a few words').fill('Half a sentence');
  await pass(world, [volunteer], 9 * 60);
  await expect(says(volunteer, 'Secret case words')).toBeVisible();
  await pass(world, [volunteer], 70);
  await expect(says(volunteer, 'nobody used this page for ten minutes')).toBeVisible();
  expect(await main(volunteer)).not.toMatch(/Example Caller|7946 0999|Secret/);
  await accessible(volunteer);
  const asked: string[] = [];
  volunteer.on('request', (r) => asked.push(r.url()));
  await pass(world, [volunteer], 5 * 60);
  expect(asked).toEqual([]);
  await button(volunteer, 'Show it again').click();
  await expect(says(volunteer, 'It is safe to call now')).toBeVisible();
  await expect(volunteer.getByLabel('In a few words')).toHaveValue('Half a sentence');
  expect(asked.length).toBeGreaterThan(0);
});

test('the way out also works after another language or a jump within the page', async ({
  world,
  page,
}) => {
  await sameClock(world, page, NOW);
  await world.care('a1');
  await world.helpers('a1');
  await world.cases('a1', 'Fixture Approver');
  await page.route('https://www.bbc.co.uk/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Weather</title>' }),
  );
  await page.goto('/m/example-north');
  await page.goto(HELP);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.locator('#main')).toBeFocused();
  await page.locator('a[href*="lang=ur"]').filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/help\?lang=ur/);
  await page.locator('.leave-bar a').click();
  await expect(page).toHaveTitle('Weather');
  await page.goBack();
  await expect(page).toHaveURL('/m/example-north');
});

test('an answer that nobody has told is not hidden', async ({ world, browser, page: phone }) => {
  await sameClock(world, phone, NOW);
  await world.care('a1');
  await world.helpers('a1');
  const lead = await staff(world, browser, 'Layla Lead', 'care_lead');
  await openForm(lead);
  await expect(says(lead, 'The form is open to everybody.')).toBeVisible();
  await world.person('Vera Volunteer', [{ role: 'caseworker', at: 'a1' }]);
  await button(lead, 'Write down a request').click();
  await lead.getByLabel('What should we call them?').fill('Example Caller');
  await lead.getByLabel('Their phone number').fill('07700 900123');
  for (const day of ['Monday', 'Tuesday', 'Wednesday']) await lead.getByLabel(day).check();
  await button(lead, 'Save the request').click();
  const reference = await lead.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/).innerText();
  await button(lead, 'They have written it down').click();
  await button(lead, 'Give it to a volunteer : Example Caller').click();
  const choice = lead.getByLabel('Volunteer for Example Caller');
  const vera = choice.locator('option', { hasText: 'Vera Volunteer' });
  await choice.selectOption((await vera.getAttribute('value')) ?? '');
  await button(lead, 'Give it now').click();
  await expect(says(lead, 'Vera Volunteer has it.')).toBeVisible();

  // One call each on three safe days. After each the page says when to try again.
  const days = ['2027-07-05T10:00:00Z', '2027-07-06T10:00:00Z', '2027-07-07T10:00:00Z'];
  for (const [i, at] of days.entries()) {
    world.setNow(at);
    const token = await world.again('Vera Volunteer');
    const volunteer = await signIn(world, browser, 'Vera Volunteer', token, at);
    await link(volunteer, 'Your cases').click();
    await link(volunteer, 'Example Caller').click();
    await button(volunteer, 'Write down a call or a note').click();
    await volunteer.getByLabel('Called, no answer').check();
    await button(volunteer, 'Save it').click();
    await expect(says(volunteer, `Days on which nobody answered: ${String(i + 1)}.`)).toBeVisible();
    if (i === 0) await expect(says(volunteer, 'Call again by 16:00, Tue 6 Jul 2027')).toBeVisible();
    if (i < 2) continue;
    await button(volunteer, 'Finish this case').click();
    await volunteer.getByLabel('Nobody could be reached').check();
    await expect(volunteer.getByLabel('I told them the answer')).toHaveCount(0);
    await volunteer.getByLabel('Why').fill('Example reason');
    await button(volunteer, 'Finish it now').click();
    await expect(says(volunteer, 'You have no case now.')).toBeVisible();
  }
  const now = '2027-07-07T10:30:00Z';
  world.setNow(now);
  const leadLater = await signIn(
    world,
    browser,
    'Layla Lead',
    await world.again('Layla Lead'),
    now,
  );
  await link(leadLater, 'Private help').click();
  await expect(
    says(panel(leadLater, 'Finished'), 'They have not been told the answer.'),
  ).toBeVisible();
  const other = await device(world, browser, now);
  faults.push(watch(other));
  await other.goto(HELP);
  await other.getByLabel('Your reference').fill(reference);
  await button(other, 'See how far it is').click();
  await expect(
    says(other, 'We have not been able to tell you the answer yet. Please call us.'),
  ).toBeVisible();
  await accessible(other);
});

test('a flood of invented requests is taken back together', async ({
  world,
  browser,
  page: phone,
}) => {
  await sameClock(world, phone, NOW);
  await world.care('a1');
  await world.helpers('a1');
  const lead = await staff(world, browser, 'Layla Lead', 'care_lead');
  await openForm(lead);
  await expect(says(lead, 'The form is open to everybody.')).toBeVisible();
  await phone.goto(HELP);
  const fill = async (name: string) => {
    await phone.getByLabel('What should we call you?').fill(name);
    await phone.getByLabel('Your phone number').fill('07700 900123');
    await phone.getByLabel('Monday').check();
    await button(phone, 'Ask for a call').click();
  };
  for (const name of ['Invented one', 'Invented two', 'Real caller']) {
    await fill(name);
    await expect(says(phone, 'We have your request.')).toBeVisible();
    await phone.reload();
  }
  // One connection may send only a few in an hour. The number of the mosque takes over.
  await phone.route('**/v1/public/mosques/*/help', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({
          status: 429,
          contentType: 'application/problem+json',
          body: JSON.stringify({ code: 'rate_limited', detail: '', status: 429 }),
        })
      : route.fallback(),
  );
  await fill('Too many');
  await expect(says(phone, 'only a few new requests in one hour')).toBeVisible();

  await lead.reload();
  const open = panel(lead, 'Open requests');
  await button(lead, 'Take several back').click();
  await lead.getByLabel(/^Take back: Invented one/).check();
  await lead.getByLabel(/^Take back: Invented two/).check();
  await accessible(lead);
  await button(lead, 'Take back what is ticked: 2').click();
  await yes(lead, 'Take them back now');
  await expect(says(open, 'Invented')).toHaveCount(0);
  await expect(says(open, 'Real caller')).toBeVisible();

  // Switching the service off names who still waits, and needs a second yes.
  const admin = await staff(world, browser, 'Sara Site', 'site_admin');
  await link(admin, 'Services').click();
  await button(admin, 'Switch Private help off').click();
  await yes(admin, 'Switch it off');
  await expect(says(admin, 'Requests that are still open: 1.')).toBeVisible();
  await yes(admin, 'Switch it off although people wait');
  await expect(button(admin, 'Record an approval for Private help')).toBeVisible();
  expect((await phone.goto(HELP))?.status()).toBe(404);
});
