# What is kept, and for how long

These are working defaults, not legal advice. Each operator confirms or changes them in its [privacy screen](../templates/privacy-screen.md).

## On the server

The worker clears these every hour. The database refuses to delete a record sooner, even if the worker's clock or code is wrong.

| Record                              | Personal data                                  | Removed                                 |
| ----------------------------------- | ---------------------------------------------- | --------------------------------------- |
| Sessions                            | Which person, and when they signed in          | 1 day after the session ends            |
| Unfinished sign-ins                 | None                                           | 1 day after they expire                 |
| Invitations                         | Invited email address                          | 90 days after use, cancelling or expiry |
| Saved answers for repeated requests | May include staff names                        | 2 days                                  |
| Events already handed to the worker | Record numbers only                            | 30 days                                 |
| Record of emails to staff           | Which person, topic and result; never the text | 180 days                                |

These stay until an operator decides otherwise:

| Record                                     | Why it is kept                                                       |
| ------------------------------------------ | -------------------------------------------------------------------- |
| Published times, approvals and withdrawals | They show who approved what a congregation saw                       |
| Audit record                               | It must survive the account it describes. It holds no message text   |
| Staff names, addresses and access records  | Needed to read the two lists above. Access ends at once when revoked |

## In backups

The [example hosting](../../infra) keeps backups for 35 days. Something erased today is still inside them until then. The list `ops.erased` names each erased record by number, and the restore tool leaves those records out, so an old backup does not bring them back.

## In logs and measurements

Requests appear by route, such as `/v1/public/mosques/:slug`, never by full address. Names, email addresses, search words and message text are not written. A test plants a word in real requests and fails if it appears anywhere. Whoever runs the platform sets how long logs are kept; 30 days is a sensible start.

## On a visitor's device

There is no visitor account, advertising or tracking.

| Item                          | Purpose                                                             | Removed                     |
| ----------------------------- | ------------------------------------------------------------------- | --------------------------- |
| `lang` cookie                 | Remembers a chosen language                                         | 1 year                      |
| `text` cookie                 | Remembers large text                                                | 1 year                      |
| Saved mosques and their pages | Works without a connection. Kept only when the visitor presses Save | When the visitor removes it |

## Changing a period

Change the cut-off in `packages/db/src/worker-tx.ts` and the matching rule in a new database migration. The rule must never be longer than the cut-off, or nothing is cleared.
