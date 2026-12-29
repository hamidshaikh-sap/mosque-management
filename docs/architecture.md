# Architecture

One TypeScript codebase: a web app, an API, a worker and a PostgreSQL 18 database.

```
Phone, TV, print ─┐
                  ├─ Next.js (public host, staff host) ── /v1 ── NestJS API ── PostgreSQL 18
Staff browser ────┘                                         │                      │
                                     OpenID Connect provider┘      Worker ─────────┘── email, push
```

## Access

**One tenant per operator, one site per mosque.** Every scoped row carries both `org_id` and `mosque_id`, joined by composite foreign keys.

A request passes four checks. The first two decide who may act. The last two stop a mistaken query from reaching another site. They do not stop an attacker who already controls the API process ([decision 0006](decisions/0006-limits-of-row-security.md)).

| Check                                                                           | Where                                                     |
| ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Live session, right host, second factor for staff                               | `Database.authenticate` in `packages/db/src/scoped-tx.ts` |
| A current grant for this exact site and permission, read again on every request | `isAllowed` in `packages/domain/src/grants.ts`            |
| Transaction-local context, so a reused connection carries nothing over          | `setContext` in `packages/db/src/scoped-tx.ts`            |
| Forced row security under roles that do not own the tables                      | `packages/db/migrations`                                  |

A write also holds its site and grant until it commits. A suspension or removal already under way finishes first and stops the write. A later one waits, then stops the next request.

**Who removes whom.** Each level appoints and removes only the level below: network, operator administrators, site administrators, everyone else. An invitation works only while its sender still has that right, and only at a site that is not suspended.

| Database role   | May do                                                |
| --------------- | ----------------------------------------------------- |
| `mosque_owner`  | Run migrations. Never used by the running application |
| `mosque_api`    | Work inside one proved scope                          |
| `mosque_worker` | Relay queued work, then act inside one site           |
| `mosque_public` | Read the `pub` schema, and what the giving page shows |

## One owner for each write

Each module has its own database schema and is the only code that writes there. `pnpm check:boundaries` fails the build if a module imports another module's tables.

| Module        | Schema                 | Records                                                               |
| ------------- | ---------------------- | --------------------------------------------------------------------- |
| Registry      | `registry`, `identity` | operators, mosques, grants, invitations, sessions                     |
| Worship       | `worship`              | drafts, day heads, revisions, slots                                   |
| Content       | `content`              | notices, translations, events                                         |
| Participation | `participation`        | registrations, waiting list, shifts, consent                          |
| Facilities    | `facilities`           | rooms, bookings, equipment, maintenance, appointments                 |
| Education     | `education`            | guardian links, classes, lessons, attendance, progress                |
| Care          | `care`                 | callback requests, cases, assignments, reviews                        |
| Finance       | `finance`              | funds, campaigns, gifts, signed messages, journal, claims, statements |
| Operations    | `ops`                  | audit, outbox, deliveries, idempotency keys                           |
| Public views  | `pub`                  | approved copies for the public role                                   |

## Money

`packages/payments` is the only code that speaks to the payment company. It can open and close a payment page and read what happened, and nothing else. The API stores what the company signed. The worker writes the book from it (`apps/worker/src/money.ts`), one mosque at a time, under a lock that approvals and restores take as well. Messages arrive at `/v1/payments/{account}/events` on the public address, because the API answers on no other. A book is either real or a rehearsal: each charity record says whether it was made in test mode, and the database does not mix the two. See [decision 0012](decisions/0012-money-in-and-out.md).

## Publishing a day

One transaction does all of this, or none of it:

1. Check the session, second factor and grant, then hold the grant.
2. Return the stored answer if this idempotency key already ran.
3. Lock the day head, creating it for a first publication.
4. Compare `If-Match` with the live revision. A stale value returns 412.
5. Check the draft's site, status, base revision and author.
6. Write the revision, slots, head, public copy, audit row, outbox row and stored answer.

## Publishing a notice

A notice is written in English, then translated. Each language is approved separately, at the exact version the approver read, by someone who wrote none of it. A translation waits for the approved English it was written from. Approved words never change: take the notice down and write a new one. Either content role can take a notice down alone, because speed matters more there.

## Booking a place

The database decides, one request at a time for each date, and keeps the counts on the public copy of the date. The worker looks at the current state every minute, moves offers along the waiting list and sends the messages people chose. Nothing about a message is stored ahead of time, so there is nothing to call back ([decision 0008](decisions/0008-bookings-shifts-and-messages.md)).

## Sharing a room

An exclusion rule in the database refuses two bookings of one room that overlap, and a request counts as a booking until someone answers it. A closed room takes no new booking and keeps those it had. The monthly review reads counts, hides every group of one to nine people, and is never stored ([decision 0009](decisions/0009-rooms-appointments-and-totals.md)).

## Opening a child's record

The database asks for a live reason on each request: a teaching assignment for that class, or a guardian link to that child, that has neither ended nor run out. No role opens every child by itself except the safeguarding lead of that mosque. The worker can erase a child's record a year after they leave, and can read nothing else there ([decision 0010](decisions/0010-children-guardians-and-classes.md)).

## Asking for private help

A person without an account holds a reference, and the database opens the one request with its fingerprint. At the mosque a role alone opens no case. A volunteer needs the case, a reviewer needs the review, and both lose it when they finish. The page is never stored, cached or kept for offline use. Emails to staff say only that something waits ([decision 0011](decisions/0011-asking-for-private-help.md)).

## Public answers

Public pages carry an `ETag` made from the answer itself and `Cache-Control: public, no-cache`: a cache may keep a copy but must ask before each use, so a correction is never hidden. Directory answers move with the clock and can hold a searched district, so they are not stored. A withdrawn day or an expired source answers 410, a day nobody approved answers 404, and neither is stored.

## Screens

The rules live in `packages/domain/src/freshness.ts` and are the same for phones and TVs: check every 30 seconds, stop saying "current" after 60 seconds without a successful check, and hide times at the earliest of local midnight, source expiry or six hours. If the device clock cannot be trusted, hide them.

## Running it

Four images come from one [Dockerfile](../Dockerfile): web, API, worker and a database tool. A fifth holds all three programs for a [public demonstration](runbooks/demonstration.md) with invented data. They run as an ordinary user, write nothing to disk, and get every setting from outside. Staging and production run the same digests.

```
Visitor ── load balancer ── web ×2 ── API ×2 ── PostgreSQL 18 + standby
                                       worker ×2 ┘
```

- [infra](../infra) describes this for Amazon's London region, with one copy of each program in each of two zones. It is code only. Any host that runs containers and PostgreSQL 18 will do.
- The API and the worker refuse to start in production unless the database connection is encrypted and the server's certificate is checked.
- **Database changes only add.** During a release, and after a rollback, the older programs use the same database. A test refuses a migration that takes something away.
- A single mosque can be restored from an isolated copy without touching the others. [restore.ts](../packages/db/src/restore.ts) states for each table what may come back. Access, queued messages and erased records do not.

[Runbooks](runbooks) say who does what. [Evidence](evidence) records what was measured, and what was not.

## Leaving things out on purpose

No Redis, Kafka, Kubernetes, native app, public chat or AI. Add one only when a measurement shows the need and a named person will run it.
