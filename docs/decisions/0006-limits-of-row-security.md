# 0006: What row security does not stop

**Status:** accepted, 29 December 2026

An independent review attacked the access layer. It found no web request that reads or writes another site. It did find two limits that earlier text did not admit.

| Limit                                                                                                                  | Why it is accepted                                                                                          | What reduces it                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| The API's database role names its own site in each transaction. Someone who can run SQL as that role can name any site | Closing it means passing every session secret into the database, and that attacker could read those as well | Parameterised queries only. No role may create a grant without an open invitation, reopen an ended grant, or list a suspended site by itself |
| The job tables have no row rules, so the worker's role can read and add jobs for any site                              | They belong to pg-boss, and its upgrades would undo changes made to them                                    | A job carries an outbox row number and nothing else. The worker takes the site from that row and checks its status when the job runs         |

**Closed after the second review (migration 0012).** That review showed that the same role could also write a public timetable or notice with no approval behind it. The database now checks the whole chain, even for that role:

- A draft, an approval and a withdrawal carry the person set for the transaction, never a colleague.
- A revision must match one waiting draft word for word and follow the live revision.
- A day goes live only with every time of its revision, and nothing can join that revision afterwards.
- A public copy must equal the live revision or the approved notice text. It never goes back to an older one.
- A site can cancel an operator's invitation when it removes that person, but cannot write one.

**Also closed:** every new database connection first proves that it uses the limited role meant for that program. A superuser, the table owner or another program's role is refused before any query.

What remains is the first row of the table. An attacker who already runs SQL as this role can also claim to be any person, one after the other. Two names on a record then prove nothing, so the audit log must be compared with sign-in records after any such incident.

**Decision:** treat row security as protection against our own mistakes, not against a captured server.

**What would change this:** private care or finance records go live. Then review a separate database role and process for them before switching either on.

**Also open:** an active administrator can invite a second account of their own at another address. Only a second approver would stop that. Review the access list each month.
