-- Only two modes from now on:
--   natural  shown as "Physical": one deck, played at a real table, rated by votes (unchanged, same ratings)
--   online   ranked games from Durak Online (booked by Durak Online's server later, never started here)
-- Double Single, Single Double and Double Double can no longer be started. Nothing is deleted:
-- past games, ballots and ratings in those modes stay in the database and in players' history,
-- and a mode can be switched back on by setting startable = true below.

create table if not exists private.mode_settings (
  mode public.durak_mode primary key,
  startable boolean not null  -- may a new table be created in this mode?
);
insert into private.mode_settings (mode, startable) values
  ('natural', true),
  ('online', false),           -- online games are played on Durak Online, not at a Durak Ranked table
  ('double_single', false),
  ('single_double', false),
  ('double_double', false)
on conflict (mode) do update set startable = excluded.startable;
revoke all on private.mode_settings from public, anon, authenticated;

-- every existing player gets an Online rating (new players get it from the signup trigger,
-- which inserts one rating row per enum value)
insert into public.ratings (user_id, mode)
select id, 'online'::public.durak_mode from public.profiles
on conflict (user_id, mode) do nothing;

create or replace function public.create_table(p_mode public.durak_mode default 'natural',p_group uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid:=private.current_user_id(); tid uuid;
begin
 if not exists (select 1 from private.mode_settings s where s.mode = p_mode and s.startable) then
  raise exception 'This game mode is not available. Start a Physical table instead.';
 end if;
 if p_group is not null and not private.is_group_member(p_group,uid) then raise exception 'Not a member of that group'; end if;
 insert into public.tables(code,mode,group_id,host_id) values(private.new_code(),p_mode,p_group,uid) returning id into tid;
 insert into public.table_members(table_id,user_id) values(tid,uid);
 return tid;
end $$;
