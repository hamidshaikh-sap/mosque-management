-- Tenant isolation. Every scoped table forces row security, even for its owner.
-- Context is transaction-local, so a pooled connection cannot carry it to the next request.
create schema if not exists app;
--> statement-breakpoint
create function app.scope() returns text language sql stable parallel safe
  return coalesce(current_setting('app.scope', true), '');
--> statement-breakpoint
create function app.org() returns uuid language sql stable parallel safe
  return nullif(current_setting('app.org_id', true), '')::uuid;
--> statement-breakpoint
create function app.mosque() returns uuid language sql stable parallel safe
  return nullif(current_setting('app.mosque_id', true), '')::uuid;
--> statement-breakpoint
create function app.actor() returns uuid language sql stable parallel safe
  return nullif(current_setting('app.actor_id', true), '')::uuid;
--> statement-breakpoint
create function app.credential() returns text language sql stable parallel safe
  return nullif(current_setting('app.credential', true), '');
--> statement-breakpoint
-- Turn on forced row security and add the standard one-site policy.
create function app.protect_site(target regclass) returns void language plpgsql as $$
begin
  execute format('alter table %s enable row level security', target);
  execute format('alter table %s force row level security', target);
  execute format($p$create policy one_site on %s
    using (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','job'))
    with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','job'))$p$, target);
end $$;
--> statement-breakpoint
-- Refuse any change to a record that is history.
create function app.refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_schema || '.' || tg_table_name using errcode = 'restrict_violation';
end $$;
--> statement-breakpoint
create function app.append_only(target regclass) returns void language plpgsql as $$
begin
  execute format('create trigger append_only before update or delete on %s for each row execute function app.refuse_change()', target);
  execute format('create trigger append_only_truncate before truncate on %s for each statement execute function app.refuse_change()', target);
end $$;
--> statement-breakpoint
revoke execute on function app.protect_site(regclass), app.append_only(regclass) from public;
--> statement-breakpoint

-- Privileges: each role gets only what its job needs.
grant usage on schema app to mosque_api, mosque_worker, mosque_public;
--> statement-breakpoint
grant usage on schema registry, identity, ops, pub to mosque_api;
--> statement-breakpoint
grant usage on schema registry, ops, pub to mosque_worker;
--> statement-breakpoint
grant usage on schema pub to mosque_public;
--> statement-breakpoint
grant select on all tables in schema pub to mosque_public;
--> statement-breakpoint
grant select, insert, update, delete on all tables in schema pub to mosque_api;
--> statement-breakpoint
grant select on all tables in schema pub to mosque_worker;
--> statement-breakpoint
grant select, insert, update on identity.person to mosque_api;
--> statement-breakpoint
grant select, insert, update on identity.session to mosque_api;
--> statement-breakpoint
grant select, insert, delete on identity.login_attempt to mosque_api;
--> statement-breakpoint
grant select, insert, update on registry.organisation, registry.mosque, registry.role_grant, registry.invitation, registry.module_state to mosque_api;
--> statement-breakpoint
grant select on registry.organisation, registry.mosque, registry.module_state to mosque_worker;
--> statement-breakpoint
grant select, insert on ops.audit to mosque_api, mosque_worker;
--> statement-breakpoint
grant select, insert on ops.outbox to mosque_api;
--> statement-breakpoint
grant select, insert, update on ops.outbox to mosque_worker;
--> statement-breakpoint
grant select, insert, update on ops.idempotency_key to mosque_api;
--> statement-breakpoint
grant select, insert, update on ops.delivery to mosque_worker;
--> statement-breakpoint
grant select on ops.delivery to mosque_api;
--> statement-breakpoint

-- Identity. A session row is visible only to the holder of its cookie.
alter table identity.session enable row level security;
--> statement-breakpoint
alter table identity.session force row level security;
--> statement-breakpoint
create policy by_cookie on identity.session
  using (token_hash = app.credential() or person_id = app.actor())
  with check (token_hash = app.credential() or person_id = app.actor());
--> statement-breakpoint
alter table identity.login_attempt enable row level security;
--> statement-breakpoint
alter table identity.login_attempt force row level security;
--> statement-breakpoint
create policy by_cookie on identity.login_attempt
  using (id_hash = app.credential()) with check (id_hash = app.credential());
--> statement-breakpoint
alter table identity.person enable row level security;
--> statement-breakpoint
alter table identity.person force row level security;
--> statement-breakpoint
create policy self on identity.person using (id = app.actor()) with check (id = app.actor());
--> statement-breakpoint
create policy login on identity.person
  using (app.scope() = 'login' and issuer || ' ' || subject = app.credential())
  with check (app.scope() = 'login' and issuer || ' ' || subject = app.credential());
--> statement-breakpoint
-- Colleagues: people who hold or held a grant at this site, or this operator.
create policy colleagues on identity.person for select using (
  (app.scope() = 'staff' and exists (
    select from registry.role_grant g where g.person_id = person.id and g.mosque_id = app.mosque()))
  or (app.scope() = 'operator' and exists (
    select from registry.role_grant g where g.person_id = person.id and g.org_id = app.org()
      and (g.mosque_id is null or g.role = 'site_admin')))
  or (app.scope() = 'network' and exists (
    select from registry.role_grant g where g.person_id = person.id and g.level in ('network','operator')))
);
--> statement-breakpoint

-- Registry
alter table registry.organisation enable row level security;
--> statement-breakpoint
alter table registry.organisation force row level security;
--> statement-breakpoint
create policy network on registry.organisation using (app.scope() = 'network') with check (app.scope() = 'network');
--> statement-breakpoint
create policy own_org on registry.organisation for select using (id = app.org() and app.scope() in ('operator','staff','job','self'));
--> statement-breakpoint
alter table registry.mosque enable row level security;
--> statement-breakpoint
alter table registry.mosque force row level security;
--> statement-breakpoint
create policy network on registry.mosque using (app.scope() = 'network') with check (app.scope() = 'network');
--> statement-breakpoint
create policy operator_reads_sites on registry.mosque for select using (org_id = app.org() and app.scope() = 'operator');
--> statement-breakpoint
create policy one_site on registry.mosque
  using (org_id = app.org() and id = app.mosque() and app.scope() in ('staff','job','self'))
  with check (org_id = app.org() and id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
-- A listed mosque is public knowledge; members need its operator to open their own scope.
create policy listed on registry.mosque for select using (id = app.mosque() and status = 'listed' and app.scope() = 'enter');
--> statement-breakpoint
alter table registry.role_grant enable row level security;
--> statement-breakpoint
alter table registry.role_grant force row level security;
--> statement-breakpoint
create policy own_grants on registry.role_grant for select using (person_id = app.actor());
--> statement-breakpoint
create policy site_grants on registry.role_grant
  using (level = 'mosque' and org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (level = 'mosque' and org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create policy operator_grants on registry.role_grant
  using (org_id = app.org() and app.scope() = 'operator' and (level = 'operator' or role = 'site_admin'))
  with check (org_id = app.org() and app.scope() = 'operator' and (level = 'operator' or role = 'site_admin'));
--> statement-breakpoint
create policy network_grants on registry.role_grant
  using (app.scope() = 'network' and level in ('network','operator'))
  with check (app.scope() = 'network' and level in ('network','operator'));
--> statement-breakpoint
-- Accepting an invitation is the only way sign-in can add a grant, and only the invited one.
create policy accept_invitation on registry.role_grant for insert with check (
  app.scope() = 'login' and person_id = app.actor() and exists (
    select from registry.invitation i
    where i.accepted_by = app.actor() and i.role = role_grant.role and i.level = role_grant.level
      and i.org_id is not distinct from role_grant.org_id and i.mosque_id is not distinct from role_grant.mosque_id
      and i.grant_expires_at = role_grant.expires_at and i.created_by = role_grant.granted_by));
--> statement-breakpoint
alter table registry.invitation enable row level security;
--> statement-breakpoint
alter table registry.invitation force row level security;
--> statement-breakpoint
create policy site_invitations on registry.invitation
  using (level = 'mosque' and org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (level = 'mosque' and org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create policy operator_invitations on registry.invitation
  using (org_id = app.org() and app.scope() = 'operator' and (level = 'operator' or role = 'site_admin'))
  with check (org_id = app.org() and app.scope() = 'operator' and (level = 'operator' or role = 'site_admin'));
--> statement-breakpoint
create policy network_invitations on registry.invitation
  using (app.scope() = 'network' and level in ('network','operator'))
  with check (app.scope() = 'network' and level in ('network','operator'));
--> statement-breakpoint
create policy by_token on registry.invitation
  using (app.scope() = 'login' and token_hash = current_setting('app.invitation', true))
  with check (app.scope() = 'login' and token_hash = current_setting('app.invitation', true));
--> statement-breakpoint
select app.protect_site('registry.module_state');
--> statement-breakpoint
create policy self_reads on registry.module_state for select
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'self');
--> statement-breakpoint

-- Operations
select app.protect_site('ops.outbox');
--> statement-breakpoint
create policy relay on ops.outbox to mosque_worker using (app.scope() = 'relay') with check (app.scope() = 'relay');
--> statement-breakpoint
create policy self_writes on ops.outbox for insert
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'self');
--> statement-breakpoint
select app.protect_site('ops.delivery');
--> statement-breakpoint
select app.protect_site('ops.idempotency_key');
--> statement-breakpoint
create policy self_keys on ops.idempotency_key
  using (org_id = app.org() and mosque_id = app.mosque() and actor_id = app.actor() and app.scope() = 'self')
  with check (org_id = app.org() and mosque_id = app.mosque() and actor_id = app.actor() and app.scope() = 'self');
--> statement-breakpoint
alter table ops.audit enable row level security;
--> statement-breakpoint
alter table ops.audit force row level security;
--> statement-breakpoint
create policy write_own_scope on ops.audit for insert with check (
  org_id is not distinct from app.org() and mosque_id is not distinct from app.mosque()
  and actor_id is not distinct from app.actor() and app.scope() <> '');
--> statement-breakpoint
create policy read_site on ops.audit for select
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create policy read_operator on ops.audit for select
  using (org_id = app.org() and mosque_id is null and app.scope() = 'operator');
--> statement-breakpoint
create policy read_network on ops.audit for select
  using (mosque_id is null and app.scope() = 'network');
--> statement-breakpoint
select app.append_only('ops.audit');
--> statement-breakpoint

-- Public projections: anyone may read, one site at a time may write.
alter table pub.site enable row level security;
--> statement-breakpoint
alter table pub.site force row level security;
--> statement-breakpoint
create policy anyone on pub.site for select using (true);
--> statement-breakpoint
create policy network on pub.site using (app.scope() = 'network') with check (app.scope() = 'network');
--> statement-breakpoint
create policy one_site on pub.site
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
alter table pub.day enable row level security;
--> statement-breakpoint
alter table pub.day force row level security;
--> statement-breakpoint
create policy anyone on pub.day for select using (true);
--> statement-breakpoint
create policy one_site on pub.day
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint

-- Search text that treats common Arabic spellings of a name as equal.
create function app.search_text(value text) returns text language sql immutable parallel safe
  return translate(
    regexp_replace(lower(normalize(value, NFKC)), '[ً-ٰٟـ''’‘ʻʿʾ`-]', '', 'g'),
    'أإآٱىةؤئ', 'ااااايهوي');
--> statement-breakpoint
create index pub_site_search on pub.site using gin (
  to_tsvector('simple', app.search_text(name || ' ' || locality || ' ' || outward)));
--> statement-breakpoint
create index pub_site_outward on pub.site (outward);
