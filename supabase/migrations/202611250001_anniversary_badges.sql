-- One-month anniversary (26 Nov 2026): two badges and the numbers for a banner on Home.
--
-- Badges are derived, never stored, like reputation stars: a player has one when a round they
-- sat in has a recorded result (a confirmed or tied game) and the round started in the right
-- window. A result voided by a correction does not count. Dates are in Europe/Zurich.
--   founder       played in the first month, up to and including the anniversary day.
--   anniversary   played on the anniversary day itself.
-- Nothing here touches ratings.

create or replace function private.player_badges(p_user uuid) returns text[]
language sql stable security definer set search_path = '' as $$
 with played as (
  select (ro.started_at at time zone 'Europe/Zurich')::date as day
  from public.round_players rp
  join public.rounds ro on ro.id = rp.round_id
  where rp.user_id = p_user
   and exists (select 1 from public.round_games g where g.round_id = ro.id and g.state in ('confirmed','tied'))
 )
 select array_remove(array[
  case when exists (select 1 from played where day <= date '2026-11-26') then 'founder' end,
  case when exists (select 1 from played where day = date '2026-11-26') then 'anniversary' end
 ], null)
$$;

-- Stars now come with badges, so screens that show stars get badges in the same request.
-- Adding a column to the result needs a drop; the old frontend ignores the extra column.
drop function if exists public.player_reputation(uuid[]);
create function public.player_reputation(p_users uuid[])
returns table(user_id uuid, stars int, dishonest int, voted int, badges text[])
language sql stable security definer set search_path = '' as $$
 select u.id, greatest(1, 5 - s.dishonest)::int, s.dishonest, s.voted, private.player_badges(u.id)
 from (select distinct x as id from unnest(p_users[1:100]) x where x is not null) u
 cross join lateral (
  select count(*) filter (where w.kind is not null)::int as dishonest, count(*)::int as voted
  from private.reputation_window(u.id) w
 ) s
$$;

-- App-wide totals for the anniversary banner: recorded games and the players who sat in them.
-- Counts only, so it reveals nothing about any one table.
create or replace function public.app_totals() returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
  'games', (select count(*) from public.round_games where state in ('confirmed','tied')),
  'players', (select count(distinct rp.user_id) from public.round_players rp
   where exists (select 1 from public.round_games g where g.round_id = rp.round_id and g.state in ('confirmed','tied')))
 )
$$;

revoke execute on function private.player_badges(uuid) from public, anon, authenticated;
revoke execute on function public.player_reputation(uuid[]) from public, anon;
grant execute on function public.player_reputation(uuid[]) to authenticated;
revoke execute on function public.app_totals() from public, anon;
grant execute on function public.app_totals() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Anniversary tournament, 26–27 Nov 2026 (Zurich), natural mode.
--
-- Everyone takes part automatically. The tournament rating is a separate Elo V2 replay (same
-- formula and K as the real ratings, no losing-streak penalty) over only the natural games whose
-- round started in the window, with everyone starting at 400. The same games count for the
-- normal ratings as usual; nothing is stored, so corrections and votes show up immediately.
-- A player needs at least 5 tournament games to be ranked. Prize: a deck of cards.

create or replace function private.tournament_window() returns tstzrange
language sql immutable set search_path = '' as $$
 select tstzrange(timestamp '2026-11-26 00:00' at time zone 'Europe/Zurich',
                  timestamp '2026-11-28 00:00' at time zone 'Europe/Zurich', '[)')
$$;

-- Everyone with a tournament game: rating, games, losses, and whether they have enough games to rank.
create or replace function public.tournament_standings()
returns table(user_id uuid, username text, rating numeric, games int, losses int, qualified boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
 k numeric; r record; g record; ids uuid[]; rats numeric[];
 v_rating jsonb := '{}'; v_played jsonb := '{}'; v_lost jsonb := '{}'; v_delta jsonb; d record;
begin
 select c.k into k from private.rating_config c;
 for r in
  select ro.id from public.rounds ro join public.tables t on t.id = ro.table_id
  where t.mode = 'natural' and ro.started_at <@ private.tournament_window()
   and exists (select 1 from public.round_games x where x.round_id = ro.id and x.state in ('confirmed','tied'))
  order by ro.started_at, ro.id
 loop
  -- Every game of a round uses the ratings from the start of the round, as in the real replay.
  select array_agg(rp.user_id order by rp.user_id),
         array_agg(coalesce((v_rating ->> rp.user_id::text)::numeric, 400) order by rp.user_id)
   into ids, rats
  from public.round_players rp where rp.round_id = r.id;
  v_delta := '{}';
  for g in
   select x.id, x.loser_ids from public.round_games x
   where x.round_id = r.id and x.state in ('confirmed','tied') order by x.slot
  loop
   for d in select * from private.elo_v2_game_deltas(ids, rats, g.loser_ids, k, g.id::text) loop
    v_delta := v_delta || jsonb_build_object(d.user_id::text, coalesce((v_delta ->> d.user_id::text)::numeric, 0) + d.delta);
    v_played := v_played || jsonb_build_object(d.user_id::text, coalesce((v_played ->> d.user_id::text)::int, 0) + 1);
    v_lost := v_lost || jsonb_build_object(d.user_id::text,
     coalesce((v_lost ->> d.user_id::text)::int, 0) + (d.user_id = any(g.loser_ids))::int);
   end loop;
  end loop;
  for d in select key, value from jsonb_each_text(v_delta) loop
   v_rating := v_rating || jsonb_build_object(d.key, coalesce((v_rating ->> d.key)::numeric, 400) + d.value::numeric);
  end loop;
 end loop;
 return query
 select p.id, p.username, (v_rating ->> p.id::text)::numeric, (v_played ->> p.id::text)::int,
  coalesce((v_lost ->> p.id::text)::int, 0), (v_played ->> p.id::text)::int >= 5
 from public.profiles p
 where v_played ? p.id::text
 order by ((v_played ->> p.id::text)::int >= 5) desc, (v_rating ->> p.id::text)::numeric desc, p.username;
end $$;

revoke execute on function private.tournament_window() from public, anon, authenticated;
revoke execute on function public.tournament_standings() from public, anon;
grant execute on function public.tournament_standings() to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Month 1 review: your own numbers from the first month, 26 Oct through 25 Nov 2026 (Zurich),
-- every mode. Recorded games only (confirmed or tied); a shared loss counts as a loss.

create or replace function public.my_month_review() returns jsonb
language sql stable security definer set search_path = '' as $$
 with me as (select private.current_user_id() as id),
 mine as (
  select g.id, g.round_id, g.loser_ids, t.mode, ro.started_at, g.slot,
   (select id from me) = any(g.loser_ids) as lost
  from public.round_players rp
  join public.rounds ro on ro.id = rp.round_id
  join public.tables t on t.id = ro.table_id
  join public.round_games g on g.round_id = ro.id and g.state in ('confirmed','tied')
  where rp.user_id = (select id from me)
   and ro.started_at < timestamp '2026-11-26 00:00' at time zone 'Europe/Zurich'
 ),
 runs as (
  -- Games in a row without losing: each loss starts a new group.
  select count(*) filter (where not lost) as n
  from (select lost, count(*) filter (where lost) over (order by started_at, round_id, slot) as grp from mine) s
  group by grp
 ),
 climb as (
  -- Rating after each game, per mode, from the real ledger.
  select m.mode, 1200 + sum(l.delta) over (partition by m.mode order by m.started_at, m.round_id, m.slot) as rating
  from mine m join public.rating_ledger l on l.game_id = m.id and l.user_id = (select id from me)
 ),
 peak as (select mode, rating from climb order by rating desc limit 1),
 fav as (select mode, count(*) as n from mine group by mode order by n desc, mode limit 1),
 rival as (
  select rp.user_id, count(*) as n
  from mine m join public.round_players rp on rp.round_id = m.round_id and rp.user_id <> (select id from me)
  group by rp.user_id order by n desc, rp.user_id limit 1
 ),
 best as (
  select max(l.delta) as gain from mine m join public.rating_ledger l on l.game_id = m.id and l.user_id = (select id from me)
 )
 select jsonb_build_object(
  'games', (select count(*) from mine),
  'losses', (select count(*) filter (where lost) from mine),
  'days', (select count(distinct (started_at at time zone 'Europe/Zurich')::date) from mine),
  'players_met', (select count(distinct rp.user_id) from mine m join public.round_players rp
                  on rp.round_id = m.round_id and rp.user_id <> (select id from me)),
  'longest_clean_run', coalesce((select max(n) from runs), 0),
  'favourite_mode', (select mode from fav),
  'peak', (select jsonb_build_object('mode', mode, 'rating', round(rating::numeric, 2)) from peak),
  'best_gain', (select round(gain::numeric, 2) from best),
  'rival', (select jsonb_build_object('id', r.user_id, 'name', p.username, 'games', r.n)
            from rival r join public.profiles p on p.id = r.user_id)
 )
$$;

revoke execute on function public.my_month_review() from public, anon;
grant execute on function public.my_month_review() to authenticated;
