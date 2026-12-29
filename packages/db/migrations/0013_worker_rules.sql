-- What the background worker may read, send and clear away. It has four contexts:
--   relay    reads waiting events and the list of sites, and marks an event as handed over
--   job      works at the one site that an event or a round belongs to
--   cleanup  deletes records that are past their retention time, and nothing else
grant usage on schema worship, identity to mosque_worker;
--> statement-breakpoint
-- Enough of a draft to know whether it still waits. Never its times, notes or reasons.
grant select (id, org_id, mosque_id, local_date, action, status, author_id, created_at) on worship.draft to mosque_worker;
--> statement-breakpoint
grant select (id, person_id, level, org_id, mosque_id, role, expires_at, revoked_at) on registry.role_grant to mosque_worker;
--> statement-breakpoint
create policy job_reads on registry.role_grant for select to mosque_worker
  using (app.scope() = 'job' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
-- An address is readable only while its owner holds access at this site.
grant select (id, email, disabled_at) on identity.person to mosque_worker;
--> statement-breakpoint
create policy job_reads on identity.person for select to mosque_worker
  using (app.scope() = 'job' and exists (
    select from registry.role_grant g where g.person_id = person.id and g.revoked_at is null));
--> statement-breakpoint
create policy rounds on registry.mosque for select to mosque_worker using (app.scope() = 'relay');
--> statement-breakpoint

-- A message that was sent or skipped keeps that record. Only an uncertain one can still be settled.
create function app.settle_delivery() returns trigger language plpgsql as $$
begin
  if old.status in ('sent','skipped') or (old.status = 'unknown' and new.status <> 'sent')
    or (new.mosque_id, new.org_id, new.dedupe_key, new.person_id, new.channel, new.topic)
      is distinct from (old.mosque_id, old.org_id, old.dedupe_key, old.person_id, old.channel, old.topic) then
    raise exception 'this delivery is already settled' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger settle_delivery before update on ops.delivery for each row execute function app.settle_delivery();
--> statement-breakpoint

-- Retention. The worker names the cut-off; these rules are the floor under a wrong clock or a mistake.
grant delete on identity.session, identity.login_attempt, registry.invitation, ops.idempotency_key, ops.outbox, ops.delivery to mosque_worker;
--> statement-breakpoint
grant select (idle_expires_at, absolute_expires_at, revoked_at) on identity.session to mosque_worker;
--> statement-breakpoint
grant select (expires_at) on identity.login_attempt to mosque_worker;
--> statement-breakpoint
grant select (expires_at, accepted_at, cancelled_at) on registry.invitation to mosque_worker;
--> statement-breakpoint
grant select (created_at) on ops.idempotency_key to mosque_worker;
--> statement-breakpoint
create policy clean_up on identity.session to mosque_worker
  using (app.scope() = 'cleanup' and least(idle_expires_at, absolute_expires_at, revoked_at) < now() - interval '1 day')
  with check (false);
--> statement-breakpoint
create policy clean_up on identity.login_attempt to mosque_worker
  using (app.scope() = 'cleanup' and expires_at < now() - interval '1 day') with check (false);
--> statement-breakpoint
create policy clean_up on registry.invitation to mosque_worker
  using (app.scope() = 'cleanup' and least(expires_at, accepted_at, cancelled_at) < now() - interval '90 days')
  with check (false);
--> statement-breakpoint
create policy clean_up on ops.idempotency_key to mosque_worker
  using (app.scope() = 'cleanup' and created_at < now() - interval '2 days') with check (false);
--> statement-breakpoint
create policy clean_up on ops.outbox to mosque_worker
  using (app.scope() = 'cleanup' and dispatched_at < now() - interval '30 days') with check (false);
--> statement-breakpoint
create policy clean_up on ops.delivery to mosque_worker
  using (app.scope() = 'cleanup' and updated_at < now() - interval '180 days') with check (false);
--> statement-breakpoint
-- The standard site rule covers every command, so say that ordinary work never deletes these.
create policy only_clean_up on ops.idempotency_key as restrictive for delete to mosque_worker using (app.scope() = 'cleanup');
--> statement-breakpoint
create policy only_clean_up on ops.outbox as restrictive for delete to mosque_worker using (app.scope() = 'cleanup');
--> statement-breakpoint
create policy only_clean_up on ops.delivery as restrictive for delete to mosque_worker using (app.scope() = 'cleanup');
