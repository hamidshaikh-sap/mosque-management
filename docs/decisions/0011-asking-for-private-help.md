# 0011: Asking for private help

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded, with staffed hours and an appeal reviewer.

## What this produces

A person can ask for a call without an account and without writing why. One named volunteer calls them. If the person disagrees with the answer, somebody else looks at it again.

| Gate | It passes when                                                                                                                                                                                        |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W01  | The form asks for a first name, a number, a language, who should call, and a safe time. It has no box for a reason, and the server refuses one                                                        |
| W02  | Only the volunteer who has the case can read its notes and number. Site administrators, operators, the network and the care lead cannot                                                               |
| W03  | The reviewer never had the case. The database refuses anyone who did                                                                                                                                  |
| All  | No name, number, reference or note reaches a log, an email or the record of staff actions. No form is open without a lead, a volunteer who is somebody else, and a reviewer who is not that volunteer |

## Who can see what

| Person                       | Name | Number and notes                      | Decision                                                         |
| ---------------------------- | ---- | ------------------------------------- | ---------------------------------------------------------------- |
| The person who asked         | No   | No. The page says only how far it is  | That one was made, and that they should call if nobody told them |
| Care lead                    | Yes  | No                                    | That one was made, and whether the person was told               |
| Volunteer with the case      | Yes  | Yes, until it is decided or passed on | Yes, while they have it                                          |
| Reviewer who took the review | Yes  | Yes, until the review is finished     | Yes, until then                                                  |
| Everyone else                | No   | No                                    | No                                                               |

- **The lead sees the name** because they must not give a case to a relative or a friend of the family. They do not see the number, because they do not need it.
- **Somebody who called is the exception.** The lead writes the number down for them, and so knows it.
- **No lead gives a case to themselves.** One person can hold two roles in a small mosque. Another lead has to give them the case, and the record of staff actions names who gave it to whom.
- **One volunteer at a time.** Giving the case to somebody else closes it for the first one on their next request. A page that is still open looks again every minute, and then shows nothing but the refusal.
- **An unused page hides itself** after ten minutes and stops asking the service, so the sign-in ends as usual. What was typed stays until then. The name of the person never becomes the title of a browser tab, because the browser's history keeps titles.

## The person who asks

- **Phone first.** The page opens with 999, the mosque's own number and its hours. The form is the second choice.
- **No account.** An account would leave an address and a list of past requests on a device that may be shared.
- **A reference of twelve characters** is the only key. It is shown once, stored only as a fingerprint, and never placed in an address, so it stays out of the browser's history.
- **Nobody leaves a voice message** and nobody sends a text or an email. Somebody else may be holding the phone.
- **Calls belong in the times the person chose.** The volunteer's page says "Do not call now" outside them. It follows the clock of the service. When it could not check for three minutes, it hides the number instead of guessing.
- **"I no longer need a call"** erases the name, the number and the notes at once, also while a review waits.
- **The number is shown once more after sending,** because a wrong one means that the call never comes. "I have written it down" takes it off the screen.
- **A quick way out** replaces the page with a weather page, and going back does not return to it. The browser's history still holds the page, and the page says so.
- **Nothing is left on the device.** No store, no offline copy, no cached page and no suggestions from what was typed. The address of the page is not passed on to the next site.
- **An honest time.** The page says by when the mosque aims to call, counted in days when somebody is there. When that time passes, the page says so and gives the number again, and the volunteer and the lead are told once a day.

## The answer and the review

1. The volunteer records an outcome and the reason, and whether they told the person. That closes the case for them. The database wants a conversation first. Only "nobody could be reached" goes without one, after calls on three safe days. Three lines written on one day count once.
2. Somebody has to tell the person the answer. A case where they were spoken to closes only when the volunteer says that they were told, or after calls on three safe days. Otherwise the lead sees "They have not been told the answer", and the person's own page asks them to call.
3. For 28 days the person can ask for a review with the reference, or by phone.
4. Someone who never had the case, and did not write the review down, takes it, reads it, and either lets the answer stand or asks for a fresh look.
5. A fresh look goes back to the care lead. It needs a new conversation, and its answer can be reviewed as well.

**A call that nobody answers only moves the promise** to the next safe day. The alarm stays on until somebody has spoken to the person, and starts again when an answer takes longer than seven days after that. Giving the case to somebody else starts the count again for the new volunteer.

A volunteer who knows the family can give the case back. A reviewer can take a review over when the first one is away. The lead can take a request back when the person phones to say so.

The next volunteer reads why a reviewer asked for a fresh look, because they have to act on it. Reviewers aim to finish within 7 days and are reminded once a day after that. When every reviewer had the case, the lead and the site administrators are told that nobody can take it. When people wait and no lead is left, the site administrators are told.

## Emergency numbers

The page shows only numbers that work in the whole United Kingdom, copied from their own pages on 29 December 2026:

- 999, and 55 for a mobile caller who cannot speak: [GOV.UK](https://www.gov.uk/guidance/domestic-abuse-how-to-get-help). The same page lists a domestic abuse helpline for each nation, so the platform links to it.
- Samaritans, 116 123, day and night: [Samaritans](https://www.samaritans.org/how-we-can-help/contact-samaritan/)
- Childline, 0800 1111, day and night: [Childline](https://www.childline.org.uk/get-support/contacting-childline/)

NHS 111 is left out, because I found no official page that covers all four nations. The launch checklist asks for a yearly check of these numbers.

## What we chose against a rule

WCAG 2.2 asks forms to offer a stored name and phone number (1.3.5, level AA). This form switches that off on purpose. A browser that fills in a name also remembers what was typed, and shows it to whoever uses the phone next. The cost is that some people have to type two short fields. Someone who tests with disabled people should confirm this before the service opens.

## Limits

- A reference that is lost cannot be shown again. The person has to call.
- At most 100 forms wait at one mosque. More would mean invented requests or too few people, so the page then shows only the number to ring.
- One address can send 20 new forms in an hour, and look something up 30 times in a minute. A whole mosque behind one address could reach that. The page then gives the number to ring. Someone with many addresses can still fill the 100 places. The lead can take many requests back together.
- These limits count inside one running copy of the API. With two copies, twice as many get through.
- A lead gets at most 5 emails an hour about new requests, so that a flood does not fill the inbox. The page always shows all of them.
- Hours of less than one hour are refused, because nobody could choose a safe time in them.
- A person with full access to the database could read a case. Limit who has that access, and record its use.
- The platform cannot know that a volunteer called at a safe time. It only says so clearly.
- Switching the service off also closes the page where people follow their request. A site administrator is told how many people wait, and has to say yes a second time.
- A request that nobody ever finished is deleted one year after the call it was promised. By then the lead has been told every day.
- One year after the end is a working period for keeping a case, and 28 days for asking for a review. The operator has to confirm both.
- The platform gives no advice, religious ruling or decision about who deserves help.
