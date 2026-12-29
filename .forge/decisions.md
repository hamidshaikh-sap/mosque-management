# Decisions

Append-only — supersede an old choice with a NEW entry (`forge decide`), never an edit.

- **D-0001** (2026-12-29): Handwritten offline worker instead of Serwist — it keeps only pages a visitor saved and never caches /v1, so a library's rules would have to be switched off (docs/decisions/0007)
- **D-0002** (2026-12-29): The staff workspace is in English only and runs in the browser after sign-in — staff decide on exact words that an interpreter has not reviewed, and nothing about a session should be rendered or cached on the server
- **D-0003** (2026-12-29): Questions before a final step use the browser's own dialog element, not a component library — it keeps focus and Escape correct and adds no style tags that the security policy blocks
- **D-0004** (2026-12-29): The list of recorded actions is one shared type — an action without words for staff cannot compile
- **D-0005** (2026-12-29): Keep hosting secrets in Parameter Store and fetch the database certificates by checksum at build time — no value passes through code or state, and a changed certificate file stops the build
- **D-0006** (2026-12-29): One mosque is restored by a tool with a written rule per table, never by rewinding the database — access, queued messages and erased records must not come back
- **D-0007** (2026-12-29): The database decides a booking or a place in the queue when the row is added, and keeps the counts on the public copy of the date — one lock per date makes the last place go out once, and counter and online bookings cannot differ
- **D-0008** (2026-12-29): One reserve() function serves the counter and the website — two code paths for the same rule would drift, and people would hear different answers
- **D-0009** (2026-12-29): The worker looks at the current state every minute instead of queueing one job for each message — a withdrawn choice, a cancelled date or a passed time then needs no job to be found and stopped
- **D-0010** (2026-12-29): People choose messages per operator, subject and channel, and all are off at first — the operator is the one legally responsible, and silence is not consent
- **D-0011** (2026-12-29): The caretaker decides who gets a room and may approve their own request — it is about sharing a hall, and a request holds the room so nobody waits for one that is gone (docs/decisions/0009)
- **D-0012** (2026-12-29): Closing a room marks its bookings and cancels none — a person decides who moves, and the mark is worked out from the closure so it cannot go stale
- **D-0013** (2026-12-29): No funeral kind and no reason field exist for appointments — a family in need calls, and what is never asked cannot leak
- **D-0014** (2026-12-29): The monthly review is worked out on opening, only for months that ended, with groups of one to nine hidden together with their total — nothing about one person can be read or subtracted
- **D-0015** (2026-12-29): Guardian links are always listed even when the checker's name cannot be read — a hidden link is access nobody can end
- **D-0016** (2026-12-29): The private-help form switches off stored names and numbers (autocomplete off), against WCAG 1.3.5 — a browser that fills in also shows what was typed to whoever uses the phone next (docs/decisions/0011)
- **D-0017** (2026-12-29): The care lead sees the name on a request and never the number or notes — they must not give a case to a relative, and need nothing more
- **D-0018** (2026-12-29): A book is either test or real, and never changes — play money in a real book could never be taken out again (docs/decisions/0012)
- **D-0019** (2026-12-29): A site administrator sees in the Record who did what to money and when, never an amount or a donor — somebody outside the two money roles can see that the steps were taken (docs/decisions/0012)
- **D-0020** (2026-12-29): Nobody approves a bank statement that they matched, explained or marked ready — matching is the work that the second person checks (docs/decisions/0012)
- **D-0021** (2026-12-29): When nobody knows whether a gift was paid, the page says so and offers the lookup — a wrong 'nothing was paid' makes people pay twice
- **D-0022** (2026-12-29): A deposit that came back is booked back from the signed list of the later one, and nobody is asked about it — people who explained it counted the same gifts as new income (docs/decisions/0012)
- **D-0023** (2026-12-29): Migrations 0027 and 0029 leave older records alone, and each stricter rule holds for every record wherever no older one breaks it — a release must not stop on what the older rule allowed, and a restore has to bring such a record back
- **D-0024** (2026-12-29): The public demonstration runs from one extra image stage and a stand-in sign-in Worker whose method name 'demonstration' only its own API accepts — so the release programs and production rules stay unchanged and nobody can mistake it for real two-step sign-in
