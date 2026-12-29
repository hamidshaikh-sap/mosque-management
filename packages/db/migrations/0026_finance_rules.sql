-- Rules for money. Three doors reach these tables besides the staff: `gift` opens the one gift
-- whose reference somebody holds, `provider` takes in what the payment company signed, and `money`
-- is the worker that writes the book from it.
do $$
declare name text;
begin
  foreach name in array '{recipient,fund,campaign,gift,declaration,event,journal,line,deposit,deposit_item,claim,claim_item,entry,entry_part,statement,statement_line,open_item}'::text[] loop
    execute format('alter table finance.%I enable row level security', name);
    execute format('alter table finance.%I force row level security', name);
    -- Nothing here opens a row of another site, whatever another policy says.
    execute format($p$create policy one_site on finance.%I as restrictive to mosque_api, mosque_worker, mosque_owner
      using ((org_id = app.org() and mosque_id = app.mosque()) or app.scope() = 'cleanup')
      with check (org_id = app.org() and mosque_id = app.mosque())$p$, name);
    execute format($p$create policy kept on finance.%I to mosque_owner
      using (app.scope() in ('staff','gift','provider','money'))
      with check (app.scope() in ('staff','gift','provider','money'))$p$, name);
  end loop;
end $$;
--> statement-breakpoint
-- The site of a payment account is found from the account itself, before any site is known.
drop policy one_site on finance.recipient;
--> statement-breakpoint
create policy one_site on finance.recipient as restrictive to mosque_api, mosque_worker, mosque_owner
  using ((org_id = app.org() and mosque_id = app.mosque()) or app.scope() in ('provider','relay'))
  with check (org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
create function app.today() returns date language sql stable parallel safe
  return (app.time() at time zone 'Europe/London')::date;
--> statement-breakpoint
create function app.keeps_books() returns boolean language sql stable parallel safe
  return app.at_site('finance:read', 'finance:prepare', 'finance:review');
--> statement-breakpoint
create function app.no(problem text) returns void language plpgsql as $$
begin
  raise exception 'refused: %', problem using errcode = 'check_violation', constraint = problem;
end $$;
--> statement-breakpoint

-- What each door needs to see of the mosque. The lock makes a suspension under way finish first.
create policy gift_reads on registry.organisation for select to mosque_api
  using (app.scope() = 'gift' and id = app.org());
--> statement-breakpoint
create policy gift_reads on registry.mosque for select to mosque_api
  using (app.scope() = 'gift' and org_id = app.org() and id = app.mosque());
--> statement-breakpoint
create policy gift_hold on registry.mosque for update to mosque_api
  using (app.scope() = 'gift' and org_id = app.org() and id = app.mosque()) with check (false);
--> statement-breakpoint
-- Which operator a mosque belongs to, so that a gift can be looked up while a mosque is suspended.
create policy gift_enter on registry.mosque for select to mosque_api
  using (app.scope() = 'gift_enter' and id = app.mosque());
--> statement-breakpoint
create policy gift_reads on registry.module_state for select to mosque_api
  using (app.scope() = 'gift' and org_id = app.org() and mosque_id = app.mosque());
--> statement-breakpoint
create policy provider_writes on ops.outbox for insert to mosque_api
  with check (app.scope() = 'provider' and org_id = app.org() and mosque_id = app.mosque() and topic = 'money.arrived');
--> statement-breakpoint

-- Two people. One prepares, another one decides once, and what was prepared never changes. The
-- columns named in the trigger may still move afterwards, under rules of their own.
create function app.two_people() returns trigger language plpgsql set search_path = '' as $$
-- The database works gift_aid out after this trigger, so here it is still empty.
declare review constant text[] := '{reviewed_by,reviewed_at,result,reason,independent,gift_aid}';
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.reviewed_by, new.reviewed_at, new.result, new.reason) > 0
       or new.prepared_by is distinct from app.actor() or new.prepared_at is distinct from app.time() then
      raise exception 'a record starts without a decision' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if new.result is distinct from old.result then
    if old.result is not null then perform app.no('already_decided'); end if;
    if new.reviewed_by is distinct from app.actor() or new.reviewed_at is distinct from app.time()
       or (to_jsonb(new) - review) is distinct from (to_jsonb(old) - review) then
      raise exception 'a decision changes nothing else' using errcode = 'restrict_violation';
    end if;
  elsif (to_jsonb(new) - tg_argv[0]::text[]) is distinct from (to_jsonb(old) - tg_argv[0]::text[]) then
    raise exception 'what was prepared does not change' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
do $$
declare name text; moves text;
begin
  for name, moves in values ('recipient','{ended_at,gift_aid}'), ('fund','{closed_at}'), ('campaign','{stopped_at,stopped_by}'),
      ('claim','{sent_on,held}'), ('entry','{}'), ('statement','{ready_at,note,dropped_at}') loop
    execute format('create trigger a_two_people before insert or update on finance.%I for each row execute function app.two_people(%L)', name, moves);
    execute format('create policy books on finance.%I for select to mosque_api using (app.keeps_books())', name);
    execute format($p$create policy prepares on finance.%I for insert to mosque_api
      with check (app.at_site('finance:prepare') and prepared_by = app.actor())$p$, name);
    execute format($p$create policy decides on finance.%I for update to mosque_api
      using (app.at_site('finance:review') and result is null)
      with check (app.at_site('finance:review') and result is not null and reviewed_by = app.actor())$p$, name);
  end loop;
  foreach name in array '{gift,declaration,event,journal,line,deposit,deposit_item,claim_item,entry_part,statement_line,open_item}'::text[] loop
    execute format('create policy books on finance.%I for select to mosque_api using (app.keeps_books())', name);
  end loop;
end $$;
--> statement-breakpoint

-- The charity. One payment account belongs to one mosque, which this checks across all of them.
alter table finance.recipient add constraint recipient_one_mosque
  exclude using gist (provider_account with =, mosque_id with <>) where (result = 'approved');
--> statement-breakpoint
create policy gives on finance.recipient for select to mosque_api
  using (app.scope() = 'gift' and result = 'approved');
--> statement-breakpoint
create policy arrives on finance.recipient for select to mosque_api
  using (app.scope() = 'provider' and provider_account = app.credential() and result = 'approved');
--> statement-breakpoint
create function app.approve_recipient() returns trigger language plpgsql security definer set search_path = '' as $$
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
  update finance.recipient set ended_at = new.reviewed_at
    where result = 'approved' and ended_at is null and id <> new.id;
  return new;
end $$;
--> statement-breakpoint
create trigger approve before insert or update on finance.recipient for each row execute function app.approve_recipient();
--> statement-breakpoint

-- Funds.
create policy gives on finance.fund for select to mosque_api using (app.scope() = 'gift' and result = 'approved');
--> statement-breakpoint
-- Closing a fund or stopping a campaign is the safe direction, so either person may do it alone.
create policy closes on finance.fund for update to mosque_api
  using (app.at_site('finance:prepare','finance:review') and result = 'approved' and closed_at is null)
  with check (app.at_site('finance:prepare','finance:review') and result = 'approved' and closed_at = app.time());
--> statement-breakpoint
create function app.check_fund() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.closed_at is not null then
    raise exception 'a new fund is not closed' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' and new.result is distinct from 'approved' then return new; end if;
  if tg_op = 'UPDATE' and new.result is not distinct from old.result then
    -- The policy says the same. This holds also where another policy would let the row pass.
    if old.closed_at is not null or new.closed_at is distinct from app.time() then
      raise exception 'a fund closes once, at this moment' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  -- One step only: whoever carries the fees of others carries their own.
  if new.fees_from <> new.id and not exists (select from finance.fund p
      where p.id = new.fees_from and p.result = 'approved' and p.closed_at is null and p.fees_from = p.id) then
    perform app.no('fund_fees_from');
  end if;
  if new.gift_aid_to <> new.id and not exists (select from finance.fund p
      where p.id = new.gift_aid_to and p.result = 'approved' and p.closed_at is null) then
    perform app.no('fund_gift_aid_to');
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger check_fund before insert or update on finance.fund for each row execute function app.check_fund();
--> statement-breakpoint

-- Campaigns.
create policy gives on finance.campaign for select to mosque_api using (app.scope() = 'gift' and result = 'approved');
--> statement-breakpoint
create policy stops on finance.campaign for update to mosque_api
  using (app.at_site('finance:prepare','finance:review') and result = 'approved' and stopped_at is null)
  with check (app.at_site('finance:prepare','finance:review') and result = 'approved'
    and stopped_at = app.time() and stopped_by = app.actor());
--> statement-breakpoint
create function app.check_campaign() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.stopped_at is not null then
    raise exception 'a new campaign is not stopped' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' and new.result is distinct from 'approved' then return new; end if;
  if tg_op = 'UPDATE' and new.result is not distinct from old.result then
    if old.stopped_at is not null or (new.stopped_at, new.stopped_by) is distinct from (app.time(), app.actor()) then
      raise exception 'a campaign stops once, now and in one name' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if not exists (select from finance.fund f where f.id = new.fund_id and f.result = 'approved' and f.closed_at is null) then
    perform app.no('campaign_fund_open');
  end if;
  if new.closes_at <= app.time() then perform app.no('campaign_over'); end if;
  return new;
end $$;
--> statement-breakpoint
create trigger check_campaign before insert or update on finance.campaign for each row execute function app.check_campaign();
--> statement-breakpoint

-- Gifts. The person who gives has no account: the fingerprint of a reference opens one gift.
create policy gives on finance.gift for select to mosque_api
  using (app.scope() = 'gift' and reference_hash = app.credential());
--> statement-breakpoint
create policy starts on finance.gift for insert to mosque_api
  with check (app.scope() = 'gift' and reference_hash = app.credential() and created_at = app.time());
--> statement-breakpoint
create policy pays on finance.gift for update to mosque_api
  using (app.scope() = 'gift' and reference_hash = app.credential())
  with check (app.scope() = 'gift' and reference_hash = app.credential());
--> statement-breakpoint
-- Whether a campaign takes money at this moment. The locks make a stop or a closure that is under
-- way finish first.
create function app.open_campaign(the_campaign uuid) returns finance.campaign language plpgsql security definer set search_path = '' as $$
declare c finance.campaign;
begin
  select * into c from finance.campaign where id = the_campaign for share;
  if not coalesce(c.result = 'approved' and c.stopped_at is null
      and app.time() >= c.opens_at and app.time() < c.closes_at, false) then
    perform app.no('campaign_closed');
  end if;
  perform from finance.fund p where p.id in (select unnest(array[f.id, f.fees_from]) from finance.fund f where f.id = c.fund_id)
    order by p.id for share;
  if exists (select from finance.fund f join finance.fund p on p.id in (f.id, f.fees_from)
      where f.id = c.fund_id and p.closed_at is not null) then
    perform app.no('campaign_closed');
  end if;
  return c;
end $$;
--> statement-breakpoint
revoke execute on function app.open_campaign(uuid) from public;
--> statement-breakpoint
create function app.start_gift() returns trigger language plpgsql security definer set search_path = '' as $$
declare c finance.campaign; r finance.recipient;
begin
  if new.status <> 'started' or new.returned_pence <> 0
     or num_nonnulls(new.session_ref, new.payment_ref, new.paid_at, new.receipt_no) > 0 then
    raise exception 'a gift starts unpaid' using errcode = 'restrict_violation';
  end if;
  c := app.open_campaign(new.campaign_id);
  if new.pence not between c.least_pence and c.most_pence then perform app.no('gift_amount'); end if;
  select * into r from finance.recipient where result = 'approved' and ended_at is null for share;
  if r.id is null then perform app.no('account_not_checked'); end if;
  new.fund_id := c.fund_id;
  new.recipient_id := r.id;
  return new;
end $$;
--> statement-breakpoint
create trigger start_gift before insert on finance.gift for each row execute function app.start_gift();
--> statement-breakpoint
create function app.move_gift() returns trigger language plpgsql security definer set search_path = '' as $$
declare moves constant text[] := '{session_ref,status,payment_ref,paid_at,receipt_no,returned_pence}';
begin
  if (to_jsonb(new) - moves) is distinct from (to_jsonb(old) - moves)
     or (old.session_ref is not null and new.session_ref is distinct from old.session_ref)
     or (old.status = 'paid' and (new.status, new.payment_ref, new.paid_at, new.receipt_no)
           is distinct from (old.status, old.payment_ref, old.paid_at, old.receipt_no))
     or (new.status = 'started' and old.status <> 'started') then
    raise exception 'this part of a gift does not change' using errcode = 'restrict_violation';
  end if;
  if new.session_ref is distinct from old.session_ref then
    -- Asked again before anybody is sent to the payment page: it may have stopped meanwhile.
    perform app.open_campaign(new.campaign_id);
    perform from finance.recipient r where r.id = new.recipient_id and r.ended_at is null for share;
    if not found then perform app.no('account_not_checked'); end if;
  end if;
  if new.status = 'paid' and old.status <> 'paid' then
    -- One at a time, so that no number is left out or given twice.
    perform pg_advisory_xact_lock(hashtextextended('receipt:' || new.mosque_id, 0));
    select 1 + coalesce(max(g.receipt_no), 0) into new.receipt_no from finance.gift g where g.mosque_id = new.mosque_id;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger move_gift before update on finance.gift for each row execute function app.move_gift();
--> statement-breakpoint
create function app.paid_gift_is_booked() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from finance.journal j where j.kind = 'gift' and j.gift_id = new.id) then
    perform app.no('gift_not_booked');
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger paid_gift_is_booked after update on finance.gift deferrable initially deferred
  for each row when (new.status = 'paid' and old.status <> 'paid') execute function app.paid_gift_is_booked();
--> statement-breakpoint

-- Gift Aid declarations.
create policy gives on finance.declaration for select to mosque_api
  using (app.scope() = 'gift' and exists (select from finance.gift g where g.id = declaration.id));
--> statement-breakpoint
create policy declares on finance.declaration for insert to mosque_api
  with check (app.scope() = 'gift' and given_at = app.time() and cancelled_at is null
    and exists (select from finance.gift g where g.id = declaration.id and g.status = 'started' and g.created_at = app.time()));
--> statement-breakpoint
create policy withdraws on finance.declaration for update to mosque_api
  using (app.at_site('finance:prepare') and cancelled_at is null)
  with check (app.at_site('finance:prepare') and cancelled_at = app.time() and cancelled_by = app.actor());
--> statement-breakpoint
create function app.check_declaration() returns trigger language plpgsql security definer set search_path = '' as $$
declare moves constant text[] := '{cancelled_at,cancelled_by}'; charity text;
begin
  if tg_op = 'UPDATE' then
    if old.cancelled_at is not null or (to_jsonb(new) - moves) is distinct from (to_jsonb(old) - moves) then
      raise exception 'a declaration can only be withdrawn, once' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  select r.legal_name into charity from finance.gift g
    join finance.recipient r on r.id = g.recipient_id join finance.fund f on f.id = g.fund_id
    where g.id = new.id and r.hmrc_ref is not null and f.gift_aid_to is not null;
  if charity is null then perform app.no('gift_aid_not_offered'); end if;
  if position(charity in new.wording) = 0 then perform app.no('declaration_charity'); end if;
  return new;
end $$;
--> statement-breakpoint
create trigger check_declaration before insert or update on finance.declaration for each row execute function app.check_declaration();
--> statement-breakpoint

-- What the payment company signed.
create policy arrives on finance.event for select to mosque_api
  using (app.scope() = 'provider' and account = app.credential());
--> statement-breakpoint
create policy takes_in on finance.event for insert to mosque_api
  with check (app.scope() = 'provider' and account = app.credential() and received_at = app.time() and state = 'waiting');
--> statement-breakpoint
create policy explains on finance.event for update to mosque_api
  using (app.at_site('finance:prepare') and state = 'set_aside')
  with check (app.at_site('finance:prepare') and state = 'explained' and explained_by = app.actor());
--> statement-breakpoint
create function app.move_event() returns trigger language plpgsql set search_path = '' as $$
declare moves constant text[] := '{state,problem,handled_at,explanation,explained_by}';
begin
  if (to_jsonb(new) - moves) is distinct from (to_jsonb(old) - moves)
     or (new.state <> old.state and (old.state, new.state) not in
          (('waiting','done'), ('waiting','set_aside'), ('set_aside','explained'))) then
    raise exception 'an event moves in one direction' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger move_event before update on finance.event for each row execute function app.move_event();
--> statement-breakpoint

-- The book. Nothing in it is changed or removed, and a line belongs to the moment of its entry.
select app.append_only('finance.journal');
--> statement-breakpoint
select app.append_only('finance.line');
--> statement-breakpoint
create function app.add_line() returns trigger language plpgsql security definer set search_path = '' as $$
declare j finance.journal; back bigint;
begin
  select * into j from finance.journal where id = new.journal_id;
  if tg_when = 'BEFORE' then
    if j.made_in is distinct from pg_current_xact_id()::text then
      raise exception 'an entry is complete when it is made' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  if j.gift_id is null or j.kind = 'gift' or new.account <> 'provider' then return null; end if;
  -- How much of the gift went back, from the book itself.
  perform from finance.gift where id = j.gift_id for no key update;
  select -coalesce(sum(l.pence), 0) into back from finance.line l
    join finance.journal o on o.id = l.journal_id
    where o.gift_id = j.gift_id and o.kind <> 'gift' and l.account = 'provider';
  update finance.gift set returned_pence = greatest(0, least(pence, back)) where id = j.gift_id;
  return null;
end $$;
--> statement-breakpoint
create trigger add_line before insert on finance.line for each row execute function app.add_line();
--> statement-breakpoint
create trigger added_line after insert on finance.line for each row execute function app.add_line();
--> statement-breakpoint
-- Asked when the transaction ends, because an entry is not balanced after its first line.
create function app.check_journal() returns trigger language plpgsql security definer set search_path = '' as $$
declare g finance.gift; d finance.deposit; held bigint; bank bigint; other text;
begin
  if (select count(*) from finance.line l where l.journal_id = new.id) < 2
     or exists (select from finance.line l where l.journal_id = new.id group by l.fund_id having sum(l.pence) <> 0) then
    perform app.no('journal_unbalanced');
  end if;
  select coalesce(sum(l.pence) filter (where l.account = 'provider'), 0),
         coalesce(sum(l.pence) filter (where l.account = 'bank'), 0)
    into held, bank from finance.line l where l.journal_id = new.id;
  if new.gift_id is not null then
    select * into g from finance.gift where id = new.gift_id;
    other := case new.kind when 'gift' then 'donations' when 'refund' then 'refunds' when 'refund_failed' then 'refunds'
      else 'disputes' end;
    if g.status <> 'paid' or exists (select from finance.line l where l.journal_id = new.id
        and (l.fund_id <> g.fund_id or l.account not in ('provider', other)))
       or (held > 0) <> (new.kind in ('gift','refund_failed','dispute_won')) then
      perform app.no('journal_gift');
    end if;
    if new.kind = 'gift' and (held <> g.pence or new.source <> 'payment:' || g.payment_ref) then
      perform app.no('journal_gift');
    end if;
  elsif new.kind in ('deposit','deposit_failed') then
    select * into d from finance.deposit x where new.source = new.kind || ':' || x.id;
    if d.id is null or bank <> (case new.kind when 'deposit' then d.pence else -d.pence end)
       or d.status <> (case new.kind when 'deposit' then 'posted' else 'failed' end) then
      perform app.no('journal_deposit');
    end if;
    if new.kind = 'deposit' and (exists (select from finance.deposit_item i where i.deposit_id = d.id and i.journal_id is null)
        or (select sum(i.pence - i.fee_pence) from finance.deposit_item i where i.deposit_id = d.id) is distinct from d.pence
        -- Each fund gives up what its own items hold, and nothing of another fund.
        or exists (select from (
          select l.fund_id, l.pence from finance.line l where l.journal_id = new.id and l.account = 'provider'
          union all
          select l.fund_id, l.pence from finance.deposit_item i join finance.line l on l.journal_id = i.journal_id
            where i.deposit_id = d.id and l.account = 'provider') both_sides
          group by fund_id having sum(pence) <> 0)) then
      perform app.no('journal_deposit');
    end if;
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger check_journal after insert on finance.journal deferrable initially deferred
  for each row execute function app.check_journal();
--> statement-breakpoint
create function app.balance(the_fund uuid, the_account text) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.pence), 0)::bigint from finance.line l where l.fund_id = the_fund and l.account = the_account
$$;
--> statement-breakpoint
revoke execute on function app.balance(uuid, text) from public;
--> statement-breakpoint

-- Entries that people make. Approval writes the book here, so that no program can write it.
create policy prepares on finance.entry_part for insert to mosque_api
  with check (app.at_site('finance:prepare') and exists (select from finance.entry e
    where e.id = entry_id and e.result is null and e.prepared_by = app.actor() and e.prepared_at = app.time()));
--> statement-breakpoint
-- What HMRC has paid for a claim already, for one fund or for all of them.
create function app.claim_paid(the_claim uuid, the_fund uuid default null) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(p.pence), 0)::bigint from finance.entry e join finance.entry_part p on p.entry_id = e.id
    where e.claim_id = the_claim and e.result = 'approved' and (the_fund is null or p.fund_id = the_fund)
      and not exists (select from finance.journal m join finance.journal back on back.source = 'correction:' || m.id
        where m.source = 'entry:' || e.id)
$$;
--> statement-breakpoint
revoke execute on function app.claim_paid(uuid, uuid) from public;
--> statement-breakpoint
create function app.approve_entry() returns trigger language plpgsql security definer set search_path = '' as $$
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
create trigger approve_entry before update on finance.entry for each row execute function app.approve_entry();
--> statement-breakpoint

-- Gift Aid claims. The database chooses the gifts, so nobody can add one by hand.
create policy marks on finance.claim for update to mosque_api
  using (app.at_site('finance:prepare') and result = 'approved')
  with check (app.at_site('finance:prepare') and result = 'approved');
--> statement-breakpoint
create function app.owed_back(the_gift uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select greatest(0, (case when d.cancelled_at is null then g.returned_pence else g.pence end)
    - (select coalesce(sum(i.pence), 0) from finance.claim_item i
        where i.gift_id = g.id and i.kind = 'give_back' and i.released_at is null))
    from finance.gift g left join finance.declaration d on d.id = g.id where g.id = the_gift
$$;
--> statement-breakpoint
revoke execute on function app.owed_back(uuid) from public;
--> statement-breakpoint
create function app.fill_claim() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    select r.hmrc_ref into new.hmrc_ref from finance.recipient r where r.result = 'approved' and r.ended_at is null;
    if new.hmrc_ref is null then perform app.no('gift_aid_not_offered'); end if;
    if new.sent_on is not null or new.held then
      raise exception 'a new claim has not been sent' using errcode = 'restrict_violation';
    end if;
    return new;
  end if;
  insert into finance.claim_item (org_id, mosque_id, claim_id, gift_id, kind, pence)
    select g.org_id, g.mosque_id, new.id, g.id, 'gift', g.pence
      from finance.gift g join finance.declaration d on d.id = g.id join finance.fund f on f.id = g.fund_id
      where g.status = 'paid' and g.returned_pence = 0 and d.cancelled_at is null and f.gift_aid_to is not null
        -- HMRC allows a little longer. This is always inside it.
        and g.paid_at > new.prepared_at - interval '4 years'
        and not exists (select from finance.claim_item i where i.gift_id = g.id and i.kind = 'gift' and i.released_at is null)
      order by g.paid_at, g.id limit 1000 for share of g, d;
  insert into finance.claim_item (org_id, mosque_id, claim_id, gift_id, kind, pence)
    select i.org_id, i.mosque_id, new.id, i.gift_id, 'give_back', app.owed_back(i.gift_id)
      from finance.claim_item i join finance.claim c on c.id = i.claim_id and c.result = 'approved'
      where i.kind = 'gift' and i.released_at is null and app.owed_back(i.gift_id) > 0;
  if not exists (select from finance.claim_item i where i.claim_id = new.id) then perform app.no('claim_empty'); end if;
  return null;
end $$;
--> statement-breakpoint
create trigger fill_claim before insert on finance.claim for each row execute function app.fill_claim();
--> statement-breakpoint
create trigger filled_claim after insert on finance.claim for each row execute function app.fill_claim();
--> statement-breakpoint
create function app.decide_claim() returns trigger language plpgsql security definer set search_path = '' as $$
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
  -- A gift may have gone back since the claim was prepared. The lock makes a refund wait.
  perform from finance.gift g join finance.claim_item i on i.gift_id = g.id where i.claim_id = new.id for share of g;
  if exists (select from finance.claim_item i join finance.gift g on g.id = i.gift_id
      left join finance.declaration d on d.id = g.id
      where i.claim_id = new.id and i.kind = 'gift' and (g.returned_pence > 0 or d.id is null or d.cancelled_at is not null)) then
    perform app.no('claim_out_of_date');
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger decide_claim before update on finance.claim for each row execute function app.decide_claim();
--> statement-breakpoint

-- Bank statements.
create policy works_on on finance.statement for update to mosque_api
  using (app.at_site('finance:prepare') and result is null and dropped_at is null)
  with check (app.at_site('finance:prepare') and result is null);
--> statement-breakpoint
create policy returns on finance.statement for update to mosque_api
  using (app.at_site('finance:review') and result is null and dropped_at is null and ready_at is not null)
  with check (app.at_site('finance:review') and result is null and ready_at is null and note is not null and dropped_at is null);
--> statement-breakpoint
create policy adds on finance.statement_line for insert to mosque_api
  with check (app.at_site('finance:prepare') and num_nonnulls(journal_id, explanation) = 0 and exists (
    select from finance.statement s where s.id = statement_id and s.prepared_by = app.actor() and s.prepared_at = app.time()));
--> statement-breakpoint
create policy matches on finance.statement_line for update to mosque_api
  using (app.at_site('finance:prepare')) with check (app.at_site('finance:prepare'));
--> statement-breakpoint
create policy explains on finance.open_item for insert to mosque_api with check (app.at_site('finance:prepare'));
--> statement-breakpoint
create policy rewords on finance.open_item for update to mosque_api
  using (app.at_site('finance:prepare')) with check (app.at_site('finance:prepare'));
--> statement-breakpoint
create function app.at_the_bank(the_journal uuid) returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.pence), 0)::bigint from finance.line l where l.journal_id = the_journal and l.account = 'bank'
$$;
--> statement-breakpoint
-- The first thing that keeps a statement from being closed, or nothing.
create function app.statement_gap(the_statement uuid) returns text language plpgsql stable security definer set search_path = '' as $$
declare s finance.statement; earlier finance.statement;
begin
  select * into s from finance.statement where id = the_statement;
  select * into earlier from finance.statement where result = 'approved' order by to_on desc limit 1;
  if earlier.id is not null and (s.from_on <> earlier.to_on + 1 or s.opening_pence <> earlier.closing_pence) then
    return 'statement_not_next';
  end if;
  if s.opening_pence + (select coalesce(sum(l.pence), 0) from finance.statement_line l where l.statement_id = s.id) <> s.closing_pence then
    return 'statement_sum';
  end if;
  if exists (select from finance.statement_line l where l.statement_id = s.id and num_nonnulls(l.journal_id, l.explanation) = 0) then
    return 'statement_lines_open';
  end if;
  if exists (select from finance.journal j where j.booked_on <= s.to_on and app.at_the_bank(j.id) <> 0
      and not exists (select from finance.statement_line l where l.journal_id = j.id)
      and not exists (select from finance.open_item o where o.statement_id = s.id and o.journal_id = j.id)) then
    return 'statement_entries_open';
  end if;
  return null;
end $$;
--> statement-breakpoint
revoke execute on function app.at_the_bank(uuid), app.statement_gap(uuid) from public;
--> statement-breakpoint
grant execute on function app.at_the_bank(uuid), app.statement_gap(uuid) to mosque_api;
--> statement-breakpoint
create function app.move_statement() returns trigger language plpgsql security definer set search_path = '' as $$
declare gap text;
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.ready_at, new.note, new.dropped_at) > 0 then
      raise exception 'a new statement is not ready' using errcode = 'restrict_violation';
    end if;
    if new.to_on > app.today() then perform app.no('statement_future'); end if;
    return new;
  end if;
  if old.dropped_at is not null or new.dropped_at <> app.time()
     or (new.ready_at is distinct from old.ready_at and new.ready_at <> app.time()) then
    raise exception 'a statement moves now, and stays dropped' using errcode = 'restrict_violation';
  end if;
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
  if new.result = 'approved' or (new.ready_at is not null and old.ready_at is null) then
    -- An approval takes no part of the book by surprise: nothing is posted while this looks.
    perform pg_advisory_xact_lock(hashtextextended('book:' || new.mosque_id, 0));
    gap := app.statement_gap(new.id);
    if gap is not null then perform app.no(gap); end if;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger move_statement before insert or update on finance.statement for each row execute function app.move_statement();
--> statement-breakpoint
create function app.match_line() returns trigger language plpgsql security definer set search_path = '' as $$
declare s finance.statement; moves constant text[] := '{journal_id,explanation}';
begin
  -- A statement that is marked ready, approved or dropped at this moment finishes first.
  select * into s from finance.statement where id = new.statement_id for share;
  if tg_table_name = 'open_item' then
    if tg_op = 'UPDATE' and (new.statement_id, new.journal_id) is distinct from (old.statement_id, old.journal_id) then
      raise exception 'only the words can change' using errcode = 'restrict_violation';
    end if;
    if num_nonnulls(s.ready_at, s.result, s.dropped_at) > 0 then perform app.no('statement_locked'); end if;
    if app.at_the_bank(new.journal_id) = 0 or exists (select from finance.statement_line l where l.journal_id = new.journal_id) then
      perform app.no('entry_not_open');
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.on_day not between s.from_on and s.to_on then perform app.no('line_day'); end if;
    return new;
  end if;
  if (to_jsonb(new) - moves) is distinct from (to_jsonb(old) - moves) then
    raise exception 'a line of the bank does not change' using errcode = 'restrict_violation';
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
create trigger match_line before insert or update on finance.statement_line for each row execute function app.match_line();
--> statement-breakpoint
create trigger match_line before insert or update on finance.open_item for each row execute function app.match_line();
--> statement-breakpoint

-- The public page: who receives the money, for what, and until when.
do $$
declare name text; live text;
begin
  for name, live in values ('recipient','ended_at is null'), ('fund','closed_at is null'), ('campaign','stopped_at is null') loop
    execute format($p$create policy visitors on finance.%1$I for select to mosque_public
      using (result = 'approved' and %2$s and exists (
        select from pub.site s where s.mosque_id = %1$I.mosque_id and 'finance' = any(s.services)))$p$, name, live);
  end loop;
end $$;
--> statement-breakpoint

-- Privileges.
grant usage on schema finance to mosque_api, mosque_public, mosque_worker;
--> statement-breakpoint
grant select on all tables in schema finance to mosque_api;
--> statement-breakpoint
grant insert on finance.recipient, finance.fund, finance.campaign, finance.gift, finance.declaration, finance.event,
  finance.claim, finance.entry, finance.entry_part, finance.statement, finance.statement_line, finance.open_item to mosque_api;
--> statement-breakpoint
grant update (reviewed_by, reviewed_at, result, reason) on finance.recipient, finance.fund, finance.campaign,
  finance.claim, finance.entry, finance.statement to mosque_api;
--> statement-breakpoint
grant update (closed_at) on finance.fund to mosque_api;
--> statement-breakpoint
grant update (stopped_at, stopped_by) on finance.campaign to mosque_api;
--> statement-breakpoint
grant update (session_ref) on finance.gift to mosque_api;
--> statement-breakpoint
grant update (cancelled_at, cancelled_by) on finance.declaration to mosque_api;
--> statement-breakpoint
grant update (state, explanation, explained_by) on finance.event to mosque_api;
--> statement-breakpoint
grant update (sent_on, held) on finance.claim to mosque_api;
--> statement-breakpoint
grant update (independent) on finance.entry to mosque_api;
--> statement-breakpoint
grant update (ready_at, note, dropped_at) on finance.statement to mosque_api;
--> statement-breakpoint
grant update (journal_id, explanation) on finance.statement_line to mosque_api;
--> statement-breakpoint
grant update (explanation) on finance.open_item to mosque_api;
--> statement-breakpoint
grant select (org_id, mosque_id, legal_name, register, register_number, provider_account, gift_aid, result, ended_at) on finance.recipient to mosque_public;
--> statement-breakpoint
grant select (id, org_id, mosque_id, name, kind, rules, decided_by, fees_from, gift_aid_to, result, closed_at) on finance.fund to mosque_public;
--> statement-breakpoint
grant select (id, org_id, mosque_id, fund_id, title, about, opens_at, closes_at, least_pence, most_pence, result, stopped_at) on finance.campaign to mosque_public;
--> statement-breakpoint

-- The worker writes the book from what the payment company signed. It never sees who gave.
grant select on finance.fund, finance.campaign, finance.gift, finance.event, finance.journal,
  finance.line, finance.deposit, finance.deposit_item to mosque_worker;
--> statement-breakpoint
grant select (id, org_id, mosque_id, provider_account, prepared_by, prepared_at, result, ended_at) on finance.recipient to mosque_worker;
--> statement-breakpoint
grant insert on finance.event, finance.journal, finance.line, finance.deposit, finance.deposit_item to mosque_worker;
--> statement-breakpoint
grant update (status, payment_ref, paid_at) on finance.gift to mosque_worker;
--> statement-breakpoint
grant update (state, problem, handled_at) on finance.event to mosque_worker;
--> statement-breakpoint
grant update (status, problem) on finance.deposit to mosque_worker;
--> statement-breakpoint
grant update (journal_id) on finance.deposit_item to mosque_worker;
--> statement-breakpoint
do $$
declare name text;
begin
  foreach name in array '{recipient,fund,campaign,gift,event,journal,line,deposit,deposit_item}'::text[] loop
    execute format($p$create policy reads on finance.%I for select to mosque_worker using (app.scope() = 'money')$p$, name);
  end loop;
  foreach name in array '{gift,event,deposit,deposit_item}'::text[] loop
    execute format($p$create policy settles on finance.%I for update to mosque_worker
      using (app.scope() = 'money') with check (app.scope() = 'money')$p$, name);
  end loop;
  foreach name in array '{line,deposit,deposit_item}'::text[] loop
    execute format($p$create policy adds on finance.%I for insert to mosque_worker with check (app.scope() = 'money')$p$, name);
  end loop;
  -- What waits for somebody, for a message that says so. Never what it is.
  foreach name in array '{recipient,fund,campaign,event,deposit,claim,entry,statement}'::text[] loop
    execute format($p$create policy rounds on finance.%I for select to mosque_worker using (app.scope() = 'job')$p$, name);
  end loop;
end $$;
--> statement-breakpoint
-- An entry of people comes from their approval, and never from a program.
create policy adds on finance.journal for insert to mosque_worker
  with check (app.scope() = 'money' and kind <> 'entry' and posted_at = app.time()
    and made_in = pg_current_xact_id()::text);
--> statement-breakpoint
create policy adds on finance.event for insert to mosque_worker
  with check (app.scope() = 'money' and state = 'waiting' and received_at = app.time());
--> statement-breakpoint
create policy finds on finance.recipient for select to mosque_worker using (app.scope() = 'relay' and result = 'approved');
--> statement-breakpoint
grant select (id, org_id, mosque_id, prepared_by, prepared_at, result) on finance.claim, finance.entry to mosque_worker;
--> statement-breakpoint
grant select (id, org_id, mosque_id, prepared_by, prepared_at, result, ready_at, dropped_at) on finance.statement to mosque_worker;
--> statement-breakpoint
create policy money_reads on registry.mosque for select to mosque_worker
  using (app.scope() = 'money' and org_id = app.org() and id = app.mosque());
--> statement-breakpoint

-- Retention. A gift that was never paid goes with its declaration. A paid gift stays in the book,
-- which names nobody, and its declaration goes when HMRC can no longer ask about it.
grant delete on finance.gift, finance.declaration, finance.event to mosque_worker;
--> statement-breakpoint
-- Asked as the owner, because the worker sees neither a declaration nor a claim.
create policy cleaning on finance.claim for select to mosque_owner using (app.scope() = 'cleanup');
--> statement-breakpoint
create policy cleaning on finance.claim_item for select to mosque_owner using (app.scope() = 'cleanup');
--> statement-breakpoint
create function app.declaration_needed(the_gift uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from finance.claim_item i join finance.claim c on c.id = i.claim_id
    where i.gift_id = the_gift and i.released_at is null
      and (c.held or c.result is null or c.reviewed_at > now() - interval '7 years'))
$$;
--> statement-breakpoint
revoke execute on function app.declaration_needed(uuid) from public;
--> statement-breakpoint
grant execute on function app.declaration_needed(uuid) to mosque_worker;
--> statement-breakpoint
grant select (id, given_at, org_id, mosque_id) on finance.declaration to mosque_worker;
--> statement-breakpoint
create policy clean_up on finance.gift to mosque_worker
  using (app.scope() = 'cleanup' and status <> 'paid' and created_at < now() - interval '30 days') with check (false);
--> statement-breakpoint
-- An unclaimed gift can be claimed for a little over four years.
create policy clean_up on finance.declaration to mosque_worker
  using (app.scope() = 'cleanup' and given_at < now() - interval '5 years' and not app.declaration_needed(id)) with check (false);
--> statement-breakpoint
create policy clean_up on finance.event to mosque_worker
  using (app.scope() = 'cleanup' and state in ('done','explained') and received_at < now() - interval '400 days') with check (false);
