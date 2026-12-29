-- Rules for classes and the records of children. A role alone opens nothing here: a teacher also
-- needs a class, and a guardian needs a verified link. Both end on a date, or at once.
create function app.time() returns timestamptz language sql stable parallel safe
  return nullif(current_setting('app.time', true), '')::timestamptz;
--> statement-breakpoint
do $$
declare name text;
begin
  foreach name in array '{course,lesson,teaching,child,enrolment,introduction,guardian_link,attendance,note}'::text[] loop
    execute format('alter table education.%I enable row level security', name);
    execute format('alter table education.%I force row level security', name);
    -- Nothing here opens a row of another site, whatever another policy says.
    execute format($p$create policy one_site on education.%I as restrictive to mosque_api, mosque_worker, mosque_owner
      using ((org_id = app.org() and mosque_id = app.mosque()) or app.scope() in ('session','cleanup'))
      with check (org_id = app.org() and mosque_id = app.mosque())$p$, name);
    execute format($p$create policy kept on education.%I to mosque_owner
      using (app.scope() in ('staff','self','session')) with check (app.scope() in ('staff','self'))$p$, name);
  end loop;
end $$;
--> statement-breakpoint
-- The questions below run as the owner, so that no policy has to ask another policy. Without a
-- time in the context every comparison is unknown, and the answer is no.
create function app.teaches(the_course uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.at_site('education:teach') and exists (
    select from education.teaching t where t.course_id = the_course and t.person_id = app.actor()
      and t.ended_at is null and t.until > app.time())
$$;
--> statement-breakpoint
create function app.teaches_child(the_child uuid, the_course uuid default null) returns boolean language sql stable security definer set search_path = '' as $$
  select app.at_site('education:teach') and exists (
    select from education.enrolment e where e.child_id = the_child and e.ended_at is null
      and (the_course is null or e.course_id = the_course) and app.teaches(e.course_id))
$$;
--> statement-breakpoint
create function app.guards(the_child uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.scope() in ('self','session') and exists (
    select from education.guardian_link l where l.child_id = the_child and l.person_id = app.actor()
      and l.ended_at is null and l.until > app.time())
$$;
--> statement-breakpoint
-- A guardian sees a class while one of their children has ever been in it.
create function app.follows(the_course uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.scope() in ('self','session') and exists (
    select from education.enrolment e where e.course_id = the_course and app.guards(e.child_id))
$$;
--> statement-breakpoint
-- The account of a guardian of a child in one of the actor's classes.
create function app.reachable_guardian(the_person uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.at_site('education:teach') and exists (
    select from education.guardian_link l where l.person_id = the_person
      and l.ended_at is null and l.until > app.time() and app.teaches_child(l.child_id))
$$;
--> statement-breakpoint
revoke execute on function app.teaches(uuid), app.teaches_child(uuid, uuid), app.guards(uuid), app.follows(uuid), app.reachable_guardian(uuid) from public;
--> statement-breakpoint
grant execute on function app.teaches(uuid), app.teaches_child(uuid, uuid), app.guards(uuid), app.follows(uuid), app.reachable_guardian(uuid) to mosque_api;
--> statement-breakpoint
-- Classes and lessons. The safeguarding lead arranges them.
create policy lead on education.course to mosque_api
  using (app.at_site('education:safeguard')) with check (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy teacher on education.course for select to mosque_api using (app.teaches(id));
--> statement-breakpoint
create policy guardian on education.course for select to mosque_api using (app.follows(id));
--> statement-breakpoint
create policy lead on education.lesson to mosque_api
  using (app.at_site('education:safeguard')) with check (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy teacher on education.lesson for select to mosque_api using (app.teaches(course_id));
--> statement-breakpoint
create policy guardian on education.lesson for select to mosque_api using (app.follows(course_id));
--> statement-breakpoint
create function app.keep_lesson() returns trigger language plpgsql as $$
begin
  if old.cancelled_at is not null or new.cancelled_at is null
     or (to_jsonb(new) - '{cancelled_at,cancelled_by}'::text[]) is distinct from (to_jsonb(old) - '{cancelled_at,cancelled_by}'::text[]) then
    raise exception 'a lesson can only be cancelled, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_lesson before update on education.lesson for each row execute function app.keep_lesson();
--> statement-breakpoint
-- Teaching, links and places in a class end once and never start again. A new start is a new row.
create function app.end_once() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.ended_at is not null then
      raise exception 'this starts now' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if old.ended_at is not null or new.ended_at is null
     or (to_jsonb(new) - '{ended_at,ended_by}'::text[]) is distinct from (to_jsonb(old) - '{ended_at,ended_by}'::text[]) then
    raise exception 'this can only be ended, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger end_once before insert or update on education.teaching for each row execute function app.end_once();
--> statement-breakpoint
create trigger end_once before insert or update on education.enrolment for each row execute function app.end_once();
--> statement-breakpoint
create trigger end_once before insert or update on education.guardian_link for each row execute function app.end_once();
--> statement-breakpoint
create policy lead_reads on education.teaching for select to mosque_api using (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy lead_adds on education.teaching for insert to mosque_api
  with check (app.at_site('education:safeguard') and assigned_by = app.actor());
--> statement-breakpoint
-- A new row passes when any one rule accepts it, so each rule names its permission again.
create policy lead_ends on education.teaching for update to mosque_api
  using (app.at_site('education:safeguard'))
  with check (app.at_site('education:safeguard') and ended_by = app.actor());
--> statement-breakpoint
create policy own on education.teaching for select to mosque_api
  using (app.at_site('education:teach') and person_id = app.actor());
--> statement-breakpoint
-- A write by a teacher holds this row, so that ending the assignment waits for it and wins.
create policy own_hold on education.teaching for update to mosque_api
  using (app.at_site('education:teach') and person_id = app.actor()) with check (false);
--> statement-breakpoint
-- Children.
create policy lead on education.child to mosque_api
  using (app.at_site('education:safeguard')) with check (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy teacher on education.child for select to mosque_api using (app.teaches_child(id));
--> statement-breakpoint
create policy guardian on education.child for select to mosque_api using (app.guards(id));
--> statement-breakpoint
create policy lead on education.enrolment to mosque_api
  using (app.at_site('education:safeguard')) with check (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy teacher on education.enrolment for select to mosque_api using (ended_at is null and app.teaches(course_id));
--> statement-breakpoint
create policy guardian on education.enrolment for select to mosque_api using (app.guards(child_id));
--> statement-breakpoint
-- The day a child leaves the last class starts the year after which the record is erased. Holding
-- the child makes two endings at the same moment see each other.
create function app.note_leaving() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform from education.child where id = new.child_id for no key update;
  update education.child set left_at = case
    when exists (select from education.enrolment e where e.child_id = new.child_id and e.ended_at is null) then null
    else new.ended_at end
  where id = new.child_id;
  if not found then raise exception 'the child was not updated'; end if;
  return null;
end $$;
--> statement-breakpoint
create trigger note_leaving after insert or update on education.enrolment for each row execute function app.note_leaving();
--> statement-breakpoint
-- Introductions. The person sees their own code. The lead can use a live one.
create policy own on education.introduction to mosque_api
  using (app.scope() = 'self' and person_id = app.actor())
  with check (app.scope() = 'self' and person_id = app.actor() and expires_at <= app.time() + interval '1 day');
--> statement-breakpoint
create policy lead on education.introduction for select to mosque_api
  using (app.at_site('education:safeguard') and expires_at > app.time());
--> statement-breakpoint
-- Guardian links. Nobody verifies themselves: a rule on the table says so as well.
create policy lead_reads on education.guardian_link for select to mosque_api using (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy lead_adds on education.guardian_link for insert to mosque_api
  with check (app.at_site('education:safeguard') and verified_by = app.actor());
--> statement-breakpoint
create policy lead_ends on education.guardian_link for update to mosque_api
  using (app.at_site('education:safeguard'))
  with check (app.at_site('education:safeguard') and ended_by = app.actor());
--> statement-breakpoint
create policy own on education.guardian_link for select to mosque_api
  using (app.scope() in ('self','session') and person_id = app.actor() and ended_at is null and until > app.time());
--> statement-breakpoint
-- A teacher needs someone to call about a child in their class.
create policy teacher on education.guardian_link for select to mosque_api
  using (ended_at is null and until > app.time() and app.teaches_child(child_id));
--> statement-breakpoint
create policy introduced on identity.person for select to mosque_api using (
  app.at_site('education:safeguard') and (
    exists (select from education.introduction i where i.person_id = person.id)
    or exists (select from education.guardian_link l where l.person_id = person.id)));
--> statement-breakpoint
create policy guardians on identity.person for select to mosque_api using (app.reachable_guardian(id));
--> statement-breakpoint
-- Attendance. Only the teachers of the class and the guardians of the child.
create policy teacher on education.attendance to mosque_api
  using (app.teaches_child(child_id, course_id))
  with check (app.teaches_child(child_id, course_id) and marked_by = app.actor());
--> statement-breakpoint
create policy guardian on education.attendance for select to mosque_api using (app.guards(child_id));
--> statement-breakpoint
create function app.keep_attendance() returns trigger language plpgsql security definer set search_path = '' as $$
declare l education.lesson;
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - '{mark,marked_by,marked_at}'::text[])
     is distinct from (to_jsonb(old) - '{mark,marked_by,marked_at}'::text[]) then
    raise exception 'only the mark can change' using errcode = 'restrict_violation';
  end if;
  select * into l from education.lesson where id = new.lesson_id for share;
  if l.cancelled_at is not null then
    raise exception 'this lesson was cancelled' using errcode = 'check_violation', constraint = 'lesson_was_cancelled';
  end if;
  if l.starts_at > new.marked_at + interval '1 hour' then
    raise exception 'this lesson has not begun' using errcode = 'check_violation', constraint = 'lesson_not_begun';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_attendance before insert or update on education.attendance
  for each row execute function app.keep_attendance();
--> statement-breakpoint
-- Notes. A private note is for the teachers of the class and the safeguarding lead.
create policy lead on education.note for select to mosque_api using (app.at_site('education:safeguard'));
--> statement-breakpoint
create policy teacher on education.note for select to mosque_api using (app.teaches_child(child_id, course_id));
--> statement-breakpoint
create policy writes on education.note for insert to mosque_api
  with check (app.teaches_child(child_id, course_id) and written_by = app.actor() and withdrawn_at is null);
--> statement-breakpoint
create policy withdraws on education.note for update to mosque_api
  using (app.at_site('education:safeguard') or (written_by = app.actor() and app.teaches_child(child_id, course_id)))
  with check (withdrawn_by = app.actor() and app.at_site('education:safeguard','education:teach'));
--> statement-breakpoint
create policy guardian on education.note for select to mosque_api
  using (audience = 'guardians' and withdrawn_at is null and app.guards(child_id));
--> statement-breakpoint
-- Said twice on purpose: outside the staff workspace a private note does not exist.
create policy never_private on education.note as restrictive for select to mosque_api
  using (app.scope() = 'staff' or (audience = 'guardians' and withdrawn_at is null));
--> statement-breakpoint
create function app.keep_note() returns trigger language plpgsql as $$
begin
  if old.withdrawn_at is not null or new.withdrawn_at is null
     or (to_jsonb(new) - '{withdrawn_at,withdrawn_by}'::text[]) is distinct from (to_jsonb(old) - '{withdrawn_at,withdrawn_by}'::text[]) then
    raise exception 'a note can only be withdrawn, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_note before update on education.note for each row execute function app.keep_note();
--> statement-breakpoint
-- Privileges.
grant usage on schema education to mosque_api, mosque_worker;
--> statement-breakpoint
grant select, insert on all tables in schema education to mosque_api;
--> statement-breakpoint
grant update (name, place) on education.course to mosque_api;
--> statement-breakpoint
grant update (cancelled_at, cancelled_by) on education.lesson to mosque_api;
--> statement-breakpoint
grant update (ended_at, ended_by) on education.teaching, education.enrolment, education.guardian_link to mosque_api;
--> statement-breakpoint
grant update (name, pickup) on education.child to mosque_api;
--> statement-breakpoint
grant update (code, expires_at) on education.introduction to mosque_api;
--> statement-breakpoint
grant update (mark, marked_by, marked_at) on education.attendance to mosque_api;
--> statement-breakpoint
grant update (withdrawn_at, withdrawn_by) on education.note to mosque_api;
--> statement-breakpoint
-- Retention. Erasing a child erases the links, places, attendance and notes with it. The worker
-- reads nothing else here.
grant select (id, left_at), delete on education.child to mosque_worker;
--> statement-breakpoint
grant select (id, expires_at), delete on education.introduction to mosque_worker;
--> statement-breakpoint
create policy clean_up on education.child to mosque_worker
  using (app.scope() = 'cleanup' and left_at < now() - interval '365 days') with check (false);
--> statement-breakpoint
create policy clean_up on education.introduction to mosque_worker
  using (app.scope() = 'cleanup' and expires_at < now() - interval '1 day') with check (false);
