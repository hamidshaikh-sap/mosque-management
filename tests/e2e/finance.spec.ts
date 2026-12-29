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
const GIVE = '/m/example-north/give';
const ACCOUNT = 'acct_Examplea1';

let faults: string[][] = [];
test.beforeEach(() => {
  faults = [];
});
test.afterEach(() => expect(faults.flat()).toEqual([]));

async function staff(
  world: World,
  browser: Browser,
  name: string,
  role: Role,
  at = NOW,
  site: 'a1' | 'a2' = 'a1',
) {
  const token = await world.person(name, [{ role, at: site }]);
  const page = await colleague(world, browser, token, at);
  faults.push(watch(page));
  await page.goto(`/sites/${IDS[site]}`);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page.getByText(name).first()).toBeVisible();
  return page;
}
type Role = Parameters<World['person']>[1][number]['role'];
/** "Approve: Roof repair" is a word on the button and a name that only screen readers get. */
const button = (at: Page | Locator, name: string | RegExp) =>
  at.getByRole('button', {
    exact: true,
    name:
      typeof name === 'string' && name.includes(': ')
        ? new RegExp(`^${plain(name).source.replace(': ', '\\s?: ')}$`)
        : name,
  });
const link = (at: Page | Locator, name: string) => at.getByRole('link', { name, exact: true });
const field = (at: Page | Locator, name: string | RegExp) => at.getByLabel(name, { exact: true });
const yes = (page: Page, name: string) =>
  page.getByRole('alertdialog').getByRole('button', { name }).click();
const panel = (page: Page, title: string) =>
  page.locator('section', { has: page.getByRole('heading', { name: title, exact: true }) });
const open = async (page: Page, part: string) => {
  await page.goto(`${STAFF}/money${part && `/${part}`}`);
  await expect(page.getByText('Loading…')).toHaveCount(0);
};
const send = (page: Page) => button(page, 'Send it to the reviewer').click();

/** The reviewer looks at one part, agrees to one record, and sees that it counts. */
async function approve(page: Page, part: string, name: string, gain?: 'payment' | 'correction') {
  await open(page, part);
  await button(page, `Approve: ${name}`).click();
  if (gain) {
    await button(page, 'Approve it').click();
    await expect(page.getByText(`Tick this to approve the ${gain}.`)).toBeVisible();
    await page.getByLabel(`My family and I gain nothing from this ${gain}`).check();
  }
  // The button goes at once, and what follows needs the answer.
  const answer = page.waitForResponse((r) => r.request().method() === 'POST');
  await button(page, 'Approve it').click();
  expect((await answer).ok()).toBe(true);
  await expect(button(page, `Approve: ${name}`)).toHaveCount(0);
  await expect(button(page, 'Approve it')).toHaveCount(0);
}

/** The states that the lists of pages do not reach. */
async function accessible(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
}

/** From the giving page to the payment company, with an amount and nothing else. */
async function give(page: Page, amount: string) {
  await page.goto(GIVE);
  await page.getByLabel('Amount in pounds').fill(amount);
  await button(page, 'Continue').click();
  const reference = page.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  await expect(reference).toBeVisible();
  return (await reference.textContent()) ?? '';
}
const paid = async (page: Page) => {
  await link(page, 'Go to the payment page').click();
  await expect(page.getByRole('heading', { name: 'Stand-in payment page' })).toBeVisible();
  await button(page, 'Pay').click();
  await expect(page).toHaveURL(/\/give\/thanks$/);
};

test('a gift from the first look to the receipt', async ({ world, page: phone }) => {
  await sameClock(world, phone, NOW);
  await phone.goto('/m/example-north/contact');
  await expect(link(phone, 'Give to this mosque')).toHaveCount(0);
  expect((await phone.goto(GIVE))?.status()).toBe(404);
  await world.finance('a1');
  await phone.goto('/m/example-north/contact');
  await link(phone, 'Give to this mosque').click();

  // Who receives it, for what, who decided that, and who pays the fee: all before the amount.
  await expect(says(phone, 'This is a test. No money moves')).toBeVisible();
  await expect(says(phone, 'Example Trust (fictional)')).toBeVisible();
  await expect(says(phone, 'Registered charity in England and Wales')).toBeVisible();
  await expect(says(phone, 'Paid out as the named person decided')).toBeVisible();
  await expect(says(phone, 'Example Scholar (fictional)')).toBeVisible();
  await expect(says(phone, 'paid by another fund (General fund)')).toBeVisible();

  await button(phone, 'Continue').click();
  await expect(says(phone, 'Enter an amount within the limits')).toBeVisible();
  await phone.getByLabel('Amount in pounds').fill('0.99');
  await expect(says(phone, 'Enter an amount within the limits')).toBeVisible();
  await phone.getByLabel('Amount in pounds').fill('25');
  await expect(says(phone, 'You give £25 for: Zakat at Example Mosque')).toBeVisible();

  await phone.getByLabel('Add Gift Aid to this gift').check();
  await button(phone, 'Continue').click();
  await expect(phone.getByText('Fill this in with letters or numbers.')).toHaveCount(3);
  await accessible(phone);
  await phone.getByLabel('First name').fill('Sentinelfirst');
  await phone.getByLabel('Last name').fill('Sentinellast');
  await phone.getByLabel('House name or number').fill('17');
  await phone.getByLabel('Postcode').fill('not one');
  // The amount in the words that somebody agrees to is always the amount of the gift.
  await expect(phone.getByText(/I want to Gift Aid my donation of £25\b/)).toBeVisible();
  await button(phone, 'Continue').click();
  await expect(says(phone, 'Enter a full UK postcode')).toBeVisible();
  await phone.getByLabel('Postcode').fill('zz1 1zz');
  await button(phone, 'Continue').click();
  await expect(says(phone, 'Write down your reference')).toBeVisible();
  await accessible(phone);
  const reference =
    (await phone.getByText(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/).textContent()) ?? '';

  // The payment company learns the amount and the purpose, and nothing about the declaration.
  const asked = JSON.stringify(world.company.calls);
  expect(asked).toContain('2500');
  for (const word of ['Sentinel', 'zz1', 'ZZ1', reference, 'Gift Aid'])
    expect(asked).not.toContain(word);

  await paid(phone);
  expect(phone.url()).not.toContain(reference);
  await expect(says(phone, 'We are waiting for the payment company')).toBeVisible();
  await world.settle('a1');
  await pass(world, [phone], 10);
  await expect(says(phone, 'Thank you. Your gift has arrived.')).toBeVisible();
  await expect(says(phone, '£25')).toBeVisible();
  await expect(says(phone, 'Zakat at Example Mosque')).toBeVisible();
  await expect(phone.getByText(/I want to Gift Aid my donation of £25\b/)).toBeVisible();
  // The receipt names no donor: a phone is shared, and the giver knows who they are.
  await expect(phone.getByText('Sentinel')).toHaveCount(0);
  await accessible(phone);

  await button(phone, 'Hide this gift').click();
  await phone.reload();
  await expect(phone.getByLabel('Your reference')).toHaveValue('');
  await phone.getByLabel('Your reference').fill('AAAA-AAAA-AAAA');
  await button(phone, 'Look up a gift').click();
  await expect(says(phone, 'We did not find this reference')).toBeVisible();
  // As somebody types it from paper: small letters and no lines between.
  await phone.getByLabel('Your reference').fill(reference.toLowerCase().replaceAll('-', ' '));
  await button(phone, 'Look up a gift').click();
  await expect(says(phone, 'Thank you. Your gift has arrived.')).toBeVisible();
  expect(
    await phone.evaluate(() => JSON.stringify([{ ...localStorage }, document.cookie])),
  ).not.toContain(reference);
});

test('after a stop nobody can start a payment, and an open page closes', async ({
  world,
  browser,
  page: phone,
}) => {
  await sameClock(world, phone, NOW);
  await world.finance('a1');
  const treasurer = await staff(world, browser, 'Tariq Treasurer', 'treasurer');
  const early = await device(world, browser, NOW);
  await give(early, '30');
  // Somebody else has the form open and filled in when the stop comes.
  await phone.goto(GIVE);
  await phone.getByLabel('Amount in pounds').fill('40');

  await open(treasurer, 'giving');
  await button(treasurer, 'Stop this campaign: Zakat at Example Mosque').click();
  await yes(treasurer, 'Stop it now');
  await expect(treasurer.getByText('Stopped').first()).toBeVisible();

  const pages = () =>
    world.company.calls.filter((c) => c.what === 'POST /v1/checkout/sessions').length;
  const before = pages();
  await button(phone, 'Continue').click();
  await expect(says(phone, 'You can no longer give to this. Nothing was paid.')).toBeVisible();
  expect(pages()).toBe(before);
  await phone.reload();
  await expect(says(phone, 'You cannot give here at the moment')).toBeVisible();
  await expect(phone.getByLabel('Amount in pounds')).toHaveCount(0);
  // The receipt of an earlier gift stays within reach.
  await link(phone, 'Look up a gift').click();
  await expect(phone.getByLabel('Your reference')).toBeVisible();
});

test('from an empty book to a bank statement that two people agree to', async ({
  world,
  browser,
  page: phone,
}) => {
  test.setTimeout(120_000);
  await sameClock(world, phone, NOW);
  await world.giving('a1');
  const treasurer = await staff(world, browser, 'Tariq Treasurer', 'treasurer');
  const reviewer = await staff(world, browser, 'Rabia Reviewer', 'finance_reviewer');
  await phone.goto(GIVE);
  await expect(says(phone, 'You cannot give here at the moment')).toBeVisible();

  // The charity.
  await link(treasurer, 'Money').click();
  await link(treasurer, 'Go to Giving').click();
  await button(treasurer, 'Enter the charity').click();
  await send(treasurer);
  await expect(treasurer.getByText('Choose one.').first()).toBeVisible();
  await accessible(treasurer);
  await field(treasurer, 'Legal name of the charity').fill('Example Trust (fictional)');
  await field(treasurer, 'Register').selectOption('england_wales');
  await field(treasurer, 'Number in the register').fill('0000001');
  await field(treasurer, /^HMRC reference for Gift Aid/).fill('ZZ00000');
  await field(treasurer, 'Payment account').fill(ACCOUNT);
  await field(treasurer, 'Last four digits of the bank account').fill('0000');
  await field(treasurer, 'Where the trustees’ decision is written').fill('Minutes, 1 July 2027');
  await send(treasurer);
  await expect(treasurer.getByText('It waits for the reviewer.')).toBeVisible();
  await expect(button(treasurer, /^Approve/)).toHaveCount(0);
  await link(reviewer, 'Money').click();
  await link(panel(reviewer, 'Waiting for the reviewer'), 'Charity or account').click();
  await expect(button(reviewer, 'Change an account')).toHaveCount(0);
  await approve(reviewer, 'giving', 'Example Trust (fictional)');

  // One fund goes back with a reason, and the better one is agreed to.
  const fund = async (rules: string) => {
    await open(treasurer, 'giving');
    await button(treasurer, 'Prepare a fund').click();
    await field(treasurer, 'Name of the fund').fill('General fund');
    await treasurer.getByRole('radio', { name: /^General/ }).check();
    await field(treasurer, 'What it may be spent on').fill(rules);
    await field(treasurer, 'Which fund pays the card fees').selectOption('itself');
    await send(treasurer);
    // No answer about Gift Aid is not the answer "none".
    await expect(treasurer.getByText('Choose one.')).toHaveCount(1);
    await field(treasurer, 'Which fund receives the Gift Aid').selectOption('itself');
    await send(treasurer);
    await expect(treasurer.getByText(rules)).toBeVisible();
  };
  await fund('Whatever we like');
  await open(reviewer, 'giving');
  await button(reviewer, 'Refuse: General fund').click();
  await field(reviewer, 'Reason').fill('Say what the mosque spends it on.');
  await button(reviewer, 'Refuse').click();
  await expect(reviewer.getByText('Reason: Say what the mosque spends it on.')).toBeVisible();
  await fund('Running the mosque');
  await expect(treasurer.getByText('Reason: Say what the mosque spends it on.')).toBeVisible();
  await approve(reviewer, 'giving', 'General fund');

  // The campaign.
  await open(treasurer, 'giving');
  await button(treasurer, 'Prepare a campaign').click();
  await field(treasurer, 'Title').fill('Roof repair');
  await field(treasurer, 'What it is for').fill('A new roof for the side hall.');
  await field(treasurer, 'Smallest gift in pounds').fill('a pound');
  await field(treasurer, 'Opens on').fill('2027-07-05');
  await field(treasurer, 'Time (UK)').fill('1000');
  await field(treasurer, 'Ends on').fill('2027-08-05');
  await field(treasurer, 'Ends at (UK time)').fill('2200');
  await send(treasurer);
  await expect(treasurer.getByText('Enter an amount such as 12 or 12.50.')).toBeVisible();
  await field(treasurer, 'Smallest gift in pounds').fill('2');
  await send(treasurer);
  await expect(treasurer.getByText('Waits for the reviewer').first()).toBeVisible();
  await approve(reviewer, 'giving', 'Roof repair');
  await expect(reviewer.getByRole('heading', { name: 'Roof repair · Open' })).toBeVisible();

  // One gift arrives, the company takes a fee of its own, and the rest goes to the bank.
  await give(phone, '25');
  await paid(phone);
  world.company.adjust(ACCOUNT, -100);
  await world.company.deposit(ACCOUNT);
  await world.settle('a1');
  await open(treasurer, 'bank');
  await expect(says(treasurer, 'Not in the book yet')).toBeVisible();
  await button(treasurer, /^Say what this was/).click();
  await field(treasurer, 'It counts as').selectOption('fees');
  await field(treasurer, 'It belongs to this fund').selectOption({ label: 'General fund' });
  await field(treasurer, 'What it was').fill('Monthly fee of the payment company');
  await send(treasurer);
  await expect(says(treasurer, 'An explanation waits for the reviewer.')).toBeVisible();
  await approve(reviewer, 'entries', 'Movement explained, −£1.00');
  await world.settle('a1');
  await open(treasurer, 'bank');
  await expect(says(treasurer, 'In the book')).toBeVisible();
  await expect(says(panel(treasurer, 'Deposits from the payment company'), '£23.50')).toBeVisible();

  // A payment out needs a second person who gains nothing from it.
  await open(treasurer, 'entries');
  await button(treasurer, 'Prepare a payment out').click();
  await field(treasurer, 'Who is paid').fill('Example Roofers');
  await field(treasurer, 'What for').fill('Invoice 7');
  await field(treasurer, 'Fund').selectOption({ index: 1 });
  await field(treasurer, 'Amount in pounds').fill('10');
  await button(treasurer, 'Add another fund').click();
  await field(treasurer, 'Fund 2').selectOption({ index: 1 });
  await field(treasurer, 'Amount 2 in pounds').fill('1');
  await expect(says(treasurer, 'Together: £11.00')).toBeVisible();
  await accessible(treasurer);
  await send(treasurer);
  await expect(treasurer.getByText('Name each fund once.')).toBeVisible();
  await button(treasurer, 'Remove fund 2').click();
  await send(treasurer);
  await expect(says(treasurer, 'Payment out: Example Roofers')).toBeVisible();
  await approve(reviewer, 'entries', 'Payment out, £10.00', 'payment');
  await open(treasurer, '');
  const row = treasurer.getByRole('row', { name: /General fund/ });
  await expect(row).toContainText('£13.50');
  await expect(row).toContainText('£0.00');

  // The bank statement: read as pasted, matched, explained, and agreed to by the other person.
  await open(treasurer, 'bank');
  await button(treasurer, 'Enter a statement').click();
  await field(treasurer, 'First day').fill('2027-07-05');
  await field(treasurer, 'Last day').fill('2027-07-05');
  await field(treasurer, 'Opening balance in pounds').fill('0');
  await field(treasurer, 'Closing balance in pounds').fill('24.50');
  await field(treasurer, 'Lines').fill('05/07/2027, PAYOUT, 23.50\nnonsense');
  await expect(says(treasurer, 'Nobody can read line 2.')).toBeVisible();
  await expect(says(treasurer, 'The lines lead to £23.50, but')).toBeVisible();
  await button(treasurer, 'Enter it').click();
  await expect(field(treasurer, 'Lines')).toBeVisible();
  await field(treasurer, 'Lines').fill('05/07/2027\tPAYOUT\t0.01\n'.repeat(2001));
  await expect(says(treasurer, 'One statement holds up to 2,000 lines.')).toBeVisible();
  await field(treasurer, 'Lines').fill('05/07/2027\tPAYOUT\t23.50\n05/07/2027\tRENT\t1.00');
  await expect(says(treasurer, 'The lines lead to the closing balance of £24.50.')).toBeVisible();
  await accessible(treasurer);
  await button(treasurer, 'Enter it').click();
  await expect(treasurer).toHaveURL(/\/money\/bank\/[0-9a-f-]{36}$/);
  await expect(says(treasurer, 'Some lines have no entry and no explanation yet.')).toBeVisible();
  await expect(button(treasurer, 'Send it to the reviewer')).toHaveCount(0);
  await button(treasurer, /^It is Deposit at the bank/).click();
  await expect(button(treasurer, 'Open (1)')).toBeVisible();
  await button(treasurer, 'It is not in the book: RENT').click();
  await field(treasurer, 'Why the book does not have it').fill('...');
  await button(treasurer, 'Save').click();
  await expect(says(treasurer, 'Say it in a few words.')).toBeVisible();
  await field(treasurer, 'Why the book does not have it').fill('Rent for the side hall');
  await button(treasurer, 'Save').click();
  await expect(says(treasurer, 'Some entries in the book are not on the statement')).toBeVisible();
  await button(treasurer, /^Explain\s?:/).click();
  await field(treasurer, 'Why the bank does not show it yet').fill('Leaves the bank tomorrow');
  await button(treasurer, 'Save').click();
  await expect(says(treasurer, 'Every line and every entry has an answer.')).toBeVisible();
  await send(treasurer);
  await expect(button(treasurer, 'Take it back')).toBeVisible();

  // It goes back once with a question, and is agreed to after that.
  await open(reviewer, 'bank');
  await reviewer.getByRole('link', { name: 'Mon 5 Jul 2027 to Mon 5 Jul 2027' }).click();
  await button(reviewer, 'Send it back: this statement').click();
  await field(reviewer, 'Reason').fill('Which hall was it?');
  await button(reviewer, 'Send it back').click();
  await expect(says(reviewer, 'The reviewer sent it back: Which hall was it?')).toBeVisible();
  await treasurer.reload();
  await expect(says(treasurer, 'The reviewer sent it back: Which hall was it?')).toBeVisible();
  await send(treasurer);
  await expect(button(treasurer, 'Take it back')).toBeVisible();
  await reviewer.reload();
  // What nobody matched comes first, with who explained it.
  const gap =
    'Explained, but not matched: 1 line of the bank (£1.00 in, £0.00 out) and 1 entry of the book (£0.00 in, £10.00 out).';
  await expect(says(reviewer, gap)).toBeVisible();
  await expect(says(reviewer, 'the bank has £24.50, and the book has £13.50')).toBeVisible();
  await expect(button(reviewer, 'Explained (1)')).toHaveAttribute('aria-pressed', 'true');
  const hall = 'Not in the book: Rent for the side hall · Tariq Treasurer';
  await expect(says(reviewer, hall)).toBeVisible();
  await expect(says(reviewer, 'PAYOUT')).toHaveCount(0);
  await button(reviewer, 'Approve: this statement').click();
  await accessible(reviewer);
  await button(reviewer, 'Approve it').click();
  await expect(says(reviewer, 'Approved by Rabia Reviewer')).toBeVisible();
  await expect(says(reviewer, 'Leaves the bank tomorrow')).toBeVisible();

  // The book shows all of it, and a mistake is corrected by its opposite.
  await open(treasurer, 'book');
  await expect(treasurer.getByRole('heading', { level: 2 })).toHaveCount(4);
  await button(treasurer, 'This entry is wrong: Invoice 7').click();
  await field(treasurer, 'What is wrong with it').fill('It was never paid');
  await send(treasurer);
  await open(reviewer, 'entries');
  await expect(says(reviewer, 'It takes back “Payment out: Example Roofers” of')).toBeVisible();
  await expect(says(reviewer, 'General fund: £10.00')).toBeVisible();
  await approve(reviewer, 'entries', 'Correction, £10.00', 'correction');
  await treasurer.reload();
  await expect(says(treasurer, 'Corrected by an opposite entry.')).toBeVisible();
  await expect(treasurer.getByRole('heading', { level: 2, name: /^Correction/ })).toBeVisible();
});

test('Gift Aid: the names open on request, and HMRC’s answer goes into the book', async ({
  world,
  browser,
  page: phone,
}) => {
  test.setTimeout(90_000);
  await sameClock(world, phone, NOW);
  await world.finance('a1');
  await phone.goto(GIVE);
  await phone.getByLabel('Amount in pounds').fill('80');
  await phone.getByLabel('Add Gift Aid to this gift').check();
  await phone.getByLabel('First name').fill('Sentinelfirst');
  await phone.getByLabel('Last name').fill('Sentinellast');
  await phone.getByLabel('House name or number').fill('17');
  await phone.getByLabel('Postcode').fill('ZZ1 1ZZ');
  await button(phone, 'Continue').click();
  await paid(phone);
  await world.settle('a1');

  const treasurer = await staff(world, browser, 'Tariq Treasurer', 'treasurer');
  const reviewer = await staff(world, browser, 'Rabia Reviewer', 'finance_reviewer');
  await open(treasurer, 'gift-aid');
  await button(treasurer, 'Prepare a claim').click();
  await expect(says(treasurer, 'Asks for £20.00')).toBeVisible();
  await expect(treasurer.getByText('Sentinel')).toHaveCount(0);
  await open(reviewer, 'gift-aid');
  await button(reviewer, /^Show the names/)
    .first()
    .click();
  await expect(reviewer.getByRole('cell', { name: 'Sentinellast' })).toBeVisible();
  await accessible(reviewer);
  await button(reviewer, /^Approve\s?: claim of/).click();
  await button(reviewer, 'Approve it').click();
  await expect(says(reviewer, 'Approved by Rabia Reviewer')).toBeVisible();

  await treasurer.reload();
  await button(treasurer, /^I sent it to HMRC/).click();
  await button(treasurer, 'Save').click();
  await expect(treasurer.getByText('Fill this in.')).toBeVisible();
  await field(treasurer, 'Sent to HMRC on').fill('2027-07-05');
  await button(treasurer, 'Save').click();
  await expect(says(treasurer, 'Sent to HMRC on Mon 5 Jul 2027')).toBeVisible();
  await button(treasurer, /^HMRC has paid/)
    .first()
    .click();
  await expect(field(treasurer, 'General fund, in pounds')).toHaveValue('20.00');
  await field(treasurer, 'Where you saw it').fill('HMRC letter of 5 July');
  await send(treasurer);
  await expect(field(treasurer, 'Where you saw it')).toHaveCount(0);
  await open(reviewer, 'entries');
  const asked = 'The claim sent on Mon 5 Jul 2027 asked for £20.00. The book has £0.00 of it';
  await expect(says(reviewer, asked)).toBeVisible();
  await approve(reviewer, 'entries', 'Gift Aid received, £20.00');
  await open(treasurer, 'gift-aid');
  await expect(says(treasurer, 'HMRC has paid £20.00')).toBeVisible();
  await expect(button(treasurer, /^HMRC has paid/)).toHaveCount(0);

  // One gift by the number on its receipt, and a declaration that is withdrawn after the claim.
  await field(treasurer, 'Receipt number').fill('two');
  await button(treasurer, 'Find it').click();
  await expect(treasurer.getByText('Enter the number, such as 12.')).toBeVisible();
  await field(treasurer, 'Receipt number').fill('2');
  await button(treasurer, 'Find it').click();
  await expect(says(treasurer, 'Sentinelfirst Sentinellast')).toBeVisible();
  await button(treasurer, 'They withdrew their declaration').click();
  await expect(says(treasurer, 'The next claim gives the tax back to HMRC.')).toBeVisible();
  await yes(treasurer, 'Withdraw it');
  await expect(treasurer.getByText(/Withdrawn \d\d:\d\d, Mon 5 Jul 2027/)).toBeVisible();

  // The page hides what it shows when somebody walks away from it.
  await pass(world, [treasurer], 60);
  // A page that scrolls by itself, because something on it changed, is not a person.
  await treasurer.evaluate(() => scrollBy(0, scrollY ? -1 : 1));
  await pass(world, [treasurer], 9 * 60 + 10);
  await expect(says(treasurer, 'nobody used this page for ten minutes')).toBeVisible();
  await expect(treasurer.getByText('Sentinel').filter({ visible: true })).toHaveCount(0);
});

test('test money and real money never look alike', async ({ world, browser, page: phone }) => {
  await sameClock(world, phone, NOW);
  await world.finance('a1');
  await world.finance('a2', { realMoney: true });
  const treasurer = await staff(world, browser, 'Tariq Treasurer', 'treasurer');
  for (const part of ['', 'giving', 'entries', 'bank', 'gift-aid', 'book']) {
    await open(treasurer, part);
    await expect(says(treasurer, 'Test mode. No real money moves'), part).toBeVisible();
  }
  await treasurer.emulateMedia({ media: 'print' });
  await expect(says(treasurer, 'Test mode. No real money moves')).toBeVisible();

  // This book is for real money, and the platform runs in test mode.
  await phone.goto(GIVE.replace('example-north', 'example-west'));
  await expect(says(phone, 'You cannot give here at the moment')).toBeVisible();
  const other = await staff(world, browser, 'Wafa West', 'treasurer', NOW, 'a2');
  await other.goto(`/sites/${IDS.a2}/money/entries`);
  await expect(says(other, 'This book is for real money, but')).toBeVisible();
  await accessible(other);
});

test('nobody is told that nothing was paid when nobody knows', async ({ world, page: phone }) => {
  await sameClock(world, phone, NOW);
  await world.finance('a1');
  await phone.goto(GIVE);
  await phone.getByLabel('Amount in pounds').fill('30');
  // The answer gets lost on the way, after the payment page was opened.
  await phone.route('**/gifts', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(phone, 'Continue').click();
  await expect(button(phone, 'Continue')).toBeEnabled();
  await phone.unroute('**/gifts');
  world.company.fail(...Array.from({ length: 3 }, () => ({ status: 500, code: 'down' })));
  await button(phone, 'Continue').click();
  await expect(says(phone, 'We do not know yet whether this gift was paid.')).toBeVisible();
  await expect(says(phone, 'Nothing was paid')).toHaveCount(0);
  // The same form again opens the same page, not a second one.
  await button(phone, 'Continue').click();
  await expect(link(phone, 'Go to the payment page')).toBeVisible();
  expect(world.company.events(ACCOUNT)).toEqual([]);
});

test('no other role reaches the money, and each of the two sees only their own buttons', async ({
  world,
  browser,
}) => {
  world.setNow(NOW);
  await world.finance('a1');
  for (const role of ['site_admin', 'care_lead', 'content_approver'] as const) {
    const page = await staff(world, browser, `Fixture ${role}`, role);
    await expect(link(page, 'Money')).toHaveCount(0);
    await page.goto(`${STAFF}/money/gift-aid`);
    await expect(page.getByText(plain('£'))).toHaveCount(0);
    await expect(page.getByText('Zakat')).toHaveCount(0);
  }
  const reviewer = await staff(world, browser, 'Rabia Reviewer', 'finance_reviewer');
  for (const [part, act] of [
    ['giving', /^(Change an account|Prepare a fund|Prepare a campaign)$/],
    ['entries', 'Prepare a payment out'],
    ['bank', 'Enter a statement'],
    ['gift-aid', /^(Prepare a claim|HMRC has paid)/],
    ['book', /^This entry is wrong/],
  ] as const) {
    await open(reviewer, part);
    await expect(button(reviewer, act), part).toHaveCount(0);
  }
});
