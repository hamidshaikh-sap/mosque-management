-- A suspended site disappears for visitors without losing its approved days.
drop policy anyone on pub.site;
--> statement-breakpoint
drop policy anyone on pub.day;
--> statement-breakpoint
create policy visitors on pub.site for select to mosque_public using (visible);
--> statement-breakpoint
create policy visitors on pub.day for select to mosque_public
  using (exists (select from pub.site s where s.mosque_id = day.mosque_id));
--> statement-breakpoint
create policy job_reads on pub.site for select to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job');
--> statement-breakpoint
create policy job_reads on pub.day for select to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job');
--> statement-breakpoint
-- Accepting a renewal may end the person's previous grant for the same role, and nothing else.
create policy replace_by_invitation on registry.role_grant for update
  using (app.scope() = 'login' and person_id = app.actor() and exists (
    select from registry.invitation i
    where i.accepted_by = app.actor() and i.role = role_grant.role and i.level = role_grant.level
      and i.org_id is not distinct from role_grant.org_id and i.mosque_id is not distinct from role_grant.mosque_id))
  with check (app.scope() = 'login' and person_id = app.actor() and revoked_at is not null);
