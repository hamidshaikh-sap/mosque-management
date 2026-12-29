# Contributing

## Rules that do not bend

1. **Fictional data only.** Never commit a real member, case, donor, child or timetable record, a secret or a key.
2. **No guessed worship times.** Show "not confirmed" when a source does not give a time.
3. **Two people publish.** The author of a timetable, notice or payment entry cannot approve it.
4. **One site per action.** Every write names one mosque. A right at one mosque gives nothing at another.
5. **Tests are never weakened to pass.** Fix the cause.

## How to make a change

1. Pick an item from [docs/backlog.md](docs/backlog.md).
2. If the choice is hard to reverse, copy the [decision template](docs/templates/decision.md) first.
3. Write the failing test, including the case that must be refused.
4. Make the smallest change that passes. Run `pnpm check`.
5. Open a pull request and fill in its checklist.

Commit messages follow `type(scope): description`, such as `fix(worship): refuse a missing hour`.

## Database changes

Edit `packages/db/src/schema`, then run `pnpm --filter @mosque/db generate`. Read the SQL before you commit it. Every table with `mosque_id` needs `app.protect_site(...)`; a test fails if you forget. Add columns first and drop old ones in a later release.
