# 0012: Money in and out

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded. No real payment has ever been made with it.

## What this produces

A person can give to a named fund of a named charity on the payment company's own page. Every penny can then be followed: the gift, the fee, the refund, the deposit at the bank, the Gift Aid claim and the spending. No single person can do both halves of anything that matters.

| Gate | It passes when                                                                                                                                                 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F01  | The database refuses a new gift once the campaign is stopped or over, the fund is closed, or the charity's account has not been checked by a second person     |
| F02  | The platform sends people to the payment company's page. No field, table or log can hold a card number                                                         |
| F03  | The same event sent twice, out of order, or under a second number adds no second entry. A wrong signature, account, currency or amount adds none either        |
| F04  | The database refuses an entry that does not balance to the penny within each fund, any change to a posted entry, and a payment approved by whoever prepared it |
| F05  | The database refuses a second claim for one gift. A gift that was returned, disputed or withdrawn from Gift Aid is not claimed, and is given back if it was    |
| F06  | A deposit is posted only when every item in it is known. A statement cannot be closed while one line or one entry has no match and no explanation              |

## The platform never moves money

It can ask the payment company to open or close a payment page, and read what happened. It cannot refund, pay out, transfer or change a bank account.

- **Refunds** are made in the payment company's own dashboard. They arrive here as signed facts.
- **Spending** is approved here by two people, then paid at the bank under the bank's own two-person rule.

So a stolen staff account, or a fault in this code, cannot send money anywhere. Give the platform a restricted key that allows only checkout pages and reading.

## Who decides what

| Record                                    | Prepared by | Checked by                                    |
| ----------------------------------------- | ----------- | --------------------------------------------- |
| Charity, payment account and bank account | Treasurer   | Finance reviewer                              |
| Fund, with its rules                      | Treasurer   | Finance reviewer                              |
| Campaign, with limits and an end date     | Treasurer   | Finance reviewer. Either may stop it at once  |
| Payment out, or a correction              | Treasurer   | Finance reviewer, who may not be the one paid |
| Gift Aid claim                            | Treasurer   | Finance reviewer                              |
| Matched bank statement                    | Treasurer   | Finance reviewer                              |

The database compares the two people. The reviewer needs a recent sign-in. This follows [CC8](https://www.gov.uk/government/publications/internal-financial-controls-for-charities-cc8/internal-financial-controls-for-charities), which asks for a different person to authorise each transaction and to review each reconciliation.

A site administrator, an operator and the network see none of it.

## One charity, one account, one book

- Each mosque has its own payment account. The database refuses an account that another mosque uses. An operator with two mosques opens two accounts, so their books can never mix.
- The charity behind a book never changes. A new bank or payment account needs a new check. A different charity needs a new record in the network, so a Gift Aid declaration can never move to it.
- Amounts are whole pence in pounds sterling.

## The book

Entries are never changed or removed. A mistake is corrected by an opposite entry, which two people approve.

| Event                               | Debit                 | Credit           |
| ----------------------------------- | --------------------- | ---------------- |
| Gift of £100.00                     | Provider 100.00       | Donations 100.00 |
| Deposit of £97.00 after a £3.00 fee | Bank 97.00, fees 3.00 | Provider 100.00  |
| Refund of £100.00                   | Refunds 100.00        | Provider 100.00  |
| Money held back for a dispute       | Disputes 100.00       | Provider 100.00  |
| Payment out                         | Spending              | Bank             |
| Gift Aid received                   | Bank                  | Gift Aid         |

**Each entry balances inside each fund**, not only as a whole. When a fund's rules say that another fund carries its card fees, a gift of £100 to zakat stays £100 in the zakat fund, and the other fund's bank balance falls by £3.

This book holds only money that came through the platform. The charity's accounting system stays the official book.

## Zakat and restricted funds

God names who receives the alms: "Alms are meant only for the poor, the needy, those who administer them, those whose hearts need winning over, to free slaves and help those in debt, for God’s cause, and for travellers in need" ([9:60](https://quran.com/9:60?translations=85), M.A.S. Abdel Haleem). The platform does not apply that verse. It asks who did.

- A zakat or restricted fund needs the name of the qualified person who decided its rules, and where that decision is written.
- Who pays the card fee, whether Gift Aid may be claimed, and which fund receives it have no default. Each fund states them.
- There is no zakat calculator and no advice.

## Gift Aid

- The words are [HMRC's model declaration](https://www.gov.uk/government/publications/charities-gift-aid-declaration-form-for-a-single-donation) for one donation, in English. A translation would be ours, not HMRC's. The exact words shown are kept with the gift.
- One declaration covers one gift. We ask for a name, a house name or number and a postcode, because [HMRC accepts that for a UK address](https://www.gov.uk/government/publications/charities-detailed-guidance-notes/chapter-3-gift-aid). [People who live outside the UK can use Gift Aid too](https://www.gov.uk/government/publications/charities-detailed-guidance-notes/chapter-3-gift-aid), but this form takes UK addresses only. It sends them to the office.
- A claim holds at most 1,000 gifts, which is [HMRC's limit](https://www.gov.uk/guidance/schedule-spreadsheet-to-claim-back-tax-on-gift-aid-donations) for one schedule. The treasurer copies the rows into it. Nothing is sent to HMRC from here.
- A gift that is returned after it was claimed appears in the next claim as an amount to give back.
- Declarations are kept for seven years after the claim. HMRC asks for six after the end of the accounting period.

## Events from the payment company

1. The signature is checked over the exact bytes, before the database is touched.
2. The number of the event is stored once. Only amounts, states and the company's own numbers are kept, never a name, an email address or the raw message.
3. The worker posts it. The entry carries the number of the payment, refund, dispute or deposit, and the database accepts each of those once.
4. A refund that arrives before its payment waits for it, for three days at most. [The company tries to deliver for that long](https://docs.stripe.com/webhooks), in no promised order. Anything that does not fit is set aside for a person, and nothing is posted.
5. Every hour the worker asks the company for the last three days of events, so a lost message is found. Once a day it asks for the last 29 days. That also fills the gap after a restore from a backup.

Coming back from the payment page proves nothing. The page asks our own record.

**A stop closes the pages that are open.** When a campaign is stopped or over, a fund is closed, the account changes, giving is switched off or the mosque is suspended, the worker closes every open payment page within about a minute. Somebody who paid before that has given, and the gift goes into the book.

These continue when the service is switched off or the mosque is suspended, because refunds and deposits do not stop.

## Deposits at the bank

1. The company sends a list with each automatic deposit. The deposit goes into the book when every movement on the list has its entry, and the list adds up to the penny.
2. A movement that the company made by itself, such as a monthly fee, has no message. The treasurer says what it was and the reviewer checks it. After three days they may do the same for any movement whose message never came.
3. A deposit that the bank refuses is booked back. [Its money returns to the balance](https://docs.stripe.com/reports/reporting-categories) and is in a later deposit.
4. Deposits must stay automatic. [The company cannot list what is inside a deposit that somebody asks for by hand](https://docs.stripe.com/payouts/reconciliation), so such a one is set aside for a person.

Staff get a short email, once a day and in the daytime, while something waits for the reviewer, or a message or an old deposit needs an explanation. It names no amount, fund or donor.

## The pages

- **Giving page.** It names the charity, its number, the fund, what the money is spent on and who pays the card fee, before anybody types an amount. Until a charity, a fund and a campaign are all approved and open, there is no form. A reference is shown before payment, because we do not know who gives and cannot look it up later.
- **Staff pages.** The treasurer and the reviewer see the same pages, and each gets only their own buttons. The reviewer sees which way the money went and which entry a correction takes back. The names on a claim open only on request. That is recorded, and the page hides them after ten minutes without use.
- **Test mode** is written on both, for as long as the payment account is a test account.

## What we do not do

- No list of donors, no ranking, no totals beside a name, no "others gave".
- No suggested amount and no countdown.
- No regular gifts, no cash gifts, no gifts by phone.
- No email to a donor. The payment company sends its own receipt, and ours stays on the page after payment to print or save.

## Limits

- **Not tried against the real payment company.** All tests use a stand-in that signs messages with the same library. Someone must repeat the release checks with a test account before the first gift.
- A person who can reach the server's settings can read the restricted key. Limit who has that access.
- A stop takes up to a minute to reach pages that are already open, or longer while the payment company does not answer. Each page also ends by itself 35 minutes after it was opened.
- Apple Pay and Google Pay appear on the company's page with cards. [They cannot be left out](https://docs.stripe.com/payments/payment-methods/integration-options).
- When two people explain a refund by hand, our record of the gift does not show that refund. Withdraw its Gift Aid as well.
- A gift that was partly refunded before it was claimed is not claimed at all.
- A refund that fails after its Gift Aid was given back is not claimed again.
- Campaigns come back stopped after any restore, and the payment account needs its two people again.
- Nobody can look a gift up while the mosque is suspended or no longer listed.
- The bank text on a statement can hold a payer's name. Leave out what is not needed.
- Seven years, and the claim rate of 25p in the pound, are settings to confirm with the charity's accountant.
- A solicitor or accountant has not read this.
