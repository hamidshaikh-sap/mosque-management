-- What the independent review of finance found. Each rule here had a test that failed first.

-- A book is either real or a rehearsal. Play money in a real book could never be taken out again.
grant select (test) on finance.recipient to mosque_public, mosque_worker;
--> statement-breakpoint
create or replace function app.approve_recipient() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.ended_at is not null then raise exception 'a new record has not ended' using errcode = 'restrict_violation'; end if;
    return new;
  end if;
  if new.result is not distinct from old.result then
    if old.result is distinct from 'approved' or old.ended_at is not null then
      raise exception 'an account ends once' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if new.result <> 'approved' then return new; end if;
  -- A declaration names one charity. Another charity needs a mosque record of its own.
  if exists (select from finance.recipient r where r.result = 'approved'
      and (r.register, r.register_number) is distinct from (new.register, new.register_number)) then
    perform app.no('recipient_other_charity');
  end if;
  if new.test <> (select r.test from finance.recipient r where r.result = 'approved'
        order by r.reviewed_at desc, r.id desc limit 1)
     and (exists (select from finance.gift) or exists (select from finance.event)
       or exists (select from finance.deposit) or exists (select from finance.journal)) then
    perform app.no('recipient_other_mode');
  end if;
  update finance.recipient set ended_at = new.reviewed_at
    where result = 'approved' and ended_at is null and id <> new.id;
  return new;
end $$;
--> statement-breakpoint
-- The message for a movement may have come while its explanation waited for the reviewer.
create or replace function app.approve_entry() returns trigger language plpgsql security definer set search_path = '' as $$
declare j uuid; item finance.deposit_item; wrong finance.journal; first_part finance.entry_part; asked bigint;
begin
  if new.result is distinct from 'approved' or old.result is not null then return new; end if;
  -- One approval at a time at one mosque, so that two payments cannot spend the same money.
  perform pg_advisory_xact_lock(hashtextextended('book:' || new.mosque_id, 0));
  if new.kind <> 'correction' and (select sum(p.pence) from finance.entry_part p where p.entry_id = new.id) is distinct from new.pence then
    perform app.no('entry_parts');
  end if;
  insert into finance.journal (org_id, mosque_id, kind, source, booked_on, posted_at)
    values (new.org_id, new.mosque_id, 'entry',
      case new.kind when 'correction' then 'correction:' || new.corrects else 'entry:' || new.id end,
      app.today(), new.reviewed_at) returning id into j;
  if new.kind = 'payment_out' then
    if exists (select from finance.entry_part p where p.entry_id = new.id and app.balance(p.fund_id, 'bank') < p.pence) then
      perform app.no('fund_too_little');
    end if;
    insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence)
      select p.org_id, p.mosque_id, j, p.fund_id, a.account, a.sign * p.pence
        from finance.entry_part p, (values ('spending', 1), ('bank', -1)) a(account, sign) where p.entry_id = new.id;
  elsif new.kind = 'provider_item' then
    select * into item from finance.deposit_item where id = new.item_id for update;
    if item.journal_id is not null or new.pence <> abs(item.pence)
       or exists (select from finance.journal x where x.source = item.source)
       or (select count(*) from finance.entry_part p where p.entry_id = new.id) <> 1 then
      perform app.no('entry_item');
    end if;
    select * into first_part from finance.entry_part p where p.entry_id = new.id;
    insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence) values
      (new.org_id, new.mosque_id, j, first_part.fund_id, 'provider', item.pence),
      (new.org_id, new.mosque_id, j, first_part.fund_id, new.item_account, -item.pence);
    update finance.deposit_item set journal_id = j where id = item.id;
  elsif new.kind = 'gift_aid' then
    if not exists (select from finance.claim c where c.id = new.claim_id and c.result = 'approved' and c.sent_on is not null)
       or exists (select from finance.entry_part p where p.entry_id = new.id and p.fund_id not in (
            select f.gift_aid_to from finance.claim_item i join finance.gift g on g.id = i.gift_id
              join finance.fund f on f.id = g.fund_id where i.claim_id = new.claim_id and f.gift_aid_to is not null)) then
      perform app.no('entry_claim');
    end if;
    -- 25p in the pound on the total. Each fund gets its own share of that, to the next penny.
    select coalesce(sum(case i.kind when 'gift' then i.pence else -i.pence end), 0) / 4 into asked
      from finance.claim_item i where i.claim_id = new.claim_id;
    if new.pence + app.claim_paid(new.claim_id) > asked or exists (
        select from finance.entry_part p where p.entry_id = new.id
          and p.pence + app.claim_paid(new.claim_id, p.fund_id) > (
            select ceil(sum(case i.kind when 'gift' then i.pence else -i.pence end) / 4.0) from finance.claim_item i
              join finance.gift g on g.id = i.gift_id join finance.fund f on f.id = g.fund_id
              where i.claim_id = new.claim_id and f.gift_aid_to = p.fund_id)) then
      perform app.no('claim_overpaid');
    end if;
    insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence)
      select p.org_id, p.mosque_id, j, p.fund_id, a.account, a.sign * p.pence
        from finance.entry_part p, (values ('bank', 1), ('gift_aid', -1)) a(account, sign) where p.entry_id = new.id;
  else
    -- Only what people wrote can be wrong here. What the payment company signed is a fact.
    select * into wrong from finance.journal where id = new.corrects and kind = 'entry' and source like 'entry:%';
    select * into item from finance.deposit_item where journal_id = new.corrects for update;
    if wrong.id is null or (item.id is not null and exists (
        select from finance.deposit d where d.id = item.deposit_id and d.status <> 'open')) then
      perform app.no('entry_corrects');
    end if;
    if new.pence <> (select sum(l.pence) from finance.line l where l.journal_id = wrong.id and l.pence > 0) then
      perform app.no('entry_parts');
    end if;
    insert into finance.line (org_id, mosque_id, journal_id, fund_id, account, pence)
      select l.org_id, l.mosque_id, j, l.fund_id, l.account, -l.pence from finance.line l where l.journal_id = wrong.id;
    update finance.deposit_item set journal_id = null where id = item.id;
  end if;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.decide_claim() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.result is not distinct from old.result then
    if new.sent_on is distinct from old.sent_on and (new.sent_on is null or new.sent_on > app.today()
        or new.sent_on < (old.reviewed_at at time zone 'Europe/London')::date) then
      perform app.no('claim_sent_on');
    end if;
    return new;
  end if;
  if new.result = 'refused' then
    update finance.claim_item set released_at = new.reviewed_at where claim_id = new.id;
    return new;
  end if;
  -- A gift may have gone back since the claim was prepared, or a refund of an earlier one may have
  -- failed, so that nothing has to be given back. The lock makes both wait.
  perform from finance.gift g join finance.claim_item i on i.gift_id = g.id where i.claim_id = new.id for share of g;
  if exists (select from finance.claim_item i join finance.gift g on g.id = i.gift_id
      left join finance.declaration d on d.id = g.id
      where i.claim_id = new.id and (case i.kind
        when 'gift' then g.returned_pence > 0 or d.id is null or d.cancelled_at is not null
        else (case when d.cancelled_at is null then g.returned_pence else g.pence end) < (
          select sum(o.pence) from finance.claim_item o
            where o.gift_id = g.id and o.kind = 'give_back' and o.released_at is null) end)) then
    perform app.no('claim_out_of_date');
  end if;
  return new;
end $$;
--> statement-breakpoint
-- Matching is the work that a second person looks at, so nobody approves a statement that they
-- matched, explained or finished themselves.
create or replace function app.move_statement() returns trigger language plpgsql security definer set search_path = '' as $$
declare gap text;
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.ready_at, new.ready_by, new.note, new.dropped_at) > 0 then
      raise exception 'a new statement is not ready' using errcode = 'restrict_violation';
    end if;
    if new.to_on > app.today() then perform app.no('statement_future'); end if;
    return new;
  end if;
  if old.dropped_at is not null or new.dropped_at <> app.time()
     or (new.ready_at is distinct from old.ready_at and new.ready_at <> app.time()) then
    raise exception 'a statement moves now, and stays dropped' using errcode = 'restrict_violation';
  end if;
  new.ready_by := case when new.ready_at is null then null
    when old.ready_at is null then app.actor() else old.ready_by end;
  -- The note is what the reviewer says when a statement goes back.
  if new.note is distinct from old.note
     and not (app.at_site('finance:review') and old.ready_at is not null and new.ready_at is null) then
    perform app.no('statement_not_ready');
  end if;
  if new.dropped_at is not null then
    update finance.statement_line set journal_id = null where statement_id = new.id and journal_id is not null;
    return new;
  end if;
  if new.result = 'approved' and new.ready_at is null then perform app.no('statement_not_ready'); end if;
  if new.result = 'approved' and (new.reviewed_by = new.ready_by
      or exists (select from finance.statement_line l where l.statement_id = new.id and l.answered_by = new.reviewed_by)
      or exists (select from finance.open_item o where o.statement_id = new.id and o.explained_by = new.reviewed_by)) then
    perform app.no('statement_worked_on');
  end if;
  if new.result = 'approved' or (new.ready_at is not null and old.ready_at is null) then
    -- An approval takes no part of the book by surprise: nothing is posted while this looks.
    perform pg_advisory_xact_lock(hashtextextended('book:' || new.mosque_id, 0));
    gap := app.statement_gap(new.id);
    if gap is not null then perform app.no(gap); end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create or replace function app.match_line() returns trigger language plpgsql security definer set search_path = '' as $$
declare s finance.statement; moves constant text[] := '{journal_id,explanation}';
begin
  -- A statement that is marked ready, approved or dropped at this moment finishes first.
  select * into s from finance.statement where id = new.statement_id for share;
  if tg_table_name = 'open_item' then
    if tg_op = 'UPDATE' and (new.statement_id, new.journal_id) is distinct from (old.statement_id, old.journal_id) then
      raise exception 'only the words can change' using errcode = 'restrict_violation';
    end if;
    new.explained_by := case when tg_op = 'UPDATE' and new.explanation = old.explanation
      then old.explained_by else app.actor() end;
    if num_nonnulls(s.ready_at, s.result, s.dropped_at) > 0 then perform app.no('statement_locked'); end if;
    if app.at_the_bank(new.journal_id) = 0 or exists (select from finance.statement_line l where l.journal_id = new.journal_id) then
      perform app.no('entry_not_open');
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.on_day not between s.from_on and s.to_on then perform app.no('line_day'); end if;
    new.answered_by := null;
    return new;
  end if;
  if (to_jsonb(new) - moves) is distinct from (to_jsonb(old) - moves) then
    raise exception 'a line of the bank does not change' using errcode = 'restrict_violation';
  end if;
  if (new.journal_id, new.explanation) is distinct from (old.journal_id, old.explanation) then
    new.answered_by := case when num_nonnulls(new.journal_id, new.explanation) = 1 then app.actor() end;
  end if;
  -- Dropping a statement lets go of its matches from inside that change.
  if pg_trigger_depth() > 1 and new.journal_id is null then return new; end if;
  if num_nonnulls(s.ready_at, s.result, s.dropped_at) > 0 then perform app.no('statement_locked'); end if;
  if new.journal_id is not null then
    if app.at_the_bank(new.journal_id) <> new.pence then perform app.no('match_amount'); end if;
    delete from finance.open_item where statement_id = s.id and journal_id = new.journal_id;
  end if;
  return new;
end $$;
--> statement-breakpoint
-- A suspended operator stops giving at all of its mosques, so the worker looks at both.
create policy rounds on registry.organisation for select to mosque_worker using (app.scope() = 'relay');
