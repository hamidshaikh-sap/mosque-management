-- The logo: written by one site at a time, read by anyone while the site is visible.
alter table pub.site_logo enable row level security;
--> statement-breakpoint
alter table pub.site_logo force row level security;
--> statement-breakpoint
create policy one_site on pub.site_logo to mosque_api
  using (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff')
  with check (org_id = app.org() and mosque_id = app.mosque() and app.scope() = 'staff');
--> statement-breakpoint
create policy visitors on pub.site_logo for select to mosque_public
  using (exists (select from pub.site s where s.mosque_id = site_logo.mosque_id));
--> statement-breakpoint
grant select on pub.site_logo to mosque_public, mosque_worker;
--> statement-breakpoint
grant select, insert, update, delete on pub.site_logo to mosque_api;
