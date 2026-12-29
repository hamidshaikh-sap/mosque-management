# 0009: Rooms, equipment, appointments and shared totals

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded.

## Rooms

- **A request holds the room at once.** The database refuses a second request for any part of that time, so nobody waits for an answer about a room that is already gone. One booking may begin as another ends.
- **The caretaker decides.** Whoever asked can also cancel. A caretaker may approve their own request: this is about sharing a hall, not about money or worship.
- **Closing a room cancels nothing.** The bookings inside stay, and the page marks each one until someone moves it. A person decides who moves. The mark is worked out from the closure each time, so it disappears when the room opens again.

## Equipment and repairs

- One item is with one person until it is back. Only the people who lend see the borrower.
- A report that says someone could be hurt goes to the top of the list. A report can also say that it keeps someone from getting in, which the monthly review counts separately.
- A report ends with one line about what was done. It cannot be changed afterwards.

## Appointments

- **A funeral is never an appointment.** The page shows the urgent number first, before any form or sign-in, and the platform has no such kind to choose.
- **Nobody is asked why they come.** There is no box for it, and a request that sends a reason is refused. A nikah appointment is a meeting. It does not register a marriage, and nobody uploads a document.
- One person holds one coming appointment of each kind, so nobody takes several while others find none. The office can still give a second one at the counter.
- When the office withdraws a time, the person stays on the list with their number until the time has passed, because someone must call them. The message is extra.

## Totals for the committee

- **A group of one to nine people is not given.** The total beside it is not given either, because it would show the missing number.
- Only a month that has ended has a review. Two reviews a day apart would show what one person did.
- The review counts what the mosque did: unanswered requests, barriers, faults that come back, and changes of access. It counts no prayer, ranks nobody and names nobody.
- It is worked out when someone opens it. Deleting a visitor's name after 90 days does not change it, because the time itself remembers that it was taken.

## Limits

- Comments and complaints are not collected by the platform. The page says so, and the committee adds them.
- Ten people is a working limit, not a legal one. Someone who knows that only one family came to an event can still guess. That is why the page asks for a second reader before the review is shared.
- The office may see one appointment and one booking of the same person. It does not see them side by side.

**Checked by:** `packages/domain/src/operations.test.ts`, `packages/db/test/facilities.test.ts`, `apps/api/test/operations.test.ts`, `apps/worker/test/community.test.ts` and `tests/e2e/operations.spec.ts`.

**Not checked:** a real office using it for a week, native readers of Arabic, Urdu and Bengali, and whether ten is the right limit for a very small congregation.
