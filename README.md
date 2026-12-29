# UK Mosque Network

A platform for mosques in the UK. Its first job is to answer one question: **when is the next congregation here?**

Each mosque controls its own timetable, notices and access. Everyone shares one public directory.

> **Status:** in development, with fictional data only. No real mosque uses it. People still need to complete the checks in [docs/launch-checklist.md](docs/launch-checklist.md) before anyone relies on it.

## What it does

| Part              | What people get                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Public site       | Find a mosque, see the next congregation, plan a visit, print a dated timetable                                             |
| Hall display      | A read-only TV view that hides times it can no longer trust                                                                 |
| Staff workspace   | Prepare a timetable change, compare it, and have a second person approve it                                                 |
| Optional services | Registration, shifts, rooms, classes, private help and charity finance. All switched off until a mosque records an approval |

The platform never calculates an iqamah, an Eid date or a moon sighting. Every time comes from a source the mosque approved. It gives no religious rulings.

Events, booking, shifts, messages, rooms, equipment, repairs, appointments, children's classes, private help and charity finance are built. Nothing here has served a real mosque yet, and no real payment has been made. [The launch checklist](docs/launch-checklist.md) lists what people must do first.

## Run it locally

You need Node.js 24, Docker and pnpm (`corepack enable`).

```bash
pnpm install
pnpm setup:local
docker compose up -d --wait postgres mailpit
docker compose up -d keycloak
pnpm build:packages
pnpm db:bootstrap && pnpm db:migrate && pnpm db:seed
pnpm dev
```

- Public site: <http://localhost:3000>
- Staff workspace: <http://staff.localhost:3000>. Sign in as `edris` (editor), `rukhsana` (reviewer) or `sara` (site administrator). The password is `LOCAL_USER_PASSWORD` in your `.env`.
- Test email: <http://localhost:8025>

## Check it

```bash
pnpm check
```

This runs formatting, types, lint, module boundaries, contract drift, migration drift and every test that needs no browser. The database tests start their own PostgreSQL 18 in Docker.

```bash
pnpm test:e2e
```

This builds the site and drives it in a real browser, with a clock the test controls.

`pnpm test` runs both kinds of test, one after the other.

## Rehearse a release

`tests/rehearsal` runs the real release images on your machine, with two copies of each server, and puts them through a correction, a recovery drill and a Friday load. See [the rehearsal guide](docs/runbooks/rehearsal.md).

## Find your way around

| Folder               | Contents                                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`           | Public, staff, print and display pages (Next.js)                                                                                                         |
| `apps/api`           | HTTP API and access checks (NestJS)                                                                                                                      |
| `apps/worker`        | Background delivery, expiry and scheduled checks                                                                                                         |
| `packages/domain`    | Date, timetable, screen and permission rules with no dependencies on the rest                                                                            |
| `packages/contracts` | The API contract and its generated types                                                                                                                 |
| `packages/db`        | Migrations, row security and scoped transactions                                                                                                         |
| `infra`              | OpenTofu code for a UK host with two failure zones. Nobody has deployed it yet                                                                           |
| `tests`              | Browser tests and the release rehearsal                                                                                                                  |
| `docs`               | [Architecture](docs/architecture.md), [decisions](docs/decisions), [backlog](docs/backlog.md), [runbooks](docs/runbooks) and [templates](docs/templates) |

Read [CONTRIBUTING.md](CONTRIBUTING.md) before you change something. Report security problems as described in [SECURITY.md](SECURITY.md).

## Licence

The owner has not chosen a licence yet. Until then, nobody has permission to reuse this code.
