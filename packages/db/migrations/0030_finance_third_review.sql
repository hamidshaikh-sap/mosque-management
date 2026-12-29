-- What the third review of finance found. Records from before a stricter rule stay as they are.
ALTER TABLE "finance"."event" DROP CONSTRAINT "event_says";--> statement-breakpoint
ALTER TABLE "finance"."open_item" DROP CONSTRAINT "open_item_says";--> statement-breakpoint
ALTER TABLE "finance"."statement_line" DROP CONSTRAINT "statement_line_says";--> statement-breakpoint
CREATE INDEX "deposit_item_returned" ON "finance"."deposit_item" USING btree ("org_id","mosque_id") WHERE "finance"."deposit_item"."source" like 'deposit_failed:%';--> statement-breakpoint
ALTER TABLE "finance"."event" ADD CONSTRAINT "event_says" CHECK ("finance"."event"."explanation" ~ '[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}.*[[:space:]].*[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}') NOT VALID;--> statement-breakpoint
ALTER TABLE "finance"."open_item" ADD CONSTRAINT "open_item_says" CHECK ("finance"."open_item"."explanation" ~ '[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}.*[[:space:]].*[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}') NOT VALID;--> statement-breakpoint
ALTER TABLE "finance"."statement_line" ADD CONSTRAINT "statement_line_says" CHECK ("finance"."statement_line"."explanation" ~ '[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}.*[[:space:]].*[^[:space:]!-@\u005b-\u0060{-~\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2000-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U000e0000-\U000e0fff]{2}') NOT VALID;--> statement-breakpoint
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
       or exists (select from finance.deposit) or exists (select from finance.journal)
       -- What was only practised would go on as real: it has to be stopped, dropped or refused first.
       or exists (select from finance.campaign c where c.result = 'approved' and c.stopped_at is null and c.closes_at > app.time())
       or exists (select from finance.statement s where s.dropped_at is null)
       or exists (select from finance.entry e where e.result is null)) then
    perform app.no('recipient_other_mode');
  end if;
  update finance.recipient set ended_at = new.reviewed_at
    where result = 'approved' and ended_at is null and id <> new.id;
  return new;
end $$;
--> statement-breakpoint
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
    -- A deposit that came back is booked back by itself, once it is in the book. People can say what
    -- it was only when that never happens: its list does not add up, or was never seen here.
    if exists (select from finance.deposit d where 'deposit_failed:' || d.id = item.source
        and (d.status = 'posted' or (d.status = 'open' and d.problem is null))) then
      perform app.no('entry_item_waits');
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
-- Where no older record breaks a rule, it holds for every record. A restore asks which ones do not.
do $$
declare c record;
begin
  for c in select conrelid::regclass as at, conname as name from pg_constraint
      where contype = 'c' and not convalidated and connamespace = 'finance'::regnamespace loop
    begin
      execute format('alter table %s validate constraint %I', c.at, c.name);
    exception when check_violation then
      raise notice 'Older records stay as they are: %', c.name;
    end;
  end loop;
end $$;
