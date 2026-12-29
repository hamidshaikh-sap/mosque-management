# 0010: Children, guardians and classes

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded, with the safeguarding lead's sign-off.

## Who can see a child

| Person                    | What they see                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| Safeguarding lead         | Classes, children, guardians and every note at their own mosque                                    |
| Teacher                   | Children in the classes given to them, from the first day to the last day of that assignment       |
| Linked parent or guardian | Their own child: classes, coming lessons, attendance, and the notes written for guardians          |
| Everyone else             | Nothing. This includes site administrators, operators, network administrators and other volunteers |

- **The database decides, on every request.** Ending a link, an assignment or a place in a class closes the records on the next request. Nothing has to be sent or cleared first.
- **There is no list of children.** The lead opens a class to find its children. No search, export or public page names a child, and the lead's page says so.
- **Children have no account.** Nobody can send a child a message, and no photograph is kept.

## Linking a guardian

1. The parent signs in and gets a code of six characters. It lasts a day and opens nothing by itself.
2. The lead meets them in person, looks at a paper about the child, and enters the code.
3. The lead records what kind of paper it was. No copy and no number from it is kept.

- A link lasts a year at most. Then someone looks at the paper again, and the renewal is a new record beside the old one.
- Nobody can check their own papers. A lead who is also a parent needs a second lead.
- A guardian is not told who else is linked or who may collect the child. In some families that would put someone at risk.
- **A link is always listed, also when the checker's name cannot be shown.** A hidden link would be access that nobody could end.

## Teaching

- A teacher can open the register from one hour before the lesson, and correct it later.
- A child who moves to another class leaves the old teacher at once. The new teacher starts without the old notes.
- Each note says who can read it, and the writer has to choose. A note for staff never reaches a guardian here. The page also tells the writer that a parent can ask the mosque for a copy of what is recorded about their child.
- The page asks teachers not to write a safeguarding concern in a note. It tells them to call the lead, or 999 in an emergency.
- Notes are not marks. The platform ranks no child and scores no worship.

## Limits

- **Guardians get no message** when a lesson is cancelled. They see it when they look. The office still has to call.
- Collection is a line of text that the teacher reads. The platform does not check who stands at the door.
- One year after leaving is a working period for keeping records. The operator has to confirm it.
- The rules for safeguarding differ between England, Wales, Scotland and Northern Ireland. The platform applies none of them by itself.

**Checked by:** `packages/domain/src/education.test.ts`, `packages/db/test/education.test.ts`, `apps/api/test/education.test.ts` and `tests/e2e/education.spec.ts`.

**Not checked:** a safeguarding lead's review, a real class using it for a term, and native readers of Arabic, Urdu and Bengali.
