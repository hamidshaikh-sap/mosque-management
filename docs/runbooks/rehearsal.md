# Rehearse on one machine

The release images run here with production settings and fictional data: two web copies, two API copies, a worker, a database, a load balancer and an email inbox that sends nothing out. You need Docker, `openssl` and Node.js 24.

## Start

```bash
pnpm install && pnpm build:packages
for t in web api worker migrate; do docker build --target $t -t mosque-$t:local .; done
cd tests/rehearsal
node run.ts up
```

| Command               | What it does                                                                   |
| --------------------- | ------------------------------------------------------------------------------ |
| `node run.ts smoke`   | Read-only checks of the public site, the staff site and the wall between them  |
| `node run.ts journey` | One person corrects a time, another approves it, and the public answer follows |
| `node run.ts drill`   | Loses one mosque's records, then the whole database, and brings both back      |
| `node run.ts load`    | Fifteen minutes at twice the forecast Friday. Shorter: `load -e DURATION=1m`   |
| `node run.ts down`    | Stops everything and deletes the fictional data                                |

The email inbox is at <http://127.0.0.1:8029>.

## The Friday forecast

No mosque has measured its visitors yet, so these numbers are a guess written down in `FORECAST` in [friday.js](../../tests/rehearsal/friday.js). Replace them with a real count from the pilot, then run the test again.

- 500 phones for each mosque open the page during the busiest ten minutes.
- Each keeps it open for two minutes and checks for changes every 30 seconds.
- Four in ten share the mosque's own internet address.
- Three hall screens for each mosque check all day.

The test runs twice that. It passes when each mosque has fewer than 1% errors and 95 of 100 API answers arrive within 500 ms.

To look for the limit instead: `load -e MODE=ceiling -e TOP=200 -e DURATION=3m`. This is not a pass or a fail. Write down what gave way first.

## Rehearse a rollback

Build the previous release under another tag, put only its programs in place, and keep the new database:

```bash
TAG=local APP_TAG=previous node run.ts apps
node run.ts smoke && node run.ts journey
```
