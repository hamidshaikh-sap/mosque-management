# Bring lost records back

**Targets:** at most 15 minutes of lost work, and service again within four hours. Practise every three months on an isolated copy, and note the times in the [rehearsal record](../templates/rehearsal-record.md).

Two people do this together. First tell the affected offices to use the paper board and the [fallback card](../templates/fallback-card.md).

## Which kind is it?

| What happened                                   | Do this                                          |
| ----------------------------------------------- | ------------------------------------------------ |
| Staff approved a wrong time                     | Not a restore. Correct it in the staff workspace |
| Records of one mosque are missing or damaged    | [One mosque](#one-mosque). Others keep working   |
| The whole database is lost or cannot be trusted | [Everything](#everything)                        |

Never turn the whole database back to repair one mosque. The others would lose their work.

## One mosque

1. Find the last moment when the records were right. Ask the host to restore that moment **to a new, separate server** in the same private network.
2. Put its administrator address in `RESTORE_COPY_URL` and the live one in `DATABASE_ADMIN_URL`.
3. If the copy is older than the last release, run the migrations on the copy first. The tool refuses a difference.
4. Look first. This changes nothing: `node dist/cli.js restore-site example-north`
5. Read the counts together.

   | Column          | Meaning                                                                  |
   | --------------- | ------------------------------------------------------------------------ |
   | `restored`      | Missing records that come back                                           |
   | `repaired`      | History or public copies that had been altered and are put right         |
   | `changedSince`  | Different from the backup because staff worked on. They stay as they are |
   | `replacedSince` | Left out because a newer record has taken their place                    |
   | `keptErased`    | Left out because somebody asked for them to be erased                    |

6. If the numbers make sense, run it again with `--apply`. It works in one step: either all of it happens or nothing does, and it stops if another mosque would change.
7. Compare the public page, the staff record and the paper timetable.
8. **Private help.** Requests that come back are with nobody. Who had each one before is kept as a record. The care lead gives them out again.
9. **Money.** The tool refuses a book that does not add up. If the backup holds a money record from before a rule became stricter, no mosque can write to the same money tables until the tool ends. Do it at a quiet time. The payment account and every campaign that comes back are ended, because either may have been stopped since. Two people check the account and each campaign again before anybody can give. Then compare the payment company's list, the bank and the claims sent to HMRC with the book.
10. Set both addresses back to `none` and delete the copy.

People's access never comes back this way. Invite them again.

## Everything

1. Stop the worker and the API: set both to zero copies.
2. Restore the latest good moment to a new server. Point the database secrets at it.
3. **Before anything starts**, run `node dist/cli.js after-restore`. It signs everyone out and holds back messages that were waiting, because they may have been sent already.
4. **Check access.** The output lists how many people each place has. A removal made after the backup is lost with it. Compare with each site administrator's own list, and remove who should not be there.
5. **Check erasures and stopped messages.** Repeat every erasure in the [privacy request log](../privacy/retention.md#when-somebody-asks) since the backup. A request to stop messages made in the lost minutes is gone too. If more than 15 minutes were lost, switch the community service off at each mosque that uses it, tell members to look at their message choices, and switch it on again the next day.
6. **Private help.** A request taken back in the lost minutes is there again, with its name and number, and one made in those minutes is gone. Tell each care lead. Volunteers begin every call by asking whether the person still wants it.
7. **Money.** The same command ended every payment account and every open campaign, because a stop in the lost minutes is lost too. The output lists how many. Nobody can give until two people at the mosque have checked the account and set up each campaign again.
8. Start the API, then the worker. Run the smoke check. The worker asks the payment company for the last three days, so payments and refunds from the lost minutes come back by themselves. A gift that was started and paid in those minutes has no record here, and waits for the treasurer as a payment that does not fit. A receipt number from the lost minutes can now belong to another gift, so check the number, the day and the amount together before you act on one.
9. The treasurer compares three things with the book: the payment company's own list, the bank, and what was sent to HMRC. A Gift Aid claim that was sent in the lost minutes must be entered again before the next one, or its gifts would be claimed twice.
10. Each custodian compares today and the next seven days with the signed source. Corrections made after the backup must be entered again.
11. Tell the mosques what was lost, from when to when.
