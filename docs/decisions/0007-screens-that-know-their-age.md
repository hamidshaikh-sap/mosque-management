# 0007: Screens that know their own age

**Status:** accepted, 29 December 2026

A wrong prayer time is worse than no time. So every public screen follows one set of rules, in `packages/domain/src/freshness.ts`, whether it is a phone, a hall display or a saved page.

| Situation                                                 | What the screen does                                            |
| --------------------------------------------------------- | --------------------------------------------------------------- |
| Checked within 60 seconds                                 | Says "Current" and the time of the check                        |
| Older than 60 seconds                                     | Shows the times with the time of the last check                 |
| Local midnight, source ended, six hours, or a wrong clock | Hides the times and gives the office number                     |
| The server says withdrawn or no longer listed             | Clears the times at once                                        |
| An old answer said "not approved"                         | Says it is waiting. It does not repeat the old answer as a fact |

**Choices**

- **A small handwritten offline worker, not a library.** It keeps only pages a visitor saved, plus a hall screen's own page. It never touches `/v1`, so no cached time can look fresh. A library would have added caching rules that we would then have to switch off.
- **Ordinary links between public pages.** Each opens a full page, so a kept page and a live page behave the same way. It costs a few milliseconds per page.
- **Nothing is stored until somebody asks.** There is no worker, storage or cookie on a first visit. Language and text size each set one cookie when pressed. Removing the last saved mosque removes everything.
- **The hall screen shrinks its text before it loses a line.** Nobody can scroll a screen on a wall. The two large clocks keep their size.
- **A full postcode is cut to its district on the device,** before the search is sent.
- **All times use one typeface.** Lora has digits of equal width and a plain zero. We tried a typewriter face and dropped it: its crossed zero can look like an eight across a hall.

**Checked by:** `tests/e2e`, which runs the real site, API and PostgreSQL with a clock the test controls.

**Not checked yet:** a real television at hall distance, real screen reader users, and native readers of Arabic, Urdu and Bengali. See the [launch checklist](../launch-checklist.md).
