-- Rules for rooms, equipment, repairs and appointments.
-- Every policy asks what the work was opened for, as the ones for participation do.
create function app.at_site(variadic purposes text[]) returns boolean language sql stable parallel safe
  return app.scope() = 'staff' and app.purpose() = any(purposes);
--> statement-breakpoint
do $$
declare name text;
begin
  foreach name in array '{room,closure,reservation,item,loan,issue,slot,appointment}'::text[] loop
    execute format('alter table facilities.%I enable row level security', name);
    execute format('alter table facilities.%I force row level security', name);
    -- Nothing here opens a row of another site, whatever another policy says.
    execute format($p$create policy one_site on facilities.%I as restrictive to mosque_api, mosque_worker, mosque_owner
      using ((org_id = app.org() and mosque_id = app.mosque()) or app.scope() in ('session','cleanup'))
      with check (org_id = app.org() and mosque_id = app.mosque())$p$, name);
    execute format($p$create policy kept on facilities.%I to mosque_owner
      using (app.scope() in ('staff','self')) with check (app.scope() in ('staff','self'))$p$, name);
  end loop;
end $$;
--> statement-breakpoint
-- Rooms. Coordinators and caretakers see and ask. The caretaker decides.
create policy staff on facilities.room for select to mosque_api
  using (app.at_site('facilities:use', 'facilities:manage', 'reports:read'));
--> statement-breakpoint
create policy adds on facilities.room for insert to mosque_api with check (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy changes on facilities.room for update to mosque_api using (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy staff on facilities.closure for select to mosque_api
  using (app.at_site('facilities:use', 'facilities:manage'));
--> statement-breakpoint
create policy adds on facilities.closure for insert to mosque_api with check (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy changes on facilities.closure for update to mosque_api using (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy staff on facilities.reservation for select to mosque_api
  using (app.at_site('facilities:use', 'facilities:manage', 'reports:read'));
--> statement-breakpoint
create policy asks on facilities.reservation for insert to mosque_api with check (app.at_site('facilities:use'));
--> statement-breakpoint
-- Whoever asked may cancel. The caretaker may cancel for anyone.
create policy cancels on facilities.reservation for update to mosque_api
  using (app.at_site('facilities:use') and asked_by = app.actor())
  with check (app.at_site('facilities:use') and status = 'cancelled');
--> statement-breakpoint
create policy decides on facilities.reservation for update to mosque_api using (app.at_site('facilities:manage'));
--> statement-breakpoint
create function app.keep_closure() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if isempty(new.during) or lower_inf(new.during) or new.ended_at is not null then
      raise exception 'a closure has a start' using errcode = 'check_violation', constraint = 'closure_start';
    end if;
    return new;
  end if;
  if old.ended_at is not null or new.ended_at is null or not old.during @> new.during
     or (to_jsonb(new) - '{during,ended_by,ended_at}'::text[]) is distinct from (to_jsonb(old) - '{during,ended_by,ended_at}'::text[]) then
    raise exception 'a closure can only end early, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_closure before insert or update on facilities.closure
  for each row execute function app.keep_closure();
--> statement-breakpoint
-- One request at a time for each room, so two that overlap get an answer instead of blocking each other.
create function app.place_reservation() returns trigger language plpgsql security definer set search_path = '' as $$
declare r facilities.room;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - '{status,decided_by,decided_at}'::text[])
       is distinct from (to_jsonb(old) - '{status,decided_by,decided_at}'::text[])
       or (old.status, new.status) not in (('asked','approved'), ('asked','declined'), ('asked','cancelled'),
         ('approved','cancelled')) then
      raise exception 'a room booking cannot change that way' using errcode = 'restrict_violation';
    end if;
  else
    select * into r from facilities.room where id = new.room_id for no key update;
    if not coalesce(r.in_use, false) then
      raise exception 'this room is not in use' using errcode = 'check_violation', constraint = 'room_not_in_use';
    end if;
    new.status := 'asked';
  end if;
  if new.status in ('asked','approved') and exists (
    select from facilities.closure c where c.room_id = new.room_id and c.during && tstzrange(new.starts_at, new.ends_at)) then
    raise exception 'this room is closed then' using errcode = 'check_violation', constraint = 'room_closed';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger place_reservation before insert or update on facilities.reservation
  for each row execute function app.place_reservation();
--> statement-breakpoint
alter table facilities.reservation add constraint room_taken
  exclude using gist (room_id with =, tstzrange(starts_at, ends_at) with &&) where (status in ('asked','approved'));
--> statement-breakpoint
-- Equipment. Who borrowed what is for the people who lend it.
create policy staff on facilities.item for select to mosque_api
  using (app.at_site('facilities:use', 'facilities:manage', 'reports:read'));
--> statement-breakpoint
create policy adds on facilities.item for insert to mosque_api with check (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy changes on facilities.item for update to mosque_api using (app.at_site('facilities:manage'));
--> statement-breakpoint
create policy lenders on facilities.loan to mosque_api
  using (app.at_site('facilities:use')) with check (app.at_site('facilities:use'));
--> statement-breakpoint
create function app.keep_loan() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select from facilities.item i where i.id = new.item_id and i.in_use) then
      raise exception 'this item is not in use' using errcode = 'check_violation', constraint = 'item_not_in_use';
    end if;
    return new;
  end if;
  if old.returned_at is not null or new.returned_at is null
     or (to_jsonb(new) - '{returned_to,returned_at}'::text[]) is distinct from (to_jsonb(old) - '{returned_to,returned_at}'::text[]) then
    raise exception 'a loan can only be returned, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_loan before insert or update on facilities.loan
  for each row execute function app.keep_loan();
--> statement-breakpoint
-- Repairs. Anyone who uses the rooms reports. The caretaker assigns and closes.
create policy staff on facilities.issue for select to mosque_api
  using (app.at_site('facilities:use', 'facilities:manage', 'reports:read'));
--> statement-breakpoint
create policy reports on facilities.issue for insert to mosque_api
  with check (app.at_site('facilities:use') and status = 'open');
--> statement-breakpoint
create policy changes on facilities.issue for update to mosque_api using (app.at_site('facilities:manage'));
--> statement-breakpoint
create function app.keep_issue() returns trigger language plpgsql as $$
begin
  if old.status = 'closed' or new.status = 'open'
     or (to_jsonb(new) - '{status,assigned_to,outcome,closed_by,closed_at}'::text[])
        is distinct from (to_jsonb(old) - '{status,assigned_to,outcome,closed_by,closed_at}'::text[]) then
    raise exception 'a report can only be assigned and closed' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_issue before update on facilities.issue
  for each row execute function app.keep_issue();
--> statement-breakpoint
-- Appointments. Anyone signed in may see which times are offered, and never who has one.
create policy staff on facilities.slot for select to mosque_api
  using (app.at_site('appointments:manage', 'reports:read') or app.scope() = 'self');
--> statement-breakpoint
create policy adds on facilities.slot for insert to mosque_api
  with check (app.at_site('appointments:manage') and not taken);
--> statement-breakpoint
create policy changes on facilities.slot for update to mosque_api using (app.at_site('appointments:manage'));
--> statement-breakpoint
create policy mine on facilities.slot for select to mosque_api
  using (app.scope() = 'session' and exists (
    select from facilities.appointment a where a.slot_id = slot.id and a.person_id = app.actor()));
--> statement-breakpoint
create policy job_reads on facilities.slot for select to mosque_worker using (app.scope() = 'job');
--> statement-breakpoint
create policy office on facilities.appointment to mosque_api
  using (app.at_site('appointments:manage')) with check (app.at_site('appointments:manage'));
--> statement-breakpoint
create policy own on facilities.appointment to mosque_api
  using (app.scope() = 'self' and person_id = app.actor())
  with check (app.scope() = 'self' and person_id = app.actor() and helped_by is null and status in ('booked','cancelled'));
--> statement-breakpoint
create policy mine on facilities.appointment for select to mosque_api
  using (app.scope() = 'session' and person_id = app.actor());
--> statement-breakpoint
create policy job_reads on facilities.appointment for select to mosque_worker using (app.scope() = 'job');
--> statement-breakpoint
create function app.keep_slot() returns trigger language plpgsql as $$
begin
  if old.cancelled_at is not null and to_jsonb(new) - 'taken' is distinct from to_jsonb(old) - 'taken'
     or (to_jsonb(new) - '{taken,cancelled_by,cancelled_at}'::text[])
        is distinct from (to_jsonb(old) - '{taken,cancelled_by,cancelled_at}'::text[]) then
    raise exception 'an offered time can only be withdrawn, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_slot before update on facilities.slot
  for each row execute function app.keep_slot();
--> statement-breakpoint
create function app.place_appointment() returns trigger language plpgsql security definer set search_path = '' as $$
declare s facilities.slot;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - '{status,closed_at}'::text[]) is distinct from (to_jsonb(old) - '{status,closed_at}'::text[])
       or old.status <> 'booked' or new.status = 'booked' then
      raise exception 'an appointment can only be cancelled, once' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  -- One request of a person at a time, then one at a time for the slot.
  if new.person_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('appointment:' || new.person_id, 0));
  end if;
  select * into s from facilities.slot where id = new.slot_id for update;
  if s.id is null or s.cancelled_at is not null or s.starts_at <= new.booked_at then
    raise exception 'this time is no longer offered' using errcode = 'check_violation', constraint = 'slot_closed';
  end if;
  if s.taken then
    raise exception 'someone has this time' using errcode = 'check_violation', constraint = 'slot_taken';
  end if;
  -- One coming appointment of each kind, so that nobody holds several while others find none.
  if exists (select from facilities.appointment a join facilities.slot o on o.id = a.slot_id
      where a.person_id = new.person_id and a.status = 'booked' and o.kind = s.kind and o.ends_at > new.booked_at) then
    raise exception 'one coming appointment of each kind' using errcode = 'check_violation', constraint = 'appointment_one_each';
  end if;
  new.status := 'booked';
  new.until := s.ends_at;
  return new;
end $$;
--> statement-breakpoint
create trigger place_appointment before insert or update on facilities.appointment
  for each row execute function app.place_appointment();
--> statement-breakpoint
create function app.show_taken() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update facilities.slot set taken = (new.status = 'booked') where id = new.slot_id;
  if not found then raise exception 'the offered time was not updated'; end if;
  return null;
end $$;
--> statement-breakpoint
create trigger show_taken after insert or update on facilities.appointment
  for each row execute function app.show_taken();
--> statement-breakpoint
create policy visiting on identity.person for select to mosque_api using (
  app.at_site('appointments:manage') and exists (
    select from facilities.appointment a where a.person_id = person.id and a.mosque_id = app.mosque()));
--> statement-breakpoint
-- A report counts shifts. It opens no list of people.
create policy totals on participation.shift for select to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.at_site('reports:read'));
--> statement-breakpoint
-- Privileges.
grant usage on schema facilities to mosque_api, mosque_worker;
--> statement-breakpoint
grant select, insert on all tables in schema facilities to mosque_api;
--> statement-breakpoint
grant update (name, holds, notes, in_use) on facilities.room to mosque_api;
--> statement-breakpoint
grant update (during, ended_by, ended_at) on facilities.closure to mosque_api;
--> statement-breakpoint
grant update (status, decided_by, decided_at) on facilities.reservation to mosque_api;
--> statement-breakpoint
grant update (name, kept_at, in_use) on facilities.item to mosque_api;
--> statement-breakpoint
grant update (returned_to, returned_at) on facilities.loan to mosque_api;
--> statement-breakpoint
grant update (status, assigned_to, outcome, closed_by, closed_at) on facilities.issue to mosque_api;
--> statement-breakpoint
grant update (cancelled_by, cancelled_at) on facilities.slot to mosque_api;
--> statement-breakpoint
grant update (status, closed_at) on facilities.appointment to mosque_api;
--> statement-breakpoint
grant select on facilities.slot to mosque_worker;
--> statement-breakpoint
-- The worker never needs a name or number that someone gave.
grant select (id, org_id, mosque_id, slot_id, person_id, status, booked_at, closed_at, until) on facilities.appointment to mosque_worker;
--> statement-breakpoint
-- Retention: who came or borrowed something is removed after 90 days.
grant select (id, returned_at) on facilities.loan to mosque_worker;
--> statement-breakpoint
grant delete on facilities.appointment, facilities.loan to mosque_worker;
--> statement-breakpoint
create policy clean_up on facilities.appointment to mosque_worker
  using (app.scope() = 'cleanup' and until < now() - interval '90 days') with check (false);
--> statement-breakpoint
create policy clean_up on facilities.loan to mosque_worker
  using (app.scope() = 'cleanup' and returned_at < now() - interval '90 days') with check (false);
--> statement-breakpoint
create policy only_clean_up on facilities.appointment as restrictive for delete to mosque_worker
  using (app.scope() = 'cleanup');
--> statement-breakpoint
create policy only_clean_up on facilities.loan as restrictive for delete to mosque_worker
  using (app.scope() = 'cleanup');
