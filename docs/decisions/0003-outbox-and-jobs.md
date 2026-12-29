# 0003: The API records work, the worker performs it

**Status:** accepted, 29 December 2026

A publication must never send a message that then rolls back, and must never commit without its follow-up work.

**Decision:** the API writes an outbox row in the same transaction as the change. The worker moves rows to pg-boss in a second transaction that also marks them as moved. The API role has no access to the job tables.

**Tested:** a rolled-back transaction leaves no job, and a committed one leaves exactly one.

**Limit:** an email provider can accept a message and then lose the connection. Nobody can prove that message was or was not sent, so it is recorded as `unknown` and is not sent again automatically.
