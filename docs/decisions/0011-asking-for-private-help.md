# 0011: Asking for private help

**Status:** accepted, 29 December 2026. The service is switched off at every mosque until its approval is recorded, with staffed hours and an appeal reviewer.

## What this produces

A person can ask for a call without an account and without writing why. One named volunteer calls them. If the person disagrees with the answer, somebody else looks at it again.

| Gate | It passes when                                                                                                                                                  |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W01  | The form asks for a first name, a number, a language, who should call, and a safe time. It has no box for a reason, and the server refuses one                  |
| W02  | Only the volunteer who has the case can read its notes and number. Site administrators, operators, the network and the care lead cannot                         |
| W03  | The reviewer never had the case. The database refuses anyone who did                                                                                            |
| All  | No name, number, reference or note reaches a log, an email or the record of staff actions. No form is open unless a lead, a volunteer and a second person exist |

## Who can see what

| Person                       | Name | Number and notes                      | Decision                |
| ---------------------------- | ---- | ------------------------------------- | ----------------------- |
| The person who asked         | No   | No. The page says only how far it is  | That one was made       |
| Care lead                    | Yes  | No                                    | That one was made       |
| Volunteer with the case      | Yes  | Yes, until it is decided or passed on | Yes, while they have it |
| Reviewer who took the review | Yes  | Yes, until the review is finished     | Yes, until then         |
| Everyone else                | No   | No                                    | No                      |

- **The lead sees the name** because they must not give a case to a relative or a friend of the family. They do not see the number, because they do not need it.
- **One volunteer at a time.** Giving the case to somebody else closes it for the first one on their next request.

## The person who asks

- **Phone first.** The page opens with 999, the mosque's own number and its hours. The form is the second choice.
- **No account.** An account would leave an address and a list of past requests on a device that may be shared.
- **A reference of twelve characters** is the only key. It is shown once, stored only as a fingerprint, and never placed in an address, so it stays out of the browser's history.
- **Nobody leaves a voice message** and nobody sends a text or an email. Somebody else may be holding the phone.
- **Calls happen only in the times the person chose.** The volunteer's page says "Do not call now" outside them.
- **"I no longer need a call"** erases the name and number at once.
- **A quick way out** replaces the page with a weather page, and going back does not return to it. The browser's history still holds the page, and the page says so.
- **Nothing is left on the device.** No store, no offline copy, no cached page and no suggestions from what was typed. The address of the page is not passed on to the next site.
- **An honest time.** The page says by when the mosque aims to call, counted in days when somebody is there. When that time passes, the page says so and gives the number again, and the lead is told once a day.

## The answer and the review

1. The volunteer records an outcome and the reason, and whether they told the person. That closes the case for them. The database wants a conversation first, or three calls that nobody answered.
2. For 28 days the person can ask for a review with the reference, or by phone.
3. Someone who never had the case takes the review, reads it, and either lets the answer stand or asks for a fresh look.
4. A fresh look goes back to the care lead. It needs a new conversation, and its answer can be reviewed as well.

A volunteer who knows the family can give the case back. A reviewer can take a review over when the first one is away. The lead can take a request back when the person phones to say so.

The next volunteer reads why a reviewer asked for a fresh look, because they have to act on it. Reviewers aim to finish within 7 days and are reminded once a day after that.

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
- One address can send 30 forms and look-ups in a minute. A whole mosque behind one address could reach that, and then waits a minute.
- A lead gets at most 5 emails an hour about new requests, so that a flood does not fill the inbox. The page always shows all of them.
- Hours of less than one hour are refused, because nobody could choose a safe time in them.
- A person with full access to the database could read a case. Limit who has that access, and record its use.
- The platform cannot know that a volunteer called at a safe time. It only says so clearly.
- Switching the service off also closes the page where people follow their request. Close the form first, finish the open cases, then switch it off.
- One year after the end is a working period for keeping a case, and 28 days for asking for a review. The operator has to confirm both.
- The platform gives no advice, religious ruling or decision about who deserves help.
