# Rehearsal on one development machine, 29 December 2026

**What this proves:** the release images work together, survive two kinds of data loss, and can be rolled back. **What it does not prove:** speed, failover or recovery time on real hosting. Everything ran on one machine with 4 processors and 15 GB of memory, with fictional data for three mosques. Nobody but the developer was present, so it does not replace a [rehearsal record](../templates/rehearsal-record.md).

Repeat it with [the rehearsal guide](../runbooks/rehearsal.md).

## Faults found and fixed

| Fault                                                                                       | What people would have seen                                           |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The web server closed idle connections after 6 seconds, sooner than a load balancer expects | Now and then an error page or a missing file, for no visible reason   |
| Signing in while the identity provider is down answered with error 500                      | Staff now read that the service is down and what to do meanwhile      |
| The set-up script needed a full superuser, which a hosted database does not give            | The first real installation would have stopped                        |
| Nothing made production encrypt its database connection                                     | Production programs now refuse to start without a checked certificate |

## Friday load

Twice the forecast for 15 minutes, with a correction published halfway. The [forecast](../runbooks/rehearsal.md#the-friday-forecast) is a guess, not a count.

| Mosque  | Requests | Errors | 95 of 100 API answers within | 95 of 100 pages within | Target               |
| ------- | -------- | ------ | ---------------------------- | ---------------------- | -------------------- |
| North   | 49,553   | 0      | 13 ms                        | 39 ms                  | under 1%, API 500 ms |
| Central | 48,894   | 0      | 13 ms                        | 39 ms                  | under 1%, API 500 ms |

- This run came before the database connections were encrypted. A one-minute load with encryption had 0 errors in 4,985 requests, and it runs again on every change in CI.
- The third mosque has no times in the fictional data, so these two carried the load of three.
- The load generator shared the machine, and unit tests ran beside it for some minutes. Both make the result slower, not faster.

**What gives way first:** drawing pages in the web servers. With requests climbing towards 200 pages a second, both web copies used a whole processor each and pages slowed to 4 seconds at about 90 a second. Nothing failed. The API and the database still had room. Twice the forecast needs 5 pages a second. If a real Friday comes close to the limit, add a web copy first.

## Recovery

| Drill                                                       | Result                                                                              |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| One mosque lost its public times and a day of history       | Same answers as before after 9 seconds. The other mosque did not change             |
| The whole database was dropped and came back from a backup  | Service back after 27 seconds. Everyone had to sign in again. No message twice      |
| The same, without the step that settles a restored database | A message **was** sent twice. So the check works, and the step must not be left out |

These times are for a very small database. They say nothing about the target of 15 minutes and four hours, which needs the real host's continuous backups.

## Rollback

The web and API programs of commit `60b0e4d` ran on the newer database (two migrations later). All 12 smoke checks passed and two people corrected a time. Then the current programs came back and passed the same checks.

A second rollback used the first version of the money service, commit `1eaad86`, on the database of commit `3346a66`. The smoke checks passed and two people corrected a time. Two people also worked with a fictional money book:

| Programs                    | Lists and a payment out | Approving a correction                        | Book balances |
| --------------------------- | ----------------------- | --------------------------------------------- | ------------- |
| Current                     | Work                    | Works                                         | Yes           |
| Older, after the rollback   | Work                    | Refused, and the message is about a payment   | Yes           |
| Current, brought back again | Work                    | Works, also for the one that had been waiting | Yes           |

No message from the payment company was tried on the older programs.

## Not done

- Nothing was deployed. The [infrastructure code](../../infra) is checked for form only, and prices are not known.
- No zone or database failover, no real identity provider, no real mail service.
- No Friday with people, real screens or real phones.
