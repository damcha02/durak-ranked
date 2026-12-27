-- Speedrun: its own rating for ranked speedrun rooms on Durak Online.
--
-- * 'speedrun' is a played mode like 'online': its games have their own tables, Elo, history, charts and
--   standings. They do not count for Online, and not for the Total (private.rated_in leaves them out).
-- * Durak Online's server says which games are speedruns: record_online_game has a new last parameter
--   p_speedrun. It is false when it is left out, so a server that does not know it books Online as before.
-- * Nothing is re-rated: there are no speedruns yet.

insert into private.mode_settings (mode, startable) values ('speedrun', false) -- played on Durak Online, not at a table
on conflict (mode) do update set startable = false;

-- every existing player gets a Speedrun rating (new players get it from the signup trigger, one row per enum value)
insert into public.ratings (user_id, mode)
select id, 'speedrun'::public.durak_mode from public.profiles
on conflict (user_id, mode) do nothing;

-- the same as in 202612120001_online_seats.sql, but the game goes into the mode m. Dropped first: with a
-- second function of the same name a call without p_speedrun would be ambiguous
drop function public.record_online_game(text, text, uuid[], uuid, timestamptz);
create function public.record_online_game(
  p_secret text, p_game_ref text, p_players uuid[], p_durak uuid, p_started_at timestamptz,
  p_speedrun boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
 expected text;
 existing uuid;
 n int := coalesce(cardinality(p_players), 0);
 tid uuid;
 rid uuid;
 gid uuid;
 m public.durak_mode := case when p_speedrun then 'speedrun' else 'online' end;
begin
 select c.secret_sha256 into expected from private.online_config c;
 if expected is null then
  raise exception 'Online results are not set up';
 end if;
 if p_secret is null or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') <> expected then
  raise exception 'Not allowed' using errcode = '42501';
 end if;
 if p_game_ref is null or p_game_ref !~ '^[A-Za-z0-9_-]{8,64}$' then
  raise exception 'Invalid game reference';
 end if;

 -- the same game sent twice (a retry after a timeout) is booked once
 perform pg_advisory_xact_lock(hashtextextended('durak-online-game-' || p_game_ref, 0));
 select g.game_id into existing from private.online_games g where g.game_ref = p_game_ref;
 if existing is not null then
  return existing;
 end if;

 if n < 3 or n > 6 then  -- the rating replay needs 3 players, like Durak Online
  raise exception 'An online game has 3 to 6 players';
 end if;
 if array_position(p_players, null) is not null or (select count(distinct u) from unnest(p_players) u) <> n then
  raise exception 'Every player must be listed exactly once';
 end if;
 if (select count(*) from public.profiles p where p.id = any(p_players)) <> n then
  raise exception 'Unknown player';
 end if;
 if p_durak is null or not (p_durak = any(p_players)) then
  raise exception 'The durak must be one of the players';
 end if;
 if p_started_at is null or p_started_at > now() + interval '5 minutes' or p_started_at < now() - interval '1 day' then
  raise exception 'Invalid start time';
 end if;

 insert into public.ratings(user_id, mode)
 select u, m from unnest(p_players) u
 on conflict (user_id, mode) do nothing;

 -- one table per online game; it is closed right away, so it never shows up as an open table
 insert into public.tables(code, mode, host_id) values (private.new_code(), m, p_players[1]) returning id into tid;
 insert into public.rounds(table_id, started_by, state, started_at, ended_at)
 values (tid, p_players[1], 'done', p_started_at, now()) returning id into rid;
 insert into public.round_players(round_id, user_id, seat)
 select rid, u, s from unnest(p_players) with ordinality as x(u, s);
 insert into public.round_games(round_id, slot, state, loser_ids, finalized_at)
 values (rid, 1, 'confirmed', array[p_durak], now()) returning id into gid;
 update public.tables set closed_at = now() where id = tid;

 insert into private.online_games(game_ref, game_id) values (p_game_ref, gid);
 perform private.rebuild_mode(m);
 return gid;
end $$;
revoke all on function public.record_online_game(text, text, uuid[], uuid, timestamptz, boolean) from public;
grant execute on function public.record_online_game(text, text, uuid[], uuid, timestamptz, boolean) to anon;

-- speedruns are decided by the game server too: no correction votes
create or replace function private.reversal_cases_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from public.round_games g
            join public.rounds r on r.id = g.round_id
            join public.tables t on t.id = r.table_id
            where g.id = new.game_id and t.mode in ('online', 'speedrun')) then
  raise exception 'Online games are decided by the game server and can not be corrected';
 end if;
 return new;
end $$;
