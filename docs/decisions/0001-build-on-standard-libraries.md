# 0001: Build on standard libraries

**Status:** accepted, 29 December 2026

**Outcome wanted:** each mosque controls its own data inside one shared directory.

**Options**

| Option                                       | Why not, or why                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Adapt a single-mosque plugin or system       | The ones found do not state separate-operator isolation. Adding it later means rewriting the data layer |
| Use MAWAQIT as the timetable master          | Still possible. Nobody has checked its authorised export, correction delay or outage behaviour yet      |
| Standard frameworks with a small custom core | **Chosen.** Only the timetable, access and screen rules are custom                                      |

**What would change this:** MAWAQIT passes the check in the [launch checklist](../launch-checklist.md). Then it becomes the single master and this timetable editor stays off. Never run two live timetables.

**Limit:** the search for ready-made systems read their descriptions, not their code.
