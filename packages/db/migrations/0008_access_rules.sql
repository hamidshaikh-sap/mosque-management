-- Found by the phase 1 review. Each role and scope now holds only what its code uses.

-- A grant is created in one way only: by accepting an invitation that is still open.
drop policy site_grants on registry.role_grant;
--> statement-breakpoint
drop policy operator_grants on registry.role_grant;
--> statement-breakpoint
drop policy network_grants on registry.role_grant;
--> statement-breakpoint
create policy site_reads on registry.role_grant for select to mosque_api
  using (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
create policy operator_reads on registry.role_grant for select to mosque_api
  using (app.scope() = 'operator' and org_id = app.org() and (level = 'operator' or role = 'site_admin'));
--> statement-breakpoint
create policy network_reads on registry.role_grant for select to mosque_api
  using (app.scope() = 'network' and level in ('network','operator'));
--> statement-breakpoint
-- A site administrator may hold or end any grant here, but another administrator's only through the operator.
create policy site_ends on registry.role_grant for update to mosque_api
  using (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque()
    and (role <> 'site_admin' or person_id = app.actor()));
--> statement-breakpoint
create policy operator_ends on registry.role_grant for update to mosque_api
  using (app.scope() = 'operator' and org_id = app.org() and level = 'mosque' and role = 'site_admin');
--> statement-breakpoint
create policy network_ends on registry.role_grant for update to mosque_api
  using (app.scope() = 'network' and level = 'operator');
--> statement-breakpoint
revoke update on registry.role_grant from mosque_api;
--> statement-breakpoint
grant update (revoked_at, revoked_by) on registry.role_grant to mosque_api;
--> statement-breakpoint
create function app.end_grant_once() returns trigger language plpgsql as $$
begin
  if old.revoked_at is not null or new.revoked_at is null then
    raise exception 'a grant ends once and cannot be reopened' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger end_once before update on registry.role_grant for each row execute function app.end_grant_once();
--> statement-breakpoint

-- Invitations: the link holder may read and accept one, never write one.
drop policy by_token on registry.invitation;
--> statement-breakpoint
drop policy site_invitations on registry.invitation;
--> statement-breakpoint
drop policy operator_invitations on registry.invitation;
--> statement-breakpoint
drop policy network_invitations on registry.invitation;
--> statement-breakpoint
create policy link_reads on registry.invitation for select to mosque_api
  using (app.scope() = 'login' and token_hash = current_setting('app.invitation', true));
--> statement-breakpoint
create policy link_accepts on registry.invitation for update to mosque_api
  using (app.scope() = 'login' and token_hash = current_setting('app.invitation', true) and accepted_at is null and cancelled_at is null)
  with check (app.scope() = 'login' and token_hash = current_setting('app.invitation', true) and accepted_by = app.actor() and cancelled_at is null);
--> statement-breakpoint
create policy site_invitations on registry.invitation to mosque_api
  using (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque())
  with check (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque()
    and role <> 'site_admin' and accepted_at is null);
--> statement-breakpoint
create policy operator_invitations on registry.invitation to mosque_api
  using (app.scope() = 'operator' and org_id = app.org() and level = 'mosque' and role = 'site_admin')
  with check (app.scope() = 'operator' and org_id = app.org() and level = 'mosque' and role = 'site_admin' and accepted_at is null);
--> statement-breakpoint
create policy network_invitations on registry.invitation to mosque_api
  using (app.scope() = 'network' and level = 'operator')
  with check (app.scope() = 'network' and level = 'operator' and accepted_at is null);
--> statement-breakpoint
create policy made_by_me on registry.invitation as restrictive for insert to mosque_api
  with check (created_by = app.actor());
--> statement-breakpoint
revoke update on registry.invitation from mosque_api;
--> statement-breakpoint
grant update (accepted_at, accepted_by, cancelled_at, cancelled_by) on registry.invitation to mosque_api;
--> statement-breakpoint
-- Sign-in checks that whoever sent the link may still give that role, and that the place is open.
create function app.opened_link(creator uuid, org uuid, site uuid) returns boolean language sql stable parallel safe
  return app.scope() = 'login' and exists (
    select from registry.invitation i
    where i.token_hash = current_setting('app.invitation', true)
      and (i.created_by = creator or i.org_id = org or i.mosque_id = site));
--> statement-breakpoint
create policy inviter on registry.role_grant for select to mosque_api using (app.opened_link(person_id, null, null));
--> statement-breakpoint
create policy inviter on identity.person for select to mosque_api using (app.opened_link(id, null, null));
--> statement-breakpoint
create policy invited on registry.organisation for select to mosque_api using (app.opened_link(null, id, null));
--> statement-breakpoint
create policy invited on registry.mosque for select to mosque_api using (app.opened_link(null, null, id));
--> statement-breakpoint
drop policy accept_invitation on registry.role_grant;
--> statement-breakpoint
create policy accept_invitation on registry.role_grant for insert to mosque_api with check (
  app.scope() = 'login' and person_id = app.actor() and revoked_at is null and exists (
    select from registry.invitation i
    where i.token_hash = current_setting('app.invitation', true)
      and i.accepted_by = app.actor() and i.cancelled_at is null and i.role = role_grant.role and i.level = role_grant.level
      and i.org_id is not distinct from role_grant.org_id and i.mosque_id is not distinct from role_grant.mosque_id
      and i.grant_expires_at = role_grant.expires_at and i.created_by = role_grant.granted_by));
--> statement-breakpoint

-- Only the network decides whether a mosque is listed, who runs it and what its address is.
create function app.keep_registration() returns trigger language plpgsql as $$
begin
  if app.scope() not in ('', 'network')
     and (new.status, new.slug, new.org_id, new.id, new.zone) is distinct from (old.status, old.slug, old.org_id, old.id, old.zone) then
    raise exception 'only the network can change a registration' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_registration before update on registry.mosque for each row execute function app.keep_registration();
--> statement-breakpoint

-- The worker marks outbox rows as sent. It cannot add, move or edit them.
revoke insert, update on ops.outbox from mosque_worker;
--> statement-breakpoint
grant update (dispatched_at) on ops.outbox to mosque_worker;
--> statement-breakpoint
drop policy relay on ops.outbox;
--> statement-breakpoint
create policy relay_reads on ops.outbox for select to mosque_worker using (app.scope() = 'relay');
--> statement-breakpoint
create policy relay_marks on ops.outbox for update to mosque_worker using (app.scope() = 'relay' and dispatched_at is null)
  with check (app.scope() = 'relay' and dispatched_at is not null);
--> statement-breakpoint

-- The public role cannot talk its way into a hidden site by naming another scope.
drop policy network on pub.site;
--> statement-breakpoint
create policy network on pub.site to mosque_api using (app.scope() = 'network') with check (app.scope() = 'network');
--> statement-breakpoint
drop policy one_site on pub.site;
--> statement-breakpoint
create policy one_site on pub.site to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
drop policy one_site on pub.day;
--> statement-breakpoint
create policy one_site on pub.day to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
