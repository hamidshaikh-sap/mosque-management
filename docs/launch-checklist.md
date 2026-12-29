# What only people can finish

Software cannot tick these boxes. Each needs a named person, a date and evidence. All are **open**.

## Before any real data

- [ ] Verify each operator with the [operator check](templates/operator-verification.md).
- [ ] Record who owns the timetable source and permission to reuse it, for each mosque.
- [ ] Test an authorised MAWAQIT export: correction, review, expiry, withdrawal and outage. If it passes, use it as the single master.
- [ ] Complete a [privacy screen](templates/privacy-screen.md) for each purpose, and a DPIA where high risk is likely.
- [ ] Agree controller and processor terms between operators and whoever runs the platform.
- [ ] Name two custodians for each site and for the software.
- [ ] Choose a licence for this public repository.

## Before the pilot

- [ ] Each imam confirms the labels in [decision 0004](decisions/0004-congregation-labels.md).
- [ ] A fluent reviewer checks the Arabic, Urdu and Bengali text. Drafts stay hidden until then.
- [ ] Compare 30 consecutive days against the approved source, including two Fridays, with no unexplained difference.
- [ ] Rehearse a correction on two Fridays per site. A phone and the hall screen match within 60 seconds.
- [ ] Rehearse a withdrawal as well, and write down how long the second person took ([decision 0005](decisions/0005-withdrawal-needs-two-people.md)).
- [ ] Unplug the network from the real hall screen and watch the warning, expiry, midnight change and recovery.
- [ ] Read the screen from the back of the hall.
- [ ] People who use a screen reader, a keyboard and 200% zoom complete the main tasks.
- [ ] The backup custodian corrects a time, withdraws a notice and restores a page without the developer.
- [ ] Print the [fallback card](templates/fallback-card.md) for each office.

## Before production

- [ ] Quotes in GBP for UK hosting, backups, monitoring, email and support. Someone approves the budget.
- [ ] Organisation-owned domain, hosting and identity provider accounts.
- [ ] Staff MFA and recovery on the real identity provider.
- [ ] An independent security test.
- [ ] A restore drill on the real hosting, within 15 minutes of data loss and four hours.

## Before each optional service

- [ ] **Community:** privacy review, someone at the mosque who agrees with the [waiting-list policy](decisions/0008-bookings-shifts-and-messages.md) shown to people, and a test message to a real inbox and a real phone.
- [ ] **Operations:** a named owner for rooms, equipment and maintenance. An urgent number that someone answers day and night, tested by calling it, before the appointment page shows it for funerals. A second person who reads each [monthly review](decisions/0009-rooms-appointments-and-totals.md) before it is shared.
- [ ] **Education:** the safeguarding lead signs off guardian checks, [who sees what](decisions/0010-children-guardians-and-classes.md) and pickup rules for the right UK nation. A second lead is named, because nobody can check their own papers. The operator confirms how long children's records are kept, and completes a privacy assessment that covers children.
- [ ] **Private help:** a safeguarding lead signs off [who sees what](decisions/0011-asking-for-private-help.md), the words on the page and what a volunteer does when somebody is in danger. Hours when a trained person really answers the number, tested by calling it. A lead, at least one woman and one man as volunteers, and two reviewers who take no cases, so that one can be away. The operator confirms the two periods, one year and 28 days, and completes a DPIA.
- [ ] **Private help, every year:** call or check each emergency number on the page against its own website, and write the date in `apps/web/src/lib/helplines.ts`.
- [ ] **Finance:** the release checks with a real test account of the payment company in a separate environment, and an accountant who has read [decision 0012](decisions/0012-money-in-and-out.md). Then: legal recipient, trustee approval, merchant account, bank destination, Gift Aid scope and restricted fund rules, for each charity separately.
