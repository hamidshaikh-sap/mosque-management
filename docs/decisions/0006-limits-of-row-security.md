# 0006: What row security does not stop

**Status:** accepted, 29 December 2026

An independent review attacked the access layer. It found no web request that reads or writes another site. It did find two limits that earlier text did not admit.

| Limit                                                                                                                  | Why it is accepted                                                                                          | What reduces it                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| The API's database role names its own site in each transaction. Someone who can run SQL as that role can name any site | Closing it means passing every session secret into the database, and that attacker could read those as well | Parameterised queries only. No role may create a grant without an open invitation, reopen an ended grant, or list a suspended site by itself  |
| The job tables have no row rules, so the worker's role can read and add jobs for any site                              | They belong to pg-boss, and its upgrades would undo changes made to them                                    | A job must carry an outbox row number and nothing else. The worker takes the site from that row and checks its status when the job runs (B15) |

**Decision:** treat row security as protection against our own mistakes, not against a captured server.

**What would change this:** private care or finance records go live. Then review a separate database role and process for them before switching either on.

**Also open:** an active administrator can invite a second account of their own at another address. Only a second approver would stop that. Review the access list each month.
