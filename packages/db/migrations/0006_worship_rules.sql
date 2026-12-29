select app.protect_site('worship.draft');
--> statement-breakpoint
select app.protect_site('worship.day_head');
--> statement-breakpoint
select app.protect_site('worship.day_revision');
--> statement-breakpoint
select app.protect_site('worship.slot');
--> statement-breakpoint
select app.append_only('worship.day_revision');
--> statement-breakpoint
select app.append_only('worship.slot');
--> statement-breakpoint
-- A submitted draft can be decided once. What was proposed can never be edited.
create function app.keep_draft_content() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'worship.draft is kept as a record' using errcode = 'restrict_violation';
  end if;
  if old.status <> 'submitted' or new.status = 'submitted'
     or (to_jsonb(new) - '{status,rejection,decided_by,decided_at}'::text[])
        is distinct from (to_jsonb(old) - '{status,rejection,decided_by,decided_at}'::text[]) then
    raise exception 'worship.draft content cannot change' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_content before update or delete on worship.draft
  for each row execute function app.keep_draft_content();
--> statement-breakpoint
create trigger keep_content_truncate before truncate on worship.draft
  for each statement execute function app.refuse_change();
--> statement-breakpoint
-- The live revision only moves forward, one step at a time.
create function app.advance_head() returns trigger language plpgsql as $$
begin
  if new.revision <> old.revision + 1 then
    raise exception 'worship.day_head moves one revision at a time' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger one_step before update on worship.day_head
  for each row execute function app.advance_head();
--> statement-breakpoint
grant usage on schema worship to mosque_api;
--> statement-breakpoint
grant select, insert on worship.draft, worship.day_head, worship.day_revision, worship.slot to mosque_api;
--> statement-breakpoint
grant update (status, rejection, decided_by, decided_at) on worship.draft to mosque_api;
--> statement-breakpoint
grant update (revision, status) on worship.day_head to mosque_api;
--> statement-breakpoint
-- Network support may see which public days exist. Drafts and revisions stay closed to it.
create policy network_health on pub.day for select to mosque_api using (app.scope() = 'network');
