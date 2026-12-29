# Release and roll back

**Do not release from Thursday noon until after Jumu'ah on Friday, on the day before Eid, or during the last ten nights of Ramadan.** Only a fix for wrong times or a security fault is an exception.

Two people do this together. One acts and one reads the steps.

## Release

1. The change is merged and every check on it is green.
2. Build the four images once and push them to the registry. Write down their digests (`sha256:…`).
3. **Staging first.** Put the digests in `staging.tfvars`. Run the migration, then apply:

   ```bash
   tofu -chdir=infra plan -var-file=staging.tfvars -out=staging.plan
   aws ecs run-task --cluster mosque-staging --task-definition mosque-staging-migrate \
     --launch-type FARGATE --network-configuration "$NETWORK"
   tofu -chdir=infra apply staging.plan
   ```

   `NETWORK` comes from `tofu output one_off`. Read the plan before you apply it. Stop if it wants to replace or destroy the database. Register the new `migrate` version first when the plan changes it: `tofu apply -target='aws_ecs_task_definition.program["migrate"]'`.

4. Check staging: `node tests/rehearsal/smoke.ts https://times.staging… https://staff.staging…`
5. Two people correct a time in staging and see it on a phone and a screen.
6. **Production** gets the same digests. Repeat steps 3 and 4 with the production files.
7. Switch a new service on for one mosque only after its approval is recorded in the staff workspace.

A program that never becomes healthy goes back to the previous version by itself.

## Roll back

Do this as soon as something is worse than before. Look for the cause afterwards.

1. If a service that can be switched off is at fault, switch it off for the mosque: staff workspace, **Services**.
2. Otherwise put the previous digests back and apply. **Leave the database as it is.** Migrations only add, so the previous programs keep working on it. A test refuses any other kind of migration.
   - A newer rule can still be stricter than an older program expects. With the money programs from before migration 0028, nobody can approve a correction. It waits, nothing is lost, and it goes through once the newer programs are back ([rehearsed](../evidence/2026-12-29-rehearsal.md#rollback)).
3. Run the smoke check, then correct and approve a time.
4. Repair data separately, reviewed by a second person.

## First set-up of an environment

1. Create the state bucket and the registry by hand. Apply `infra/` with the example settings filled in. The programs cannot start yet, because their secrets are empty.
2. Add the certificate records from `tofu output certificate_records` at the domain host.
3. Fill in each secret in the console, under Parameter Store. Make four different random passwords. Every database address ends in `?sslmode=verify-full`. `RESTORE_COPY_URL` holds the word `none`.
4. Run the `administer` task with the command `node dist/cli.js bootstrap`, then the `migrate` task.
5. Set `DATABASE_ADMIN_URL` to `none`. Point both names at `tofu output address`.
6. At the email provider, sign outgoing mail with DKIM and include the `List-Unsubscribe` and `List-Unsubscribe-Post` headers in the signature. Mail programs offer their one-press stop button only then.
7. For notifications on phones, make one pair of keys with `web-push generate-vapid-keys`. Put the public key and a contact address in `push` and the private key in `PUSH_PRIVATE_KEY`. Keep the pair: with a new one, everybody has to switch notifications on again.
8. Leave `payments` empty until a charity's trustees have signed off its payment account, funds and wording ([decision 0012](../decisions/0012-money-in-and-out.md)). Then, for each account at the payment company:
   - Make a **restricted** key that may write Checkout Sessions and read Balance, Payouts, Charges, Refunds, Disputes and Events. The programs refuse a full key, because it could send money out.
   - Add a webhook to `https://<public host>/v1/payments/<acct_…>/events` for the events listed in `packages/payments/src/facts.ts`, and copy its signing secret.
   - Keep payouts **automatic**. The company cannot say what is inside a payout that somebody asks for by hand.
   - Put both into `PAYMENTS` as one JSON object, `{"acct_…":{"key":"…","webhook":"…"}}`.
   - Try payments first in a separate environment with its own database, such as staging, with `payments = { mode = "test" }`. Give, refund and wait for one deposit there. Production uses `live` only, because a book never changes from test to real.
   - Every charity record that existed before migration 0027 counts as test mode. That is right, because no real payment was ever made.
   - Migration 0027 was changed once after it was merged, before any mosque used it. A backup from before 0027 cannot be restored into a database that ran its first version. Such a database can only be a test one: make it new.
9. Run the smoke check. **Never run `seed`**: it is fictional, and production refuses it.

Moving to another host later needs the same three things: the images, the settings, and a database restored from `pg_dump`.
