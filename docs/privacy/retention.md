# What is kept, and for how long

These are working defaults, not legal advice. Each operator confirms or changes them in its [privacy screen](../templates/privacy-screen.md).

## On the server

The worker clears these every hour. The database refuses to delete a record sooner, even if the worker's clock or code is wrong.

| Record                              | Personal data                                                                               | Removed                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Sessions                            | Which person, and when they signed in                                                       | 1 day after the session ends                                                         |
| Unfinished sign-ins                 | None                                                                                        | 1 day after they expire                                                              |
| Invitations                         | Invited email address                                                                       | 90 days after use, cancelling or expiry                                              |
| Saved answers for repeated requests | May include staff names                                                                     | 2 days                                                                               |
| Events already handed to the worker | Record numbers only                                                                         | 30 days                                                                              |
| Record of messages                  | Which person, topic and result; never the text                                              | 180 days                                                                             |
| Bookings, waiting list and shifts   | Which person, or the name and number a caller gave                                          | 90 days after the event or shift. The totals stay                                    |
| Appointments                        | Which person, or the name and number a caller gave. Never a reason                          | 90 days after the time. That it was taken stays                                      |
| Equipment on loan                   | Who borrowed it, and their number                                                           | 90 days after it came back. Until then it stays                                      |
| Children's records                  | Name, who may collect the child, guardians and their numbers, classes, attendance and notes | 1 year after the child leaves the last class                                         |
| Private help: finished cases        | Name, number, safe times, calls, notes, the answer and its review                           | 1 year after the end. A request that nobody finishes: 1 year after the promised call |
| Private help: requests taken back   | Language and safe times. The name, number and notes go at once                              | 28 days                                                                              |
| Gifts that were never paid          | The name, house and postcode of a declaration, if one was given                             | 30 days                                                                              |
| Gift Aid declarations: not claimed  | Name, house name or number, postcode                                                        | 5 years. A gift can be claimed for a little over four                                |
| Gift Aid declarations: claimed      | Name, house name or number, postcode                                                        | 7 years after the claim was approved, and later while a claim is marked as held      |
| Messages from the payment company   | None. Amounts, states and the company's own numbers                                         | 400 days after they were dealt with. One that waits for a person stays               |
| Codes for linking a guardian        | Which person asked                                                                          | 1 day after the code ends                                                            |

These stay until an operator decides otherwise:

| Record                                     | Why it is kept                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Published times, approvals and withdrawals | They show who approved what a congregation saw                                                        |
| Room bookings, closures and repairs        | They show what was used and what keeps breaking. They name staff, and hold the short text staff wrote |
| Audit record                               | It must survive the account it describes. It holds no message text                                    |
| Staff names, addresses and access records  | Needed to read the two lists above. Access ends at once when revoked                                  |
| Members' names and addresses               | Needed for sign-in. An account exists only after someone signs in                                     |
| Message choices, including "stop"          | A choice to stop must be remembered, or messages would start again                                    |
| Paid gifts and the book                    | The charity's accounts rest on them. They name nobody who gave                                        |
| Charity, funds, campaigns and payments out | They show who prepared and who approved each one. A payment out names who was paid                    |
| Bank statements                            | The words of the bank can hold a payer's name, so staff leave out what is not needed                  |
| Hours and number for private help          | One line for each mosque. It names who changed it last                                                |
| Browsers that asked for notifications      | Removed when switched off, when the account closes, or when it is gone                                |

## In backups

The [example hosting](../../infra) keeps backups for 35 days. Something erased today is still inside them until then. A record erased on request is written on the list `ops.erased` by its number, and the restore tool leaves it out, so an old backup does not bring it back. A record that was only too old comes back with a backup and is cleared again within the hour.

## When somebody asks

The operator decides, and first checks whether a law or an open concern means the record must stay. Then:

1. End the record in the staff workspace: let the child leave the class, cancel the booking or the appointment, take the item back, finish the case or take the request back. A Gift Aid declaration can be erased only while no claim rests on it, because HMRC can ask the charity for it.
2. Someone with administrator access looks first, which changes nothing: `node dist/cli.js erase example-north education.child/<number>`. For a child, the number is the last part of the address of their page. For private help it is `care.request/<number>`. The care lead finds the number under "They want it erased" and passes on nothing else. Do not write the person's name next to it in the log.
3. If the counts are right, run it again with `--apply`, and note the date and the number in the privacy request log. After a full restore this log says what to erase again.

It knows children, private help, Gift Aid declarations, bookings, shifts, appointments and loans. It does not yet erase a whole account, a sentence inside a staff note, or a name in the record of approvals. Those need a person who knows the database, and the operator's decision in writing.

## In logs and measurements

Requests appear by route, such as `/v1/public/mosques/:slug`, never by full address. Names, email addresses, search words and message text are not written. A test plants a word in real requests and fails if it appears anywhere. Whoever runs the platform sets how long logs are kept; 30 days is a sensible start.

## On a visitor's device

There is no advertising or tracking. Reading any public page needs no account. Booking a place or offering help does. The page for private help needs none, stores nothing of what is typed or shown, and is never kept for offline use. Its address stays in the browser's own history, and the page says so.

| Item                          | Purpose                                                             | Removed                                                 |
| ----------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------- |
| Sign-in cookie                | Keeps a member signed in. Set only when they sign in                | 30 minutes without use, 14 days at most, or on sign-out |
| `lang` cookie                 | Remembers a chosen language                                         | 1 year                                                  |
| `text` cookie                 | Remembers large text                                                | 1 year                                                  |
| Reference of a gift           | So that somebody back from the payment page need not type it        | When they hide it, or when the tab closes               |
| Saved mosques and their pages | Works without a connection. Kept only when the visitor presses Save | When the visitor removes it                             |

## Changing a period

Change the cut-off in `packages/db/src/worker-tx.ts` and the matching rule in a new database migration. The rule must never be longer than the cut-off, or nothing is cleared.
