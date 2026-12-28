-- Ranked games on Durak Online with 7 and 8 players count too: its rooms have up to 8 players, but only games
-- with 3 to 6 were booked. Only these three limits change; nothing is re-rated.

-- the seat order of an online game (a constraint of 202612120001_online_seats.sql)
alter table public.round_players drop constraint round_players_seat_check;
alter table public.round_players add constraint round_players_seat_check check (seat between 1 and 8);

-- the same as in 202612260002_speedrun_rating.sql, with up to 8 players
create or replace function public.record_online_game(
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

 if n < 3 or n > 8 then  -- the rating replay needs 3 players, like Durak Online
  raise exception 'An online game has 3 to 8 players';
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

-- the same as in 202612160001_online_luck.sql, with up to 8 players
create or replace function public.record_online_luck(
  p_secret text, p_game_ref text, p_usernames text[], p_luck numeric[], p_deal numeric[],
  p_draws numeric[], p_version int
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
 expected text;
 gid uuid;
 rid uuid;
 n int;
 k int := coalesce(cardinality(p_usernames), 0);
 seated int;
 matched int;
begin
 select c.secret_sha256 into expected from private.online_config c;
 if expected is null then
  raise exception 'Online results are not set up';
 end if;
 if p_secret is null or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex') <> expected then
  raise exception 'Not allowed' using errcode = '42501';
 end if;
 if k < 3 or k > 8 or coalesce(cardinality(p_luck), 0) <> k or coalesce(cardinality(p_deal), 0) <> k
    or coalesce(cardinality(p_draws), 0) <> k then
  raise exception 'One luck value per player';
 end if;
 if array_position(p_luck, null) is not null or array_position(p_deal, null) is not null
    or array_position(p_draws, null) is not null
    or exists (select 1 from unnest(p_luck || p_deal || p_draws) v where abs(v) > 100) then
  raise exception 'Invalid luck';
 end if;
 if (select count(distinct lower(u)) from unnest(p_usernames) u) <> k then
  raise exception 'Every player must be listed exactly once';
 end if;
 if p_version is null or p_version < 1 or p_version > 1000 then
  raise exception 'Invalid analysis version';
 end if;

 select g.game_id, x.round_id into gid, rid
 from private.online_games g join public.round_games x on x.id = g.game_id
 where g.game_ref = p_game_ref;
 if gid is null then
  return false;  -- not booked (yet): the service tries again later
 end if;
 select count(*), count(rp.seat) into n, seated from public.round_players rp where rp.round_id = rid;
 if n <> k then
  return false;
 end if;

 -- the players with their place in p_usernames: their seat, or (no seats kept) their username
 begin
  with placed as (
   select rp.user_id, case when seated = n then rp.seat::int else w.s::int end as s
   from public.round_players rp
   join public.profiles p on p.id = rp.user_id
   left join unnest(p_usernames) with ordinality as w(u, s) on lower(w.u) = lower(p.username)
   where rp.round_id = rid
  ), ok as (
   select pl.* from placed pl where pl.s between 1 and k
  )
  insert into private.online_luck(game_id, user_id, luck, deal, draws, version)
  select gid, ok.user_id, round(p_luck[ok.s], 2), round(p_deal[ok.s], 2), round(p_draws[ok.s], 2), p_version
  from ok
  on conflict (game_id, user_id) do update
   set luck = excluded.luck, deal = excluded.deal, draws = excluded.draws,
       version = excluded.version, booked_at = now();
  get diagnostics matched = row_count;
  -- every player got a place: else a username changed since the game, or it is not this game
  if matched <> n then
   raise exception using errcode = 'P0001', message = 'luck players do not match';
  end if;
 exception when sqlstate 'P0001' then
  return false;
 end;
 return true;
end $$;
