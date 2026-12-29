# Security

## Report a problem

Use **Report a vulnerability** on this repository's Security tab. Do not open a public issue. Leave out real personal data; describe the steps with made-up records.

## What we treat as most serious

1. One mosque, person or guardian seeing another's data.
2. Someone publishing a time or notice without the required second person.
3. Access that continues after it was removed.
4. Case, child or donor details in logs, messages, caches or exports.

## How it is protected

See [access control](docs/architecture.md#access) and the tests in `packages/db/test` and `apps/api/test`. The code has not had an independent penetration test. That is an open item in the [launch checklist](docs/launch-checklist.md).
