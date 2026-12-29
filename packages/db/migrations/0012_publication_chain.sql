-- Found by the phase 2 review: rules that lived only in the API now hold for its database role too.
-- They run after the row, so the table's own checks speak first.
-- `app.scope()` is empty for migrations, seeds and restores, which are trusted to name people.
create function app.signed_by(who uuid) returns boolean language sql stable parallel safe
  return app.scope() = '' or who = app.actor();
--> statement-breakpoint

-- A draft carries its real author, and a decision the person who made it.
create function app.sign_draft() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and not app.signed_by(new.author_id)
     or tg_op = 'UPDATE' and new.decided_by is not null and not app.signed_by(new.decided_by) then
    raise exception 'worship.draft must name the person signed in' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'INSERT' and new.status <> 'submitted' then
    raise exception 'worship.draft starts as submitted' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger sign after insert or update on worship.draft for each row execute function app.sign_draft();
--> statement-breakpoint

-- A revision is exactly one waiting draft, approved now by the person signed in, on top of the head.
create function app.revise_day() returns trigger language plpgsql as $$
declare
  d worship.draft;
  live integer;
begin
  select * into d from worship.draft
    where id = new.draft_id and mosque_id = new.mosque_id and local_date = new.local_date;
  if not found then
    raise exception 'worship.day_revision needs a draft for this day' using errcode = 'foreign_key_violation';
  end if;
  select revision into live from worship.day_head
    where mosque_id = new.mosque_id and local_date = new.local_date for update;
  if live is null or new.revision <> live + 1 or d.base_revision <> live then
    raise exception 'worship.day_revision must follow the live revision' using errcode = 'restrict_violation';
  end if;
  if d.status <> 'submitted'
     or (d.action, d.day, d.source_reference, d.source_expires_at, d.note, d.author_id)
        is distinct from (new.action, new.day, new.source_reference, new.source_expires_at, new.note, new.author_id) then
    raise exception 'worship.day_revision must match a waiting draft' using errcode = 'restrict_violation';
  end if;
  if not app.signed_by(new.approver_id) then
    raise exception 'worship.day_revision must name the person signed in' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger revise after insert on worship.day_revision for each row execute function app.revise_day();
--> statement-breakpoint

-- Times belong to a revision that is still being written. Once the head reaches it, it is closed.
create function app.add_slot() returns trigger language plpgsql as $$
begin
  if not exists (select from worship.day_head h
    where h.mosque_id = new.mosque_id and h.local_date = new.local_date and h.revision = new.revision - 1) then
    raise exception 'worship.slot cannot join a finished revision' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger open_revision after insert on worship.slot for each row execute function app.add_slot();
--> statement-breakpoint

create or replace function app.advance_head() returns trigger language plpgsql as $$
declare
  r worship.day_revision;
  written integer;
begin
  if tg_op = 'INSERT' then
    if new.revision <> 0 then
      raise exception 'worship.day_head starts empty' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if new.revision <> old.revision + 1 then
    raise exception 'worship.day_head moves one revision at a time' using errcode = 'restrict_violation';
  end if;
  select * into r from worship.day_revision
    where mosque_id = new.mosque_id and local_date = new.local_date and revision = new.revision;
  if not found or (r.action = 'publish') <> (new.status = 'live') then
    raise exception 'worship.day_head needs an approved revision' using errcode = 'restrict_violation';
  end if;
  select count(*) into written from worship.slot
    where mosque_id = new.mosque_id and local_date = new.local_date and revision = new.revision;
  if written <> coalesce(jsonb_array_length(r.day -> 'slots'), 0) then
    raise exception 'worship.slot must hold every time of the revision' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger starts_empty before insert on worship.day_head for each row execute function app.advance_head();
--> statement-breakpoint

-- What visitors see is the live revision, word for word, and it never goes back.
create function app.copy_live_day() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and new.revision <= old.revision then
    raise exception 'pub.day only moves forward' using errcode = 'restrict_violation';
  end if;
  if not exists (
    select from worship.day_revision r join worship.day_head h using (mosque_id, local_date, revision)
    where r.org_id = new.org_id and r.mosque_id = new.mosque_id and r.local_date = new.local_date
      and r.revision = new.revision and r.day is not distinct from new.day
      and r.source_expires_at is not distinct from new.source_expires_at
      and r.published_at = new.published_at) then
    raise exception 'pub.day must be a copy of the live revision' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger copy_live after insert or update on pub.day for each row execute function app.copy_live_day();
--> statement-breakpoint
revoke delete on pub.day from mosque_api;
--> statement-breakpoint

-- Notices follow the same chain: real names, and a public copy only of approved words.
create function app.sign_notice() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and not app.signed_by(new.author_id)
     or tg_op = 'UPDATE' and not app.signed_by(new.withdrawn_by) then
    raise exception 'content.notice must name the person signed in' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger sign after insert or update on content.notice for each row execute function app.sign_notice();
--> statement-breakpoint
create function app.sign_notice_text() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' and new.status <> 'draft' then
    raise exception 'content.notice_text starts as a draft' using errcode = 'restrict_violation';
  end if;
  if not app.signed_by(case when new.status = 'approved' then new.approved_by else new.author_id end) then
    raise exception 'content.notice_text must name the person signed in' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger sign after insert or update on content.notice_text for each row execute function app.sign_notice_text();
--> statement-breakpoint
create function app.copy_approved_notice() returns trigger language plpgsql as $$
begin
  if not exists (
    select from content.notice n join content.notice_text t on t.notice_id = n.id
    where n.id = new.notice_id and n.org_id = new.org_id and n.mosque_id = new.mosque_id
      and n.withdrawn_at is null and t.status = 'approved' and t.language = new.language
      and (t.title, t.body, n.urgent, n.valid_from, n.valid_until, t.approved_at)
        is not distinct from (new.title, new.body, new.urgent, new.valid_from, new.valid_until, new.published_at)) then
    raise exception 'pub.notice must be a copy of approved text' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger copy_approved after insert or update on pub.notice for each row execute function app.copy_approved_notice();
--> statement-breakpoint

-- Removing somebody ends every link they hold at that place, whoever sent it. A site can end the
-- operator's invitation in that way, and an operator a site's, but neither can write the other's.
drop policy site_invitations on registry.invitation;
--> statement-breakpoint
drop policy operator_invitations on registry.invitation;
--> statement-breakpoint
create policy site_reads on registry.invitation for select to mosque_api
  using (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
create policy site_invites on registry.invitation for insert to mosque_api
  with check (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque()
    and role <> 'site_admin' and accepted_at is null and cancelled_at is null);
--> statement-breakpoint
create policy site_cancels on registry.invitation for update to mosque_api
  using (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque())
  with check (app.scope() = 'staff' and level = 'mosque' and org_id = app.org() and mosque_id = app.mosque()
    and accepted_at is null and cancelled_at is not null);
--> statement-breakpoint
create policy operator_reads on registry.invitation for select to mosque_api
  using (app.scope() = 'operator' and org_id = app.org() and level = 'mosque');
--> statement-breakpoint
create policy operator_invites on registry.invitation for insert to mosque_api
  with check (app.scope() = 'operator' and org_id = app.org() and level = 'mosque' and role = 'site_admin'
    and accepted_at is null and cancelled_at is null);
--> statement-breakpoint
create policy operator_cancels on registry.invitation for update to mosque_api
  using (app.scope() = 'operator' and org_id = app.org() and level = 'mosque')
  with check (app.scope() = 'operator' and org_id = app.org() and level = 'mosque'
    and accepted_at is null and cancelled_at is not null);
--> statement-breakpoint

-- Lets operator and network work hold its own grant, and the operator, until it commits.
-- Locking needs the right to update; the empty check refuses any actual update.
create policy own_hold on registry.role_grant for update to mosque_api
  using (app.scope() in ('operator','network') and person_id = app.actor()) with check (false);
--> statement-breakpoint
create policy own_hold on registry.organisation for update to mosque_api
  using (app.scope() = 'operator' and id = app.org()) with check (false);
