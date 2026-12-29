select app.protect_site('content.notice');
--> statement-breakpoint
select app.protect_site('content.notice_text');
--> statement-breakpoint
-- A notice keeps its dates and owner for life. It can only be taken down, once.
create function app.keep_notice() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'content.notice is kept as a record' using errcode = 'restrict_violation';
  end if;
  if old.withdrawn_at is not null or new.withdrawn_at is null
     or (to_jsonb(new) - '{withdrawn_at,withdrawn_by}'::text[])
        is distinct from (to_jsonb(old) - '{withdrawn_at,withdrawn_by}'::text[]) then
    raise exception 'content.notice can only be withdrawn, once' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_notice before update or delete on content.notice
  for each row execute function app.keep_notice();
--> statement-breakpoint
-- Approved words never change. A draft edit raises the version; an approval changes no words.
create function app.keep_notice_text() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'content.notice_text is kept as a record' using errcode = 'restrict_violation';
  end if;
  if old.status = 'approved' then
    raise exception 'approved text cannot change' using errcode = 'restrict_violation';
  end if;
  if new.status = 'approved' then
    if (to_jsonb(new) - '{status,approved_by,approved_at}'::text[])
       is distinct from (to_jsonb(old) - '{status,approved_by,approved_at}'::text[]) then
      raise exception 'an approval cannot change the text' using errcode = 'restrict_violation';
    end if;
  elsif new.version <> old.version + 1
     or (new.notice_id, new.org_id, new.mosque_id, new.language) is distinct from
        (old.notice_id, old.org_id, old.mosque_id, old.language)
     or not new.writers @> old.writers then
    raise exception 'an edit makes the next version of the same text' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger keep_text before update or delete on content.notice_text
  for each row execute function app.keep_notice_text();
--> statement-breakpoint
create trigger keep_truncate before truncate on content.notice
  for each statement execute function app.refuse_change();
--> statement-breakpoint
create trigger keep_truncate before truncate on content.notice_text
  for each statement execute function app.refuse_change();
--> statement-breakpoint
grant usage on schema content to mosque_api;
--> statement-breakpoint
grant select, insert on content.notice, content.notice_text to mosque_api;
--> statement-breakpoint
grant update (withdrawn_at, withdrawn_by) on content.notice to mosque_api;
--> statement-breakpoint
grant update (version, basis, title, body, status, author_id, writers, saved_at, approved_by, approved_at)
  on content.notice_text to mosque_api;
--> statement-breakpoint

-- The public copy: written by one site at a time, read by anyone while the site is visible.
alter table pub.notice enable row level security;
--> statement-breakpoint
alter table pub.notice force row level security;
--> statement-breakpoint
create policy one_site on pub.notice to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create policy visitors on pub.notice for select to mosque_public
  using (exists (select from pub.site s where s.mosque_id = notice.mosque_id));
--> statement-breakpoint
grant select on pub.notice to mosque_public;
--> statement-breakpoint
grant select, insert, delete on pub.notice to mosque_api;
