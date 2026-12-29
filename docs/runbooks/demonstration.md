# Show a public demonstration

Three free or cheap services run the release programs for a few days with invented mosques, people and times. Use it to show the platform, never to serve a mosque. Every page, the hall screen and the printed sheet say so, and search engines are asked to stay away.

| Part                                                  | Where             | File                                                                 |
| ----------------------------------------------------- | ----------------- | -------------------------------------------------------------------- |
| Public site, hall screen, staff site, API and worker  | Vercel, London    | [vercel.json](../../vercel.json)                                     |
| Sign-in page where a visitor picks an invented person | Cloudflare Worker | [sign-in.ts](../../tests/demonstration/sign-in.ts)                   |
| PostgreSQL                                            | Neon, London      | [Claimable Neon](https://neon.com/docs/reference/claimable-postgres) |

## What differs from a real service

- **Sign-in proves nothing.** Anyone with the access code can be anyone on the list. The page says `demonstration` as its method, and only an API with `OIDC_MFA_AMR=demonstration` accepts that. Never give a real service this setting.
- **No message leaves.** The worker's mail stops in an inbox inside its container, which nobody can open. An invitation by email therefore never arrives.
- **Giving, classes for children and private help are off**, because strangers can open the site. Do not switch them on there.
- **Nothing is kept.** An unclaimed Neon project deletes itself after 72 hours. No backup, no alarms.
- A one-minute sign-in code is not remembered, so it could be used twice within that minute by somebody who also holds the client secret.

## Start

1. Create the database in `aws-eu-west-2`. Use the direct address, without `-pooler`. Make the four logins, then `bootstrap`, `migrate` and `seed` with `OIDC_ISSUER` set to the sign-in address. Run `node tests/demonstration/fill.ts` with `DATABASE_ADMIN_URL` pointing at the application's database.
2. Deploy the sign-in page from `tests/demonstration` with `wrangler deploy --secrets-file`. The file holds the six values named in `Env` in [sign-in.ts](../../tests/demonstration/sign-in.ts). Keep it outside Git.
3. Create a Vercel project from the top folder of this repository, with two addresses. Set the production variables below, then deploy to production. Vercel starts the worker only there.

| Setting                                                             | Value                                                                        |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `PUBLIC_ORIGIN`, `STAFF_ORIGIN`                                     | The two addresses                                                            |
| `DATABASE_API_URL`, `DATABASE_PUBLIC_URL`, `DATABASE_WORKER_URL`    | The direct address, ending in `?sslmode=verify-full`                         |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`               | The sign-in page and its two values                                          |
| `OIDC_MFA_AMR`                                                      | `demonstration`                                                              |
| `DEMONSTRATION`                                                     | `true`                                                                       |
| `API_INTERNAL_URL`, `TRUST_PROXY`, `PORT`, `MAIL_FROM`, `LOG_LEVEL` | `http://127.0.0.1:4000`, `127.0.0.1`, `3000`, `no-reply@example.org`, `warn` |

4. Run `node tests/rehearsal/smoke.ts <public address> <staff address>`.

Vercel may show its own “Security Checkpoint” to a browser that a program drives. Test with `smoke.ts` and look at the pages yourself.

Pushes to Git deploy nothing. Each change needs a new deployment by hand.

## End

Delete the Vercel project first, because its worker costs money while it waits. Then delete the Cloudflare Worker and the Neon project. Check the next day that no new charge appears.
