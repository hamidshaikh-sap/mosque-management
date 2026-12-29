# 0003: The API records work, the worker performs it

**Status:** accepted, 29 December 2026

A publication must never send a message that then rolls back, and must never commit without its follow-up work.

**Decision:** the API writes an outbox row in the same transaction as the change. The worker moves rows to pg-boss in a second transaction that also marks them as moved. The API role has no access to the job tables.

A job carries the number of its event and nothing else. The worker reads the mosque, the people and their access from the database when the job runs, so a removed person or a suspended site gets no message.

Before each email the worker records that it is about to send. If it finds such a record without a result, it was interrupted.

**Tested:** a rolled-back transaction leaves no job, and a committed one leaves exactly one. The worker was killed after a mail server took a message but before it could record that; after the restart, no second message was sent.

**Limit:** an email provider can accept a message and then lose the connection. Nobody can prove that message was or was not sent, so it is recorded as `unknown` and is not sent again automatically. Staff still see the waiting work when they sign in. A site suspended in the same instant as a send can still receive that one message.
