# When something is wrong

**People first.** If a time may be wrong, tell the office to use the paper board now, then look for the cause.

1. **Who leads?** The first of the two custodians to answer. Say so in the shared mailbox.
2. **What do people see?** Open the public page and the hall display on your own phone.
3. **Did something change today?** If there was a release, [roll it back](release.md#roll-back) before you look further.
4. **Write down** each time and action while you work.
5. **Afterwards**, within a week: what happened, who was affected, what will prevent it. During the pilot, review all of them weekly.

## Alarms

| Alarm                  | Likely cause                                   | First step                                                                     |
| ---------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------ |
| `site-down`            | A web server cannot start or a zone has failed | If the other copy works, visitors notice nothing. Read the web log             |
| `site-errors`          | The API or the database is not answering       | Ask the API's `/readyz` for the database. Read the API log by `requestId`      |
| `site-slow`            | Too many visitors, or a slow query             | Add one web copy. Then look for statements over one second in the database log |
| `database-busy`        | A slow query, or a server that is too small    | Find the statement. Move to the next size outside prayer times                 |
| `database-connections` | A program does not give connections back       | Restart the API copies one at a time                                           |
| `database-space`       | Logs or old records have grown                 | Space grows by itself up to its limit. Raise the limit                         |

## Known situations

- **Nobody can sign in.** The identity provider is down. Visitors still see approved times, and people already signed in can work. Wait, or call a custodian who is signed in.
- **A person's access must end now.** A site administrator removes them under **People**. The next request already fails.
- **A message may have gone out twice, or not at all.** The delivery record says `sent`, `failed` or `unknown`. `unknown` means that the mail server never confirmed. It is not sent again by itself. Call the person.
- **Someone saw something that belongs to another mosque.** This is a personal data breach until shown otherwise. Suspend the affected site, keep the logs, and call the data protection contact the same day. In the UK a reportable breach goes to the ICO within 72 hours of becoming aware of it.
