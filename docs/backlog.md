# Backlog

The blueprint lists 53 item codes and their phases but not their definitions; the companion kit that holds them was not supplied. **These definitions are reconstructed** from the blueprint's text. If you have the original kit, compare it with this list.

**Built** means the code and its automated check exist. **Ready** means the papers exist and people still have to do it. **Open** means not built yet. Nothing here says a person has approved it; see the [launch checklist](launch-checklist.md).

## Pilot: weeks 1–2

| Item | What it is                                              | Check that proves it                                     | State |
| ---- | ------------------------------------------------------- | -------------------------------------------------------- | ----- |
| B01  | Workspace, pinned versions, local services and CI       | Clean clone installs, builds and tests                   | Built |
| B02  | Decision, review and privacy templates                  | Templates exist and one decision uses them               | Built |
| B03  | Domain rules: local time, slots, freshness, permissions | 28 March 01:30 refused; 31 October 01:30 needs an offset | Built |
| N01  | Fictional network of three sites and two operators      | Every isolation test uses it                             | Built |

## Pilot: weeks 3–8

| Item | What it is                                                           | Check that proves it                                | State |
| ---- | -------------------------------------------------------------------- | --------------------------------------------------- | ----- |
| B04  | PostgreSQL schema, roles and forced row security                     | A table with `mosque_id` and no policy fails a test | Built |
| B05  | Staff sign-in with code, PKCE, state, nonce and second factor        | A replayed or altered callback is refused           | Built |
| B06  | Sessions: host-only cookie, CSRF, idle and absolute limits, sign-out | A signed-out cookie fails on the next request       | Built |
| N02  | Operator registry: verify, list, suspend and restore                 | A suspended operator cannot publish or send         | Built |
| N03  | Grants by site, role and expiry, with invitations and audit          | A revoked grant fails on the next request           | Built |
| N04  | Isolation proof across sites, operators, jobs and pooled connections | Every cross-site read, write and job fails          | Built |

## Pilot: weeks 9–14

| Item | What it is                                                  | Check that proves it                              | State |
| ---- | ----------------------------------------------------------- | ------------------------------------------------- | ----- |
| B07  | CSV import with gaps, duplicates and clock changes reported | No time is invented; every problem names its line | Built |
| B08  | Immutable drafts with an exact difference                   | Editing a submitted draft is impossible           | Built |
| B09  | Two-person publication with `If-Match` and idempotency      | Two simultaneous approvals give one winner        | Built |
| B10  | Corrections and withdrawal                                  | Withdrawn days clear from connected screens       | Built |
| N05  | Independent schedules for each site                         | Publishing at one site changes nothing at another | Built |
| N06  | Network view of publication health without site records     | Support sees status, never drafts                 | Built |

## Pilot: weeks 15–20

| Item | What it is                                                  | Check that proves it                           | State |
| ---- | ----------------------------------------------------------- | ---------------------------------------------- | ----- |
| B11  | Public Today page with the next congregation                | At 14:00 on the example Friday it shows 14:45  | Built |
| B12  | Hall display and offline rules                              | Times hide on schedule with the network off    | Built |
| B13  | Dated print sheet                                           | Site, date, revision and expiry on every sheet | Built |
| B14  | Notices with translation review and validity                | Expired and unreviewed text never shows        | Built |
| N07  | Directory search by name, town and postcode district        | Unknown facilities say "not confirmed"         | Built |
| N08  | English, Arabic, Urdu and Bengali with right-to-left layout | Accessibility checks pass in both directions   | Built |

## Pilot: weeks 21–25

| Item | What it is                                                    | Check that proves it                                            | State |
| ---- | ------------------------------------------------------------- | --------------------------------------------------------------- | ----- |
| B15  | Worker, outbox relay, retries and delivery records            | A crash causes no second effect                                 | Built |
| B16  | Logs, metrics, traces and health checks without personal data | A planted name never appears in logs                            | Built |
| B17  | Load test at twice the forecast Friday peak                   | p95 below 500 ms and errors below 1%                            | Built |
| B18  | Containers, infrastructure code, rollback and runbooks        | The previous image runs on the new schema                       | Built |
| N09  | Restore one site from an isolated copy                        | Counts match, deletions stay deleted, other sites are untouched | Built |
| N10  | Handover: fallback card, rehearsal records, launch card       | A second custodian completes the drill                          | Ready |

## Community

| Item | What it is                                                        | Check that proves it                                      | State |
| ---- | ----------------------------------------------------------------- | --------------------------------------------------------- | ----- |
| C01  | Events and dated occurrences from a local recurrence rule         | A weekly class keeps its local time across a clock change | Built |
| C02  | Registration with capacity and cancellation                       | 50 requests for the last place give one booking           | Built |
| C03  | Waiting list with timed offers and a published policy             | An expired offer moves to the next person once            | Built |
| C04  | Shifts with role needs, overlap checks and private cancellation   | One person cannot hold two overlapping shifts             | Built |
| C05  | Consent by operator, topic and channel, with one-step unsubscribe | Withdrawn consent stops a queued message                  | Built |
| C06  | Reminders that recheck consent, schedule, expiry and quiet hours  | A cancelled event sends nothing                           | Built |
| C07  | Office-assisted booking                                           | Counter and online follow the same rules                  | Built |
| C08  | Food distribution as an event kind                                | Only food dates appear when a visitor asks about food     | Built |

## Operations

| Item | What it is                                                              | Check that proves it                      | State |
| ---- | ----------------------------------------------------------------------- | ----------------------------------------- | ----- |
| O01  | Rooms, blocked dates and approval                                       | The database refuses overlapping bookings | Built |
| O02  | Equipment inventory and loans                                           | An item cannot be lent twice at once      | Built |
| O03  | Maintenance from report to closure                                      | Closing a room flags its bookings         | Built |
| O04  | Nikah, imam and visit appointments, with an urgent janazah phone number | Janazah never needs a form                | Built |
| O05  | Aggregate reports for the committee                                     | Groups below the threshold are suppressed | Built |

## Education

| Item | What it is                                         | Check that proves it                               | State |
| ---- | -------------------------------------------------- | -------------------------------------------------- | ----- |
| E01  | Verified guardian links with expiry and revocation | Ending a link removes access at once               | Built |
| E02  | Classes, enrolment and assigned teachers           | There is no child directory                        | Built |
| E03  | Attendance                                         | Only assigned teachers and linked guardians see it | Built |
| E04  | Private progress notes shared with guardians       | A teacher's private note never reaches a guardian  | Built |

## Private care

| Item | What it is                                           | Check that proves it                            | State |
| ---- | ---------------------------------------------------- | ----------------------------------------------- | ----- |
| W01  | Callback request with minimal fields and a reference | The form has no free-text field                 | Built |
| W02  | Assigned cases with restricted notes                 | A site administrator cannot read a case         | Built |
| W03  | Review, appeal and closure                           | The reviewer is not the original decision maker | Built |

## Finance

| Item | What it is                                            | Check that proves it                           | State |
| ---- | ----------------------------------------------------- | ---------------------------------------------- | ----- |
| F01  | Funds, charity account and campaign controls          | A closed campaign starts no checkout           | Built |
| F02  | Hosted checkout intent                                | No card detail reaches the platform            | Built |
| F03  | Signed provider events, deduplicated                  | A replayed event posts nothing                 | Built |
| F04  | Balanced append-only journal with two-person payments | An unbalanced entry is refused by the database | Built |
| F05  | Gift Aid declarations and claim export                | A donation cannot be claimed twice             | Built |
| F06  | Refunds, disputes and statement reconciliation        | Every difference is explained before close     | Built |

## Visitor assistant

| Item | What it is                                           | Check that proves it                                | State |
| ---- | ---------------------------------------------------- | --------------------------------------------------- | ----- |
| A01  | Read-only answers from published facts               | The question never appears in a log                 | Built |
| A02  | Wording checked against the facts                    | A wording with a new number is thrown away          | Built |
| A03  | Rulings and danger handed to people                  | A zakat question gets the phone, not an answer      | Built |
| A04  | Per-mosque switch approved by two people             | One person cannot switch it on                      | To do |
| A05  | A real wording provider, named owner, no prompt kept | Four-language test set reviewed by a reader of each | To do |

## Mosque look

| Item | What it is                                                    | Check that proves it                                 | State |
| ---- | ------------------------------------------------------------- | ---------------------------------------------------- | ----- |
| L01  | Logo on the home page and hall screen, set by the site admin  | An SVG, a renamed file or one over 200 KB is refused | Built |
| L02  | Tiles on the mosque home for each service that is switched on | No gap in the tile grid for any number of tiles      | Built |
