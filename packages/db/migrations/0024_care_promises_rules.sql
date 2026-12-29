-- What an independent review of private help found: one unanswered call ended every reminder, one
-- person with two roles could open any case alone, and notes stayed after a request was taken back.

-- Somebody whose account was closed helps nobody. Read by the function below, as the owner.
create policy staffed on identity.person for select to mosque_owner
  using (exists (select from registry.role_grant g where g.person_id = person.id
    and g.role in ('care_lead','caseworker','care_reviewer') and g.revoked_at is null));
--> statement-breakpoint
-- A lead cannot give a case to themselves, so the volunteer must be somebody else, and whoever
-- reviews must be somebody else than the volunteer.
create or replace function app.help_staffed(the_mosque uuid, moment timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  with here as (
    select g.role, g.person_id from registry.role_grant g join identity.person p on p.id = g.person_id
    where g.mosque_id = the_mosque and g.role in ('care_lead','caseworker','care_reviewer')
      and g.revoked_at is null and g.expires_at > moment and p.disabled_at is null)
  select exists (
    select from here l join here c on c.person_id <> l.person_id join here r on r.person_id <> c.person_id
    where l.role = 'care_lead' and c.role = 'caseworker' and r.role = 'care_reviewer')
$$;
--> statement-breakpoint
-- Whether one more form fits, so that the page never offers a form that would be refused.
create function app.help_room(the_mosque uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select count(*) from care.request r
    where r.mosque_id = the_mosque and r.stage = 'waiting' and not r.by_phone) < 100
$$;
--> statement-breakpoint
-- On how many days the volunteer rang in vain since they got the case. A line counts only when it
-- was written on a day that suits the person, after their safe time began. Three lines in one
-- minute are one try.
create function app.tries(the_request uuid, who uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(distinct l.moment::date)::int
    from care.request r
    join registry.mosque m on m.id = r.mosque_id
    join care.assignment a on a.request_id = r.id and a.person_id = who and a.ended_at is null
    join care.entry e on e.request_id = r.id and e.written_by = who and e.kind = 'no_answer' and e.id > a.id
    cross join lateral (select e.written_at at time zone m.zone as moment) l
   where r.id = the_request and extract(isodow from l.moment)::int = any(r.safe_days)
     and to_char(l.moment, 'HH24:MI') >= r.safe_from
$$;
--> statement-breakpoint
create function app.my_tries(the_request uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select case when app.works_on(the_request) then app.tries(the_request, app.actor()) else 0 end
$$;
--> statement-breakpoint
-- Everything that moves a case first holds its request. An assignment that ends would otherwise be
-- held first, and two people could wait for each other.
create function app.hold_case(the_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if app.works_on(the_request) then
    perform from care.request where id = the_request for no key update;
  end if;
end $$;
--> statement-breakpoint
-- How many people wait, for whoever is about to switch the service off. Never who.
create function app.open_cases() returns integer
language sql stable security definer set search_path = '' as $$
  select case when app.at_site('site:modules') then (
    select count(*)::int from care.request r
     where r.mosque_id = app.mosque() and r.stage in ('waiting','working','review')) else 0 end
$$;
--> statement-breakpoint
revoke execute on function app.help_room(uuid), app.tries(uuid, uuid), app.my_tries(uuid), app.hold_case(uuid), app.open_cases() from public;
--> statement-breakpoint
grant execute on function app.help_room(uuid), app.my_tries(uuid), app.hold_case(uuid), app.open_cases() to mosque_api;
--> statement-breakpoint
create or replace function app.start_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.stage <> 'waiting' or new.final
     or num_nonnulls(new.called_at, new.spoke_at, new.told, new.closed_at, new.withdrawn_at) > 0 then
    raise exception 'a request starts by waiting' using errcode = 'restrict_violation';
  end if;
  -- A flood of invented requests must not bury the real ones. The number stays on the page.
  if not new.by_phone and not app.help_room(new.mosque_id) then
    raise exception 'too many requests are waiting' using errcode = 'check_violation', constraint = 'request_queue_full';
  end if;
  return new;
end $$;
--> statement-breakpoint
-- Taking a request back erases who asked and everything that was written about it, also while a
-- review waits. A later restore leaves it out.
create or replace function app.withdraw_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    if new.withdrawn_at is not distinct from old.withdrawn_at then return new; end if;
    if old.stage not in ('waiting','working','review') then
      raise exception 'this request cannot be taken back' using errcode = 'check_violation', constraint = 'request_not_open';
    end if;
    new.stage := 'withdrawn';
    new.call_name := null;
    return new;
  end if;
  if new.withdrawn_at is null or old.withdrawn_at is not null then return null; end if;
  delete from care.contact where request_id = new.id;
  delete from care.entry where request_id = new.id;
  -- The reviews go with the answers.
  delete from care.decision where request_id = new.id;
  update care.assignment set ended_at = new.withdrawn_at where request_id = new.id and ended_at is null;
  insert into ops.erased (org_id, mosque_id, record, reason, erased_at)
    values (new.org_id, new.mosque_id, 'care.request/' || new.id, 'withdrawn', new.withdrawn_at);
  return null;
end $$;
--> statement-breakpoint
-- Only an open case, or the right to a review would end with it. And never to oneself, because
-- the page promises that whoever arranges the calls does not see the number.
create or replace function app.give_case() returns trigger language plpgsql security definer set search_path = '' as $$
declare r care.request;
begin
  select * into r from care.request where id = new.request_id for no key update;
  if new.ended_at is not null or r.stage not in ('waiting','working') then
    raise exception 'this case cannot be given to somebody now' using errcode = 'check_violation', constraint = 'case_not_open';
  end if;
  if new.person_id = new.assigned_by then
    raise exception 'another lead has to give this case' using errcode = 'check_violation', constraint = 'case_to_oneself';
  end if;
  if exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.person_id and a.ended_at is null) then
    raise exception 'this person has the case' using errcode = 'check_violation', constraint = 'case_already_theirs';
  end if;
  update care.assignment set ended_at = new.assigned_at where request_id = new.request_id and ended_at is null;
  update care.request set stage = 'working', spoke_at = null where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.return_case() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    perform from care.request where id = new.request_id for no key update;
    if old.ended_at is not null or new.ended_at is null then
      raise exception 'an assignment ends once' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  update care.request set stage = 'waiting', spoke_at = null where id = new.request_id and stage = 'working';
  return null;
end $$;
--> statement-breakpoint
create or replace function app.add_entry() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform from care.request where id = new.request_id for no key update;
  -- Asked again now that nobody can move the case: it may have gone to somebody else meanwhile.
  if not exists (select from care.assignment a where a.request_id = new.request_id
        and a.person_id = new.written_by and a.ended_at is null)
     and not exists (select from care.review v where v.request_id = new.request_id
        and v.taken_by = new.written_by and v.decided_at is null) then
    raise exception 'this case is with somebody else' using errcode = 'check_violation', constraint = 'case_not_yours';
  end if;
  if new.kind <> 'note' then
    -- A call in vain is not the call that was promised, so the promise moves and does not end.
    update care.request set called_at = new.written_at,
        spoke_at = case when new.kind = 'spoke' and stage = 'working' then new.written_at else spoke_at end,
        call_by = coalesce(new.call_by, call_by)
      where id = new.request_id;
  end if;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.decide_case() returns trigger language plpgsql security definer set search_path = '' as $$
declare r care.request; tries int;
begin
  select * into r from care.request where id = new.request_id for no key update;
  if not exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.decided_by and a.ended_at is null) then
    raise exception 'this case is with somebody else' using errcode = 'check_violation', constraint = 'case_not_yours';
  end if;
  -- Nobody is turned away without a conversation, or without tries on three days to have one. Only
  -- what this volunteer did since they got the case counts: a fresh look needs a new conversation.
  tries := app.tries(new.request_id, new.decided_by);
  if new.outcome = 'not_reached' and tries < 3 then
    raise exception 'too few calls' using errcode = 'check_violation', constraint = 'decision_needs_calls';
  end if;
  if new.outcome <> 'not_reached' and r.spoke_at is null then
    raise exception 'nobody spoke to the person' using errcode = 'check_violation', constraint = 'decision_needs_talk';
  end if;
  if new.outcome <> 'not_reached' and not new.told and tries < 3 then
    raise exception 'the person has not heard it' using errcode = 'check_violation', constraint = 'decision_needs_telling';
  end if;
  new.round := 1 + (select count(*) from care.decision d where d.request_id = new.request_id);
  update care.assignment set ended_at = new.decided_at where request_id = new.request_id and ended_at is null;
  update care.request set stage = 'closed', closed_at = new.decided_at, told = new.told where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.ask_review() returns trigger language plpgsql security definer set search_path = '' as $$
declare r care.request;
begin
  select * into r from care.request where id = new.request_id for no key update;
  if r.stage <> 'closed' or r.final or num_nonnulls(new.taken_by, new.result, new.told) > 0 then
    raise exception 'there is no answer to review' using errcode = 'check_violation', constraint = 'review_not_open';
  end if;
  if new.asked_at > r.closed_at + interval '28 days' then
    raise exception 'the time to ask has passed' using errcode = 'check_violation', constraint = 'review_too_late';
  end if;
  select d.id into strict new.decision_id from care.decision d
    where d.request_id = new.request_id order by d.round desc limit 1;
  new.asked_by := case when new.by_phone then app.actor() end;
  update care.request set stage = 'review', closed_at = null, told = null where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.work_review() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform from care.request where id = new.request_id for no key update;
  if old.decided_at is not null then
    raise exception 'this review is finished' using errcode = 'restrict_violation';
  end if;
  if new.taken_by is not null and exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.taken_by) then
    raise exception 'the reviewer had this case' using errcode = 'check_violation', constraint = 'reviewer_had_case';
  end if;
  -- Or one person could open any finished case alone: write a review down, then take it.
  if new.taken_by = new.asked_by then
    raise exception 'the reviewer wrote this review down' using errcode = 'check_violation', constraint = 'reviewer_asked';
  end if;
  if new.result is not null then
    -- First take it, then decide, so that nobody decides on a review they have not opened.
    if new.taken_by is distinct from old.taken_by then
      raise exception 'take the review first' using errcode = 'check_violation', constraint = 'review_not_yours';
    end if;
    if new.result = 'stands' then
      update care.request set stage = 'closed', closed_at = new.decided_at, final = true, told = new.told where id = new.request_id;
    else
      update care.request set stage = 'waiting', called_at = null, spoke_at = null, call_by = new.call_by where id = new.request_id;
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
grant update (told) on care.review to mosque_api;
--> statement-breakpoint
-- The worker also has to know who had a case, to notice that nobody is left who may review it.
grant select (spoke_at) on care.request to mosque_worker;
--> statement-breakpoint
grant select (request_id, asked_by) on care.review to mosque_worker;
