-- Run once per database server by its administrator, before migrations.
-- Passwords are set separately; none are stored in this repository.
do $$
declare r text;
begin
  foreach r in array array['mosque_owner','mosque_api','mosque_worker','mosque_public'] loop
    if not exists (select from pg_roles where rolname = r) then
      execute format('create role %I login nosuperuser nocreatedb nocreaterole nobypassrls noinherit', r);
    end if;
  end loop;
  -- A hosted administrator is not a superuser. It must be able to act for the owner, to create the
  -- database in the owner's name and to restore records later.
  if not (select rolsuper from pg_roles where rolname = current_user) then
    execute format('grant mosque_owner to %I with inherit true, set true', current_user);
  end if;
end $$;
alter role mosque_public set default_transaction_read_only = on;
alter role mosque_public set statement_timeout = '3s';
alter role mosque_api set statement_timeout = '15s';
alter role mosque_api set idle_in_transaction_session_timeout = '15s';
alter role mosque_worker set statement_timeout = '60s';
alter role mosque_worker set idle_in_transaction_session_timeout = '60s';
