-- Rules for private help. A person who asks has no account: a door called `help` opens the one
-- request whose reference they hold. At the mosque a role alone opens no case: a volunteer needs
-- the case, and a reviewer needs the review.
do $$
declare name text;
begin
  foreach name in array '{service,request,contact,assignment,entry,decision,review}'::text[] loop
    execute format('alter table care.%I enable row level security', name);
    execute format('alter table care.%I force row level security', name);
    -- Nothing here opens a row of another site, whatever another policy says.
    execute format($p$create policy one_site on care.%I as restrictive to mosque_api, mosque_worker, mosque_owner
      using ((org_id = app.org() and mosque_id = app.mosque()) or app.scope() = 'cleanup')
      with check (org_id = app.org() and mosque_id = app.mosque())$p$, name);
    execute format($p$create policy kept on care.%I to mosque_owner
      using (app.scope() in ('staff','help')) with check (app.scope() in ('staff','help'))$p$, name);
  end loop;
end $$;
--> statement-breakpoint
-- What the door needs to see: that the mosque is open and offers this. The lock makes a suspension
-- under way finish first.
create policy help_reads on registry.organisation for select to mosque_api
  using (app.scope() = 'help' and id = app.org());
--> statement-breakpoint
create policy help_reads on registry.mosque for select to mosque_api
  using (app.scope() = 'help' and org_id = app.org() and id = app.mosque());
--> statement-breakpoint
create policy help_hold on registry.mosque for update to mosque_api
  using (app.scope() = 'help' and org_id = app.org() and id = app.mosque()) with check (false);
--> statement-breakpoint
create policy help_reads on registry.module_state for select to mosque_api
  using (app.scope() = 'help' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
-- Only these two events, so that the door cannot send anything else.
create policy help_writes on ops.outbox for insert to mosque_api
  with check (app.scope() = 'help' and org_id = app.org() and mosque_id = app.mosque()
    and topic in ('help.asked','help.review_asked'));
--> statement-breakpoint
-- An answer and an appeal need people. Without a lead, a volunteer and somebody else who can
-- review, no form is open. It gives away yes or no, and never who.
create policy staffed on registry.role_grant for select to mosque_owner
  using (role in ('care_lead','caseworker','care_reviewer') and revoked_at is null);
--> statement-breakpoint
create function app.help_staffed(the_mosque uuid, moment timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from registry.role_grant l where l.mosque_id = the_mosque and l.role = 'care_lead'
      and l.revoked_at is null and l.expires_at > moment)
  and exists (
    select from registry.role_grant c join registry.role_grant r
      on r.mosque_id = c.mosque_id and r.person_id <> c.person_id
    where c.mosque_id = the_mosque and c.role = 'caseworker' and r.role = 'care_reviewer'
      and c.revoked_at is null and c.expires_at > moment and r.revoked_at is null and r.expires_at > moment)
$$;
--> statement-breakpoint
-- Asked as the owner, so that no policy has to ask another policy.
create function app.works_on(the_request uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.at_site('care:work') and exists (
    select from care.assignment a where a.request_id = the_request and a.person_id = app.actor() and a.ended_at is null)
$$;
--> statement-breakpoint
create function app.reviews(the_request uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.at_site('care:review') and exists (
    select from care.review r where r.request_id = the_request and r.taken_by = app.actor() and r.decided_at is null)
$$;
--> statement-breakpoint
-- The person with this reference. The door sets its fingerprint, and nothing lists requests.
create function app.asked(the_request uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select app.scope() = 'help' and exists (
    select from care.request r where r.id = the_request and r.reference_hash = app.credential())
$$;
--> statement-breakpoint
revoke execute on function app.help_staffed(uuid, timestamptz), app.works_on(uuid), app.reviews(uuid), app.asked(uuid) from public;
--> statement-breakpoint
grant execute on function app.help_staffed(uuid, timestamptz) to mosque_api, mosque_public;
--> statement-breakpoint
grant execute on function app.works_on(uuid), app.reviews(uuid), app.asked(uuid) to mosque_api;
--> statement-breakpoint
-- Hours and the number to ring.
create policy lead on care.service to mosque_api
  using (app.at_site('care:triage')) with check (app.at_site('care:triage') and changed_by = app.actor());
--> statement-breakpoint
create policy hours on care.service for select to mosque_api
  using (app.at_site('care:review') or app.scope() = 'help');
--> statement-breakpoint
create policy visitors on care.service for select to mosque_public
  using (exists (select from pub.site s where s.mosque_id = service.mosque_id and 'care' = any(s.services)));
--> statement-breakpoint
-- Requests.
create policy lead_reads on care.request for select to mosque_api using (app.at_site('care:triage'));
--> statement-breakpoint
create policy lead_adds on care.request for insert to mosque_api
  with check (app.at_site('care:triage') and by_phone and created_at = app.time());
--> statement-breakpoint
create policy lead_withdraws on care.request for update to mosque_api
  using (app.at_site('care:triage')) with check (app.at_site('care:triage') and withdrawn_at = app.time());
--> statement-breakpoint
create policy volunteer on care.request for select to mosque_api using (app.works_on(id));
--> statement-breakpoint
create policy reviewer on care.request for select to mosque_api using (app.reviews(id));
--> statement-breakpoint
create policy person_reads on care.request for select to mosque_api
  using (app.scope() = 'help' and reference_hash = app.credential());
--> statement-breakpoint
create policy person_asks on care.request for insert to mosque_api
  with check (app.scope() = 'help' and reference_hash = app.credential() and not by_phone and created_at = app.time()
    and app.help_staffed(mosque_id, app.time())
    and exists (select from care.service s where s.mosque_id = request.mosque_id and s.accepting));
--> statement-breakpoint
create policy person_withdraws on care.request for update to mosque_api
  using (app.scope() = 'help' and reference_hash = app.credential())
  with check (app.scope() = 'help' and reference_hash = app.credential() and withdrawn_at = app.time());
--> statement-breakpoint
create function app.start_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.stage <> 'waiting' or new.final
     or num_nonnulls(new.called_at, new.closed_at, new.withdrawn_at) > 0 then
    raise exception 'a request starts by waiting' using errcode = 'restrict_violation';
  end if;
  -- A flood of invented requests must not bury the real ones. The number stays on the page.
  if not new.by_phone and (select count(*) from care.request r
      where r.mosque_id = new.mosque_id and r.stage = 'waiting' and not r.by_phone) >= 100 then
    raise exception 'too many requests are waiting' using errcode = 'check_violation', constraint = 'request_queue_full';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger start_request before insert on care.request for each row execute function app.start_request();
--> statement-breakpoint
-- Taking a request back erases who asked, and a later restore leaves it out.
create function app.withdraw_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    if new.withdrawn_at is not distinct from old.withdrawn_at then return new; end if;
    if old.stage not in ('waiting','working') then
      raise exception 'this request cannot be taken back' using errcode = 'check_violation', constraint = 'request_not_open';
    end if;
    new.stage := 'withdrawn';
    new.call_name := null;
    return new;
  end if;
  if new.withdrawn_at is null or old.withdrawn_at is not null then return null; end if;
  delete from care.contact where request_id = new.id;
  update care.assignment set ended_at = new.withdrawn_at where request_id = new.id and ended_at is null;
  insert into ops.erased (org_id, mosque_id, record, reason, erased_at)
    values (new.org_id, new.mosque_id, 'care.request/' || new.id, 'withdrawn', new.withdrawn_at);
  return null;
end $$;
--> statement-breakpoint
create trigger withdraw_request before update on care.request for each row execute function app.withdraw_request();
--> statement-breakpoint
create trigger withdrew_request after update on care.request for each row execute function app.withdraw_request();
--> statement-breakpoint
create policy help_erases on ops.erased for insert to mosque_owner
  with check (app.scope() = 'help' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
-- The number to call.
create policy volunteer on care.contact for select to mosque_api using (app.works_on(request_id));
--> statement-breakpoint
create policy reviewer on care.contact for select to mosque_api using (app.reviews(request_id));
--> statement-breakpoint
create policy person_adds on care.contact for insert to mosque_api
  with check (app.scope() = 'help' and app.asked(request_id));
--> statement-breakpoint
create policy lead_adds on care.contact for insert to mosque_api
  with check (app.at_site('care:triage') and exists (
    select from care.request r where r.id = request_id and r.by_phone and r.created_at = app.time()));
--> statement-breakpoint
-- Who has the case. Everything that moves a case first holds its request, so two changes wait.
create policy lead_reads on care.assignment for select to mosque_api using (app.at_site('care:triage'));
--> statement-breakpoint
create policy lead_adds on care.assignment for insert to mosque_api
  with check (app.at_site('care:triage') and assigned_by = app.actor());
--> statement-breakpoint
-- PostgreSQL wants an updated row to stay readable, so the one ended in this request still is.
create policy own on care.assignment for select to mosque_api
  using (app.at_site('care:work') and person_id = app.actor() and (ended_at is null or ended_at = app.time()));
--> statement-breakpoint
create policy own_returns on care.assignment for update to mosque_api
  using (app.at_site('care:work') and person_id = app.actor() and ended_at is null)
  with check (app.at_site('care:work') and person_id = app.actor());
--> statement-breakpoint
create function app.give_case() returns trigger language plpgsql security definer set search_path = '' as $$
declare r care.request;
begin
  select * into r from care.request where id = new.request_id for no key update;
  if new.ended_at is not null or r.stage not in ('waiting','working','closed') then
    raise exception 'this case cannot be given to somebody now' using errcode = 'check_violation', constraint = 'case_not_open';
  end if;
  if exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.person_id and a.ended_at is null) then
    raise exception 'this person has the case' using errcode = 'check_violation', constraint = 'case_already_theirs';
  end if;
  update care.assignment set ended_at = new.assigned_at where request_id = new.request_id and ended_at is null;
  update care.request set stage = 'working', closed_at = null, final = false where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create trigger give_case before insert on care.assignment for each row execute function app.give_case();
--> statement-breakpoint
create function app.return_case() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    perform from care.request where id = new.request_id for no key update;
    if old.ended_at is not null or new.ended_at is null then
      raise exception 'an assignment ends once' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  update care.request set stage = 'waiting' where id = new.request_id and stage = 'working';
  return null;
end $$;
--> statement-breakpoint
create trigger return_case before update on care.assignment for each row execute function app.return_case();
--> statement-breakpoint
create trigger returned_case after update on care.assignment for each row execute function app.return_case();
--> statement-breakpoint
-- Calls and notes.
create policy volunteer on care.entry to mosque_api
  using (app.works_on(request_id)) with check (app.works_on(request_id) and written_by = app.actor());
--> statement-breakpoint
create policy reviewer on care.entry to mosque_api
  using (app.reviews(request_id)) with check (app.reviews(request_id) and written_by = app.actor());
--> statement-breakpoint
create function app.add_entry() returns trigger language plpgsql security definer set search_path = '' as $$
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
    update care.request set called_at = new.written_at where id = new.request_id;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger add_entry before insert on care.entry for each row execute function app.add_entry();
--> statement-breakpoint
-- Decisions.
create policy volunteer_reads on care.decision for select to mosque_api using (app.works_on(request_id));
--> statement-breakpoint
create policy volunteer_decides on care.decision for insert to mosque_api
  with check (app.at_site('care:work') and decided_by = app.actor());
--> statement-breakpoint
create policy reviewer on care.decision for select to mosque_api using (app.reviews(request_id));
--> statement-breakpoint
create function app.decide_case() returns trigger language plpgsql security definer set search_path = '' as $$
declare calls int; spoke boolean; last_answer uuid;
begin
  perform from care.request where id = new.request_id for no key update;
  if not exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.decided_by and a.ended_at is null) then
    raise exception 'this case is with somebody else' using errcode = 'check_violation', constraint = 'case_not_yours';
  end if;
  -- Nobody is turned away without a conversation, or without three tries to have one. After a
  -- review this starts again.
  select d.id into last_answer from care.decision d where d.request_id = new.request_id order by d.round desc limit 1;
  select count(*) filter (where e.kind = 'no_answer'), coalesce(bool_or(e.kind = 'spoke'), false)
    into calls, spoke from care.entry e
    where e.request_id = new.request_id and (last_answer is null or e.id > last_answer);
  if new.outcome = 'not_reached' and calls < 3 then
    raise exception 'too few calls' using errcode = 'check_violation', constraint = 'decision_needs_calls';
  end if;
  if new.outcome <> 'not_reached' and not spoke then
    raise exception 'nobody spoke to the person' using errcode = 'check_violation', constraint = 'decision_needs_talk';
  end if;
  new.round := 1 + (select count(*) from care.decision d where d.request_id = new.request_id);
  update care.assignment set ended_at = new.decided_at where request_id = new.request_id and ended_at is null;
  update care.request set stage = 'closed', closed_at = new.decided_at where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create trigger decide_case before insert on care.decision for each row execute function app.decide_case();
--> statement-breakpoint
-- Reviews. A finished one closes for the reviewer as well.
create policy person_asks on care.review for insert to mosque_api
  with check (app.scope() = 'help' and app.asked(request_id) and not by_phone and asked_at = app.time());
--> statement-breakpoint
create policy lead_asks on care.review for insert to mosque_api
  with check (app.at_site('care:triage') and by_phone and asked_at = app.time());
--> statement-breakpoint
create policy reviewer_reads on care.review for select to mosque_api
  using (app.at_site('care:review') and (decided_at is null or (decided_at = app.time() and taken_by = app.actor())));
--> statement-breakpoint
-- Why an earlier review asked for a fresh look, for whoever has the case or its review now.
create policy case_reads on care.review for select to mosque_api
  using (decided_at is not null and (app.works_on(request_id) or app.reviews(request_id)));
--> statement-breakpoint
-- A reviewer may take over from another one, or nobody could finish it when that one is away.
create policy reviewer_works on care.review for update to mosque_api
  using (app.at_site('care:review') and decided_at is null)
  with check (app.at_site('care:review') and (taken_by is null or taken_by = app.actor()));
--> statement-breakpoint
create function app.ask_review() returns trigger language plpgsql security definer set search_path = '' as $$
declare r care.request;
begin
  select * into r from care.request where id = new.request_id for no key update;
  if r.stage <> 'closed' or r.final or num_nonnulls(new.taken_by, new.result) > 0 then
    raise exception 'there is no answer to review' using errcode = 'check_violation', constraint = 'review_not_open';
  end if;
  if new.asked_at > r.closed_at + interval '28 days' then
    raise exception 'the time to ask has passed' using errcode = 'check_violation', constraint = 'review_too_late';
  end if;
  select d.id into strict new.decision_id from care.decision d
    where d.request_id = new.request_id order by d.round desc limit 1;
  update care.request set stage = 'review', closed_at = null where id = new.request_id;
  return new;
end $$;
--> statement-breakpoint
create trigger ask_review before insert on care.review for each row execute function app.ask_review();
--> statement-breakpoint
create function app.work_review() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform from care.request where id = new.request_id for no key update;
  if old.decided_at is not null then
    raise exception 'this review is finished' using errcode = 'restrict_violation';
  end if;
  if new.taken_by is not null and exists (select from care.assignment a
      where a.request_id = new.request_id and a.person_id = new.taken_by) then
    raise exception 'the reviewer had this case' using errcode = 'check_violation', constraint = 'reviewer_had_case';
  end if;
  if new.result is not null then
    -- First take it, then decide, so that nobody decides on a review they have not opened.
    if new.taken_by is distinct from old.taken_by then
      raise exception 'take the review first' using errcode = 'check_violation', constraint = 'review_not_yours';
    end if;
    if new.result = 'stands' then
      update care.request set stage = 'closed', closed_at = new.decided_at, final = true where id = new.request_id;
    else
      update care.request set stage = 'waiting', called_at = null, call_by = new.call_by where id = new.request_id;
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger work_review before update on care.review for each row execute function app.work_review();
--> statement-breakpoint
-- Privileges. Nobody here can change or remove a call, a note, a number or a decision.
grant usage on schema care to mosque_api, mosque_public, mosque_worker;
--> statement-breakpoint
grant select, insert on all tables in schema care to mosque_api;
--> statement-breakpoint
grant update (phone, weekdays, opens, closes, reply_days, accepting, changed_by, changed_at) on care.service to mosque_api;
--> statement-breakpoint
grant update (withdrawn_at) on care.request to mosque_api;
--> statement-breakpoint
grant update (ended_at) on care.assignment to mosque_api;
--> statement-breakpoint
grant update (taken_by, taken_at, result, reason, decided_at, call_by) on care.review to mosque_api;
--> statement-breakpoint
grant select (org_id, mosque_id, phone, weekdays, opens, closes, reply_days, accepting) on care.service to mosque_public;
--> statement-breakpoint
-- The worker tells staff that something waits. It can read where a case stands and never whose it is.
grant select (id, org_id, mosque_id, stage, call_by, called_at, closed_at, withdrawn_at) on care.request to mosque_worker;
--> statement-breakpoint
grant select (org_id, mosque_id, request_id, person_id, ended_at) on care.assignment to mosque_worker;
--> statement-breakpoint
grant select (org_id, mosque_id, asked_at, decided_at) on care.review to mosque_worker;
--> statement-breakpoint
create policy rounds on care.request for select to mosque_worker using (app.scope() = 'job');
--> statement-breakpoint
create policy rounds on care.assignment for select to mosque_worker using (app.scope() = 'job');
--> statement-breakpoint
create policy rounds on care.review for select to mosque_worker using (app.scope() = 'job');
--> statement-breakpoint
-- Retention. The number, the calls, the notes, the decisions and the reviews go with the request.
-- A case that somebody has, or that is under review, stays until it is finished.
grant delete on care.request to mosque_worker;
--> statement-breakpoint
create policy clean_up on care.request to mosque_worker
  using (app.scope() = 'cleanup' and (
    closed_at < now() - interval '365 days' or withdrawn_at < now() - interval '28 days'
    or (stage = 'waiting' and call_by < now() - interval '365 days')))
  with check (false);
