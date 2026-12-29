# 0008: Bookings, shifts and messages

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded.

## Bookings

- **The database decides who gets a place.** It locks the date, looks at the counts, and answers with a booking or a place in the queue. Fifty people who ask at the same moment get one booking for the last place.
- **The counter and the website use the same function**, so the office cannot jump the queue by accident and people hear one answer.
- **Asking twice gives the same booking.** One person has one booking for a date.

**The waiting-list policy, shown on every page where people book:**

1. A booking can be cancelled at any time before the start.
2. Free places go to the queue in the order people joined. A newcomer never passes them.
3. A group that is too large for the free places is passed over and keeps its position.
4. A free place is held for the time the event states, two hours unless changed. The night from 21:00 to 08:00 does not count. Then it goes to the next person.

## Shifts

A person asks, a coordinator confirms. The database refuses two shifts at the same time for one person, at all mosques together. Someone can step back without giving a reason. The coordinator then sees a gap, not a name, and can ask everyone who chose to hear about gaps. Nobody sees a list of phone numbers.

## Messages

- **Everything is off until a person switches it on**, separately for each operator, subject and channel. Each email can be stopped with one press and no sign-in.
- **Nothing is queued.** Every minute the worker reads the current state and sends what is due now. Just before each message it reads the choice, the event and the clock again. A cancelled event therefore sends no reminder.
- **The subject line and the notification on a locked phone name no event and no person.** The details are behind a sign-in.
- **Nothing leaves between 21:00 and 08:00**, not even a cancellation. The public page shows a cancellation at once.
- An email whose result is unknown is not sent again, as in [decision 0003](0003-outbox-and-jobs.md).

## Limits

- Messages are written in English only.
- A choice to stop that arrives in the same instant as a message leaves cannot call it back.
- A place given up at 22:00 for an event at 09:00 is offered at 22:00 and announced at 08:00. The next person may have little time.

**Checked by:** `packages/db/test/participation.test.ts`, `apps/api/test/community.test.ts`, `apps/worker/test/community.test.ts` and `tests/e2e/community.spec.ts`.

**Not checked:** a real email provider, a real phone, and native readers of Arabic, Urdu and Bengali.
