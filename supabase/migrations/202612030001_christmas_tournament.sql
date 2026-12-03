-- Christmas tournament, 7–20 Dec 2026 (Zurich), natural mode, 10 games to be ranked.
--
-- Tournaments become rows in private.tournaments instead of one hard-coded window, and
-- public.tournament_standings(p_tournament) replays any of them the same way the anniversary
-- tournament was replayed (202611250001): a separate Elo V2 replay, same formula and K as the real
-- ratings, no losing-streak penalty, over only the games of the tournament's mode whose round
-- started in its window, with everyone starting at its start rating. Nothing is stored and normal
-- ratings are unaffected. The old no-argument tournament_standings() stays, for the anniversary,
-- so the frontend that is live now keeps working until the new one is deployed.

create table if not exists private.tournaments (
 id text primary key,
 mode text not null,
 first_day date not null, -- Zurich dates, both included
 last_day date not null,
 start_rating numeric not null,
 min_games int not null,
 check (first_day <= last_day)
);
revoke all on private.tournaments from public, anon, authenticated;

insert into private.tournaments (id, mode, first_day, last_day, start_rating, min_games) values
 ('anniversary-2026', 'natural', date '2026-11-26', date '2026-11-27', 400, 5),
 ('christmas-2026', 'natural', date '2026-12-07', date '2026-12-20', 400, 10)
on conflict (id) do update set mode = excluded.mode, first_day = excluded.first_day,
 last_day = excluded.last_day, start_rating = excluded.start_rating, min_games = excluded.min_games;

-- Everyone with a game in the tournament: rating, games, losses, and whether they have enough games
-- to rank. Ranked players first by rating, then the rest. An unknown tournament gives no rows.
create or replace function public.tournament_standings(p_tournament text)
returns table(user_id uuid, username text, rating numeric, games int, losses int, qualified boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
 t private.tournaments; win tstzrange;
 k numeric; r record; g record; ids uuid[]; rats numeric[];
 v_rating jsonb := '{}'; v_played jsonb := '{}'; v_lost jsonb := '{}'; v_delta jsonb; d record;
begin
 select * into t from private.tournaments x where x.id = p_tournament;
 if not found then return; end if;
 win := tstzrange(t.first_day::timestamp at time zone 'Europe/Zurich',
                  (t.last_day + 1)::timestamp at time zone 'Europe/Zurich', '[)');
 select c.k into k from private.rating_config c;
 for r in
  select ro.id from public.rounds ro join public.tables tb on tb.id = ro.table_id
  where tb.mode::text = t.mode and ro.started_at <@ win
   and exists (select 1 from public.round_games x where x.round_id = ro.id and x.state in ('confirmed','tied'))
  order by ro.started_at, ro.id
 loop
  -- Every game of a round uses the ratings from the start of the round, as in the real replay.
  select array_agg(rp.user_id order by rp.user_id),
         array_agg(coalesce((v_rating ->> rp.user_id::text)::numeric, t.start_rating) order by rp.user_id)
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
   v_rating := v_rating || jsonb_build_object(d.key, coalesce((v_rating ->> d.key)::numeric, t.start_rating) + d.value::numeric);
  end loop;
 end loop;
 return query
 select p.id, p.username, (v_rating ->> p.id::text)::numeric, (v_played ->> p.id::text)::int,
  coalesce((v_lost ->> p.id::text)::int, 0), (v_played ->> p.id::text)::int >= t.min_games
 from public.profiles p
 where v_played ? p.id::text
 order by ((v_played ->> p.id::text)::int >= t.min_games) desc, (v_rating ->> p.id::text)::numeric desc, p.username;
end $$;

revoke execute on function public.tournament_standings(text) from public, anon;
grant execute on function public.tournament_standings(text) to authenticated;

-- The anniversary standings, as the live frontend still asks for them.
create or replace function public.tournament_standings()
returns table(user_id uuid, username text, rating numeric, games int, losses int, qualified boolean)
language sql stable security definer set search_path = '' as $$
 select * from public.tournament_standings('anniversary-2026')
$$;
revoke execute on function public.tournament_standings() from public, anon;
grant execute on function public.tournament_standings() to authenticated;

drop function if exists private.tournament_window();
