# Review checklist

- [ ] The author is not the reviewer.
- [ ] The refused cases are tested: another site, another operator, an expired grant, a revoked grant, the author approving their own work.
- [ ] No name, message text, case detail or token can reach a log, a job payload or an error.
- [ ] New tables have row security and composite foreign keys.
- [ ] The migration works while the old version still runs, and there is a way back.
- [ ] Staff can still do this by hand if the system is down.
- [ ] Anything hard to undo had its own independent review.
