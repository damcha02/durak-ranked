-- Seat statistics for Online games: who sits next to you and who sits opposite you.
--
-- Durak Online seats the players in turn order: each player attacks the next one. The game server
-- already sends the players of a ranked game in that order (record_online_game's p_players), so the
-- order is now kept as round_players.seat (1 = first in the list). Physical games have no seats
-- (seat stays null), and online games booked before this migration get them from Durak Online's
-- replays with private.backfill_online_seats (see Durak Online's deploy/backfill_seats.py).
--
-- public.my_seat_stats() then counts, for every player, the games where they sat
--  * 'before'   right before you: they attack you,
--  * 'after'    right after you: you attack them,
--  * 'opposite' opposite you in a 4 player game: your alliance partner.
-- Read-only, nothing is re-rated.

alter table public.round_players add column seat smallint check (seat between 1 and 6);

-- the same as in 202612050001_online_results.sql, but it keeps the seat order of p_players
create or replace function public.record_online_game(
  p_secret text, p_game_ref text, p_players uuid[], p_durak uuid, p_started_at timestamptz
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
 expected text;
 existing uuid;
 n int := coalesce(cardinality(p_players), 0);
 tid uuid;
 rid uuid;
 gid uuid;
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
 select u, 'online'::public.durak_mode from unnest(p_players) u
 on conflict (user_id, mode) do nothing;

 -- one table per online game; it is closed right away, so it never shows up as an open table
 insert into public.tables(code, mode, host_id) values (private.new_code(), 'online', p_players[1]) returning id into tid;
 insert into public.rounds(table_id, started_by, state, started_at, ended_at)
 values (tid, p_players[1], 'done', p_started_at, now()) returning id into rid;
 insert into public.round_players(round_id, user_id, seat)
 select rid, u, s from unnest(p_players) with ordinality as x(u, s);
 insert into public.round_games(round_id, slot, state, loser_ids, finalized_at)
 values (rid, 1, 'confirmed', array[p_durak], now()) returning id into gid;
 update public.tables set closed_at = now() where id = tid;

 insert into private.online_games(game_ref, game_id) values (p_game_ref, gid);
 perform private.rebuild_mode('online');
 return gid;
end $$;
revoke all on function public.record_online_game(text, text, uuid[], uuid, timestamptz) from public;
grant execute on function public.record_online_game(text, text, uuid[], uuid, timestamptz) to anon;

-- One-off backfill for online games booked before seats were kept: p_usernames are the players of
-- the game in seat order, as Durak Online's replay of that game lists them. A game is only changed
-- when it has no seats yet and every username belongs to exactly one of its players; otherwise
-- nothing happens. Returns whether the seats were set. Only for the SQL editor (not callable by
-- anon or authenticated users).
create or replace function private.backfill_online_seats(p_game_ref text, p_usernames text[])
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
 rid uuid;
 n int;
 matched int;
begin
 select x.round_id into rid
 from private.online_games g join public.round_games x on x.id = g.game_id
 where g.game_ref = p_game_ref;
 if rid is null then
  return false;
 end if;
 select count(*) into n from public.round_players rp where rp.round_id = rid;
 if n <> coalesce(cardinality(p_usernames), 0)
    or exists (select 1 from public.round_players rp where rp.round_id = rid and rp.seat is not null) then
  return false;
 end if;

 with wanted as (
  select lower(u) as name, s from unnest(p_usernames) with ordinality as x(u, s)
 ), pairs as (
  select rp.user_id, w.s
  from public.round_players rp
  join public.profiles p on p.id = rp.user_id
  join wanted w on w.name = lower(p.username)
  where rp.round_id = rid
 )
 select least(count(distinct user_id), count(distinct s)) into matched from pairs;
 if matched <> n then
  return false;  -- a username changed since the game, or does not belong to this game
 end if;

 update public.round_players rp set seat = w.s
 from public.profiles p, unnest(p_usernames) with ordinality as w(u, s)
 where rp.round_id = rid and p.id = rp.user_id and lower(p.username) = lower(w.u);
 return true;
end $$;
revoke execute on function private.backfill_online_seats(text, text[]) from public, anon, authenticated;

-- Your seat neighbours and partners in Online games with known seats, with how often you and they
-- lost. expected_losses is your fair share (1/players per game). For 'opposite' (4 players) the
-- alliance lost a game when either of you was the durak; team_losses counts those games and
-- expected_team_losses is the fair share of that (2 of 4 players: one half per game).
create or replace function public.my_seat_stats()
returns table(relation text, user_id uuid, username text, games int, losses int, their_losses int,
              team_losses int, expected_losses numeric, expected_team_losses numeric)
language sql stable security definer set search_path = '' as $$
 with games as (
  select x.round_id, x.loser_ids, me.seat as my_seat,
   (select count(*) from public.round_players rp where rp.round_id = x.round_id) as n
  from public.round_games x
  join public.rounds r on r.id = x.round_id
  join public.tables t on t.id = r.table_id
  join public.round_players me on me.round_id = x.round_id and me.user_id = private.current_user_id()
  where t.mode = 'online' and x.state = 'confirmed' and me.seat is not null
 ), placed as (
  select g.*, o.user_id as other,
   case
    when g.n = 4 and o.seat = (g.my_seat + 1) % 4 + 1 then array['opposite']
    when o.seat = (g.my_seat + g.n - 2) % g.n + 1 then array['before']
    when o.seat = g.my_seat % g.n + 1 then array['after']
   end as relations
  from games g
  join public.round_players o on o.round_id = g.round_id and o.user_id <> private.current_user_id()
 )
 select rel, pl.other, p.username, count(*)::int,
  count(*) filter (where private.current_user_id() = any(pl.loser_ids))::int,
  count(*) filter (where pl.other = any(pl.loser_ids))::int,
  count(*) filter (where private.current_user_id() = any(pl.loser_ids) or pl.other = any(pl.loser_ids))::int,
  round(sum(1.0 / pl.n), 4),
  round(sum(2.0 / pl.n), 4)
 from placed pl
 cross join lateral unnest(pl.relations) rel
 join public.profiles p on p.id = pl.other
 group by rel, pl.other, p.username
 order by rel, count(*) desc, p.username
$$;
revoke execute on function public.my_seat_stats() from public, anon;
grant execute on function public.my_seat_stats() to authenticated;
