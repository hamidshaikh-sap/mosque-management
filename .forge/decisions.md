# Decisions

Append-only — supersede an old choice with a NEW entry (`forge decide`), never an edit.

- **D-0001** (2026-12-29): Handwritten offline worker instead of Serwist — it keeps only pages a visitor saved and never caches /v1, so a library's rules would have to be switched off (docs/decisions/0007)
- **D-0002** (2026-12-29): The staff workspace is in English only and runs in the browser after sign-in — staff decide on exact words that an interpreter has not reviewed, and nothing about a session should be rendered or cached on the server
- **D-0003** (2026-12-29): Questions before a final step use the browser's own dialog element, not a component library — it keeps focus and Escape correct and adds no style tags that the security policy blocks
- **D-0004** (2026-12-29): The list of recorded actions is one shared type — an action without words for staff cannot compile
- **D-0005** (2026-12-29): Keep hosting secrets in Parameter Store and fetch the database certificates by checksum at build time — no value passes through code or state, and a changed certificate file stops the build
- **D-0006** (2026-12-29): One mosque is restored by a tool with a written rule per table, never by rewinding the database — access, queued messages and erased records must not come back
- **D-0007** (2026-12-29): The database decides a booking or a place in the queue when the row is added, and keeps the counts on the public copy of the date — one lock per date makes the last place go out once, and counter and online bookings cannot differ
