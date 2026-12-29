-- Rules for events, bookings, shifts and message choices.
-- Tables about people also ask which permission the work was opened with, so that access to a site
-- for one reason does not open its list of people for another.
create function app.purpose() returns text language sql stable parallel safe
  return coalesce(current_setting('app.purpose', true), '');
--> statement-breakpoint
-- Which optional services are on. Kept from the recorded decisions, never set by hand.
create function app.show_services() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update pub.site set services = array(
    select m.module from registry.module_state m where m.mosque_id = new.mosque_id and m.enabled order by 1)
  where mosque_id = new.mosque_id;
  if not found then raise exception 'the public copy was not updated'; end if;
  return null;
end $$;
--> statement-breakpoint
create policy kept on pub.site to mosque_owner
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create trigger show_services after insert or update on registry.module_state
  for each row execute function app.show_services();
--> statement-breakpoint
alter table registry.module_state no force row level security;
--> statement-breakpoint
alter table pub.site no force row level security;
--> statement-breakpoint
update pub.site s set services = array(
  select m.module from registry.module_state m where m.mosque_id = s.mosque_id and m.enabled order by 1);
--> statement-breakpoint
alter table pub.site force row level security;
--> statement-breakpoint
alter table registry.module_state force row level security;
--> statement-breakpoint
create policy rounds on registry.module_state for select to mosque_worker using (app.scope() = 'relay');
--> statement-breakpoint
-- Events. A second person approves everything visitors will read, and it is fixed from then on.
select app.protect_site('content.event');
--> statement-breakpoint
select app.protect_site('content.occurrence');
--> statement-breakpoint
create function app.keep_event() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'content.event is kept as a record' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.version <> 1 then
      raise exception 'an event starts as a draft' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if old.status <> 'draft' then
    raise exception 'an event that was decided cannot change' using errcode = 'restrict_violation';
  end if;
  if new.status <> 'draft' then
    if (to_jsonb(new) - '{status,approved_by,approved_at}'::text[])
       is distinct from (to_jsonb(old) - '{status,approved_by,approved_at}'::text[]) then
      raise exception 'a decision cannot change the event' using errcode = 'restrict_violation';
    end if;
  elsif new.version <> old.version + 1 or not new.writers @> old.writers
     or (new.id, new.org_id, new.mosque_id, new.author_id) is distinct from
        (old.id, old.org_id, old.mosque_id, old.author_id) then
    raise exception 'an edit makes the next version of the same event' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_event before insert or update or delete on content.event
  for each row execute function app.keep_event();
--> statement-breakpoint
create trigger keep_truncate before truncate on content.event
  for each statement execute function app.refuse_change();
--> statement-breakpoint
create function app.keep_occurrence() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'content.occurrence is kept as a record' using errcode = 'restrict_violation';
  end if;
  if old.cancelled_at is not null or new.cancelled_at is null
     or (to_jsonb(new) - '{cancelled_at,cancelled_by}'::text[])
        is distinct from (to_jsonb(old) - '{cancelled_at,cancelled_by}'::text[]) then
    raise exception 'a date can only be cancelled, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_occurrence before update or delete on content.occurrence
  for each row execute function app.keep_occurrence();
--> statement-breakpoint
create trigger keep_truncate before truncate on content.occurrence
  for each statement execute function app.refuse_change();
--> statement-breakpoint
-- The public copy always comes from the approved event itself.
create function app.publish_occurrence() returns trigger language plpgsql security definer set search_path = '' as $$
declare e content.event;
begin
  if tg_op = 'UPDATE' then
    update pub.occurrence set cancelled = true where occurrence_id = new.id;
    if not found then raise exception 'the public copy was not updated'; end if;
    return null;
  end if;
  select * into e from content.event where id = new.event_id;
  if e.status is distinct from 'approved' or new.cancelled_at is not null then
    raise exception 'only an approved event has dates' using errcode = 'restrict_violation';
  end if;
  insert into pub.occurrence (occurrence_id, event_id, mosque_id, org_id, kind, audience, words, venue, access,
    local_date, starts_at, ends_at, capacity, max_seats, offer_minutes)
  values (new.id, e.id, e.mosque_id, e.org_id, e.kind, e.audience, e.words, e.venue, e.access,
    new.local_date, new.starts_at, new.ends_at, e.capacity, e.max_seats, e.offer_minutes);
  return null;
end $$;
--> statement-breakpoint
create trigger publish_occurrence after insert or update on content.occurrence
  for each row execute function app.publish_occurrence();
--> statement-breakpoint
alter table pub.occurrence enable row level security;
--> statement-breakpoint
alter table pub.occurrence force row level security;
--> statement-breakpoint
create policy kept on pub.occurrence to mosque_owner
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','self','job'))
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','self','job'));
--> statement-breakpoint
create policy visitors on pub.occurrence for select to mosque_public
  using (exists (select from pub.site s where s.mosque_id = occurrence.mosque_id and 'community' = any(s.services)));
--> statement-breakpoint
create policy at_site on pub.occurrence for select to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','self'));
--> statement-breakpoint
create policy mine on pub.occurrence for select to mosque_api
  using (app.scope() = 'session' and exists (
    select from participation.registration r where r.occurrence_id = occurrence.occurrence_id and r.person_id = app.actor()));
--> statement-breakpoint
create policy job_reads on pub.occurrence for select to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job');
--> statement-breakpoint
-- Bookings.
alter table participation.registration enable row level security;
--> statement-breakpoint
alter table participation.registration force row level security;
--> statement-breakpoint
create policy coordinator on participation.registration to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'participation:manage')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'participation:manage'
    and status in ('booked','waiting','cancelled'));
--> statement-breakpoint
create policy own on participation.registration to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and person_id = app.actor() and app.scope() = 'self')
  with check (org_id = app.org() and mosque_id = app.mosque() and person_id = app.actor() and app.scope() = 'self'
    and helped_by is null and status in ('booked','waiting','cancelled'));
--> statement-breakpoint
create policy mine on participation.registration for select to mosque_api
  using (person_id = app.actor() and app.scope() = 'session');
--> statement-breakpoint
create policy job on participation.registration to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job' and status in ('offered','lapsed'));
--> statement-breakpoint
-- One request at a time looks at the counts of a date. It gets places, or a place in the queue.
create function app.place_booking() returns trigger language plpgsql security definer set search_path = '' as $$
declare o pub.occurrence;
begin
  select * into o from pub.occurrence where occurrence_id = new.occurrence_id for update;
  if o.capacity is null then
    raise exception 'nobody needs to book this date' using errcode = 'check_violation', constraint = 'booking_not_needed';
  end if;
  if o.cancelled then
    raise exception 'this date was cancelled' using errcode = 'check_violation', constraint = 'booking_cancelled';
  end if;
  if o.starts_at <= new.joined_at then
    raise exception 'this date has started' using errcode = 'check_violation', constraint = 'booking_started';
  end if;
  if new.seats > o.max_seats then
    raise exception 'too many places in one booking' using errcode = 'check_violation', constraint = 'booking_seats';
  end if;
  new.until := o.ends_at;
  new.status := case when o.waiting = 0 and o.taken + new.seats <= o.capacity then 'booked' else 'waiting' end;
  return new;
end $$;
--> statement-breakpoint
create trigger place_booking before insert on participation.registration
  for each row execute function app.place_booking();
--> statement-breakpoint
create function app.move_booking() returns trigger language plpgsql as $$
begin
  if (to_jsonb(new) - '{status,offer_ends_at,closed_at}'::text[])
     is distinct from (to_jsonb(old) - '{status,offer_ends_at,closed_at}'::text[])
     or (old.status, new.status) not in (('waiting','offered'), ('waiting','cancelled'), ('offered','booked'),
       ('offered','cancelled'), ('offered','lapsed'), ('booked','cancelled')) then
    raise exception 'a booking cannot change that way' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger move_booking before update on participation.registration
  for each row execute function app.move_booking();
--> statement-breakpoint
-- The counts follow every change. A check on the date refuses more places than there are.
create function app.count_places() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update pub.occurrence set
    taken = taken + case when new.status in ('offered','booked') then new.seats else 0 end
      - case when tg_op = 'UPDATE' and old.status in ('offered','booked') then old.seats else 0 end,
    waiting = waiting + case when new.status = 'waiting' then new.seats else 0 end
      - case when tg_op = 'UPDATE' and old.status = 'waiting' then old.seats else 0 end
  where occurrence_id = new.occurrence_id;
  if not found then raise exception 'the count was not updated'; end if;
  return null;
end $$;
--> statement-breakpoint
create trigger count_places after insert or update on participation.registration
  for each row execute function app.count_places();
--> statement-breakpoint
-- Shifts. Anyone signed in may see what help is needed. Who helps is for the coordinator.
create extension if not exists btree_gist;
--> statement-breakpoint
alter table participation.shift enable row level security;
--> statement-breakpoint
alter table participation.shift force row level security;
--> statement-breakpoint
create policy coordinator on participation.shift to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'shifts:manage')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'shifts:manage');
--> statement-breakpoint
create policy at_site on participation.shift for select to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'self');
--> statement-breakpoint
create policy mine on participation.shift for select to mosque_api
  using (app.scope() = 'session' and exists (
    select from participation.helper h where h.shift_id = shift.id and h.person_id = app.actor()));
--> statement-breakpoint
create policy job_reads on participation.shift for select to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job');
--> statement-breakpoint
create policy kept on participation.shift to mosque_owner
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','self'))
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() in ('staff','self'));
--> statement-breakpoint
create function app.keep_shift() returns trigger language plpgsql as $$
begin
  if (old.cancelled_at is not null and to_jsonb(new) - 'confirmed' is distinct from to_jsonb(old) - 'confirmed')
     or (to_jsonb(new) - '{people,confirmed,calls,called_at,cancelled_at,cancelled_by}'::text[])
        is distinct from (to_jsonb(old) - '{people,confirmed,calls,called_at,cancelled_at,cancelled_by}'::text[]) then
    raise exception 'a shift keeps its time and place' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_shift before update on participation.shift
  for each row execute function app.keep_shift();
--> statement-breakpoint
alter table participation.helper enable row level security;
--> statement-breakpoint
alter table participation.helper force row level security;
--> statement-breakpoint
create policy coordinator on participation.helper to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'shifts:manage')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff' and app.purpose() = 'shifts:manage');
--> statement-breakpoint
create policy own on participation.helper to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and person_id = app.actor() and app.scope() = 'self')
  with check (org_id = app.org() and mosque_id = app.mosque() and person_id = app.actor() and app.scope() = 'self'
    and status in ('asked','withdrawn'));
--> statement-breakpoint
create policy mine on participation.helper for select to mosque_api
  using (person_id = app.actor() and app.scope() = 'session');
--> statement-breakpoint
create policy job_reads on participation.helper for select to mosque_worker
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'job');
--> statement-breakpoint
-- One person, one place at a time, at every mosque together.
alter table participation.helper add constraint helper_overlap
  exclude using gist (person_id with =, during with &&) where (status in ('asked','confirmed'));
--> statement-breakpoint
create function app.move_helper() returns trigger language plpgsql security definer set search_path = '' as $$
declare s participation.shift;
begin
  if tg_op = 'INSERT' then
    -- One request of a person at a time. Two that check for overlaps together can block each other.
    perform pg_advisory_xact_lock(hashtextextended('helper:' || new.person_id, 0));
    select * into s from participation.shift where id = new.shift_id for share;
    if s.id is null or s.cancelled_at is not null or s.starts_at <= new.asked_at then
      raise exception 'this shift is closed' using errcode = 'check_violation', constraint = 'shift_closed';
    end if;
    new.during := tstzrange(s.starts_at, s.ends_at, '[)');
    new.status := 'asked';
    return new;
  end if;
  if (to_jsonb(new) - '{status,decided_at,decided_by}'::text[])
     is distinct from (to_jsonb(old) - '{status,decided_at,decided_by}'::text[])
     or (old.status, new.status) not in (('asked','confirmed'), ('asked','declined'), ('asked','withdrawn'),
       ('asked','released'), ('confirmed','withdrawn'), ('confirmed','released')) then
    raise exception 'a place on a shift cannot change that way' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger move_helper before insert or update on participation.helper
  for each row execute function app.move_helper();
--> statement-breakpoint
create function app.count_helpers() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (old.status = 'confirmed') <> (new.status = 'confirmed') then
    update participation.shift set confirmed = confirmed + case when new.status = 'confirmed' then 1 else -1 end
      where id = new.shift_id;
    if not found then raise exception 'the count was not updated'; end if;
  end if;
  return null;
end $$;
--> statement-breakpoint
create trigger count_helpers after update on participation.helper
  for each row execute function app.count_helpers();
--> statement-breakpoint
-- People. A coordinator sees the names of those who booked or offered help at this site.
create policy taking_part on identity.person for select to mosque_api using (
  app.scope() = 'staff' and (
    (app.purpose() = 'participation:manage' and exists (
      select from participation.registration r where r.person_id = person.id and r.mosque_id = app.mosque()))
    or (app.purpose() = 'shifts:manage' and exists (
      select from participation.helper h where h.person_id = person.id and h.mosque_id = app.mosque()))));
--> statement-breakpoint
-- Message choices belong to the person. Staff have no way to read or change them.
alter table registry.consent enable row level security;
--> statement-breakpoint
alter table registry.consent force row level security;
--> statement-breakpoint
create policy own on registry.consent to mosque_api
  using (person_id = app.actor() and app.scope() in ('session','self'))
  with check (person_id = app.actor() and app.scope() in ('session','self'));
--> statement-breakpoint
-- The link in a message can end that one choice, and nothing else.
create policy by_link on registry.consent for select to mosque_api
  using (app.scope() = 'stop' and stop_token = app.credential());
--> statement-breakpoint
create policy stop_by_link on registry.consent for update to mosque_api
  using (app.scope() = 'stop' and stop_token = app.credential())
  with check (app.scope() = 'stop' and stop_token = app.credential() and not wanted and source = 'link');
--> statement-breakpoint
create policy by_choice on registry.organisation for select to mosque_api
  using (app.scope() in ('stop','session') and exists (select from registry.consent c where c.org_id = organisation.id));
--> statement-breakpoint
create policy job_reads on registry.consent for select to mosque_worker
  using (app.scope() = 'job' and org_id = app.org() and wanted);
--> statement-breakpoint
create policy job_reads_by_choice on identity.person for select to mosque_worker
  using (app.scope() = 'job' and exists (
    select from registry.consent c where c.person_id = person.id and c.channel = 'email'));
--> statement-breakpoint
alter table identity.device enable row level security;
--> statement-breakpoint
alter table identity.device force row level security;
--> statement-breakpoint
create policy own on identity.device to mosque_api
  using (person_id = app.actor() and app.scope() in ('session','self'))
  with check (person_id = app.actor() and app.scope() in ('session','self'));
--> statement-breakpoint
-- A browser belongs to whoever used it last. Its address cannot be guessed.
create policy kept on identity.device to mosque_owner using (true) with check (false);
--> statement-breakpoint
create function app.take_device() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from identity.device where endpoint = new.endpoint;
  return new;
end $$;
--> statement-breakpoint
create trigger take_device before insert on identity.device
  for each row execute function app.take_device();
--> statement-breakpoint
create function app.drop_devices() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from identity.device where person_id = new.id;
  return null;
end $$;
--> statement-breakpoint
create trigger drop_devices after update of disabled_at on identity.person
  for each row when (new.disabled_at is not null) execute function app.drop_devices();
--> statement-breakpoint
create policy job_by_choice on identity.device to mosque_worker
  using (app.scope() = 'job' and exists (
    select from registry.consent c where c.person_id = device.person_id and c.channel = 'push'))
  with check (false);
--> statement-breakpoint
-- Privileges.
grant usage on schema participation to mosque_api, mosque_worker;
--> statement-breakpoint
grant select on pub.occurrence to mosque_public, mosque_api, mosque_worker;
--> statement-breakpoint
grant select, insert, update on content.event to mosque_api;
--> statement-breakpoint
grant select, insert on content.occurrence to mosque_api;
--> statement-breakpoint
grant update (cancelled_at, cancelled_by) on content.occurrence to mosque_api;
--> statement-breakpoint
grant select, insert on participation.registration, participation.shift, participation.helper to mosque_api;
--> statement-breakpoint
grant update (status, offer_ends_at, closed_at) on participation.registration to mosque_api, mosque_worker;
--> statement-breakpoint
grant update (people, calls, called_at, cancelled_at, cancelled_by) on participation.shift to mosque_api;
--> statement-breakpoint
grant update (status, decided_at, decided_by) on participation.helper to mosque_api;
--> statement-breakpoint
grant select, insert on registry.consent to mosque_api;
--> statement-breakpoint
grant update (wanted, source, changed_at) on registry.consent to mosque_api;
--> statement-breakpoint
grant select, insert, delete on identity.device to mosque_api;
--> statement-breakpoint
-- The worker never needs the name or number that someone gave at the counter.
grant select (id, org_id, mosque_id, occurrence_id, person_id, seats, status, joined_at, offer_ends_at, closed_at, until)
  on participation.registration to mosque_worker;
--> statement-breakpoint
grant select on participation.shift, registry.consent to mosque_worker;
--> statement-breakpoint
grant select (id, org_id, mosque_id, shift_id, person_id, during, status, asked_at, decided_at)
  on participation.helper to mosque_worker;
--> statement-breakpoint
grant select, delete on identity.device to mosque_worker;
--> statement-breakpoint
-- Retention: who took part is removed 90 days after the event or the shift. The totals stay.
grant delete on participation.registration, participation.helper to mosque_worker;
--> statement-breakpoint
create policy clean_up on participation.registration to mosque_worker
  using (app.scope() = 'cleanup' and until < now() - interval '90 days') with check (false);
--> statement-breakpoint
create policy clean_up on participation.helper to mosque_worker
  using (app.scope() = 'cleanup' and upper(during) < now() - interval '90 days') with check (false);
--> statement-breakpoint
create policy only_clean_up on participation.registration as restrictive for delete to mosque_worker
  using (app.scope() = 'cleanup');
