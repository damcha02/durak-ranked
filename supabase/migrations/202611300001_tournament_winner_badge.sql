-- Tournament winner badge for the anniversary tournament (26–27 Nov 2026).
--
-- The tournament is over, so the winner is recorded once here instead of being derived on every
-- call: public.tournament_standings() replays the whole tournament, which is too heavy to run for
-- each player whose stars and badges are shown. The winner is the top qualified player, ordered
-- the same way as the standings. Nothing here touches ratings.

create table if not exists private.tournament_winners (
 tournament text primary key,
 user_id uuid not null references public.profiles(id) on delete cascade
);
revoke all on private.tournament_winners from public, anon, authenticated;

insert into private.tournament_winners (tournament, user_id)
select 'anniversary-2026', s.user_id
from public.tournament_standings() s
where s.qualified
order by s.rating desc, s.username
limit 1
on conflict (tournament) do update set user_id = excluded.user_id;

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
  case when exists (select 1 from private.tournament_winners w where w.user_id = p_user) then 'tournament_winner' end,
  case when exists (select 1 from played where day <= date '2026-11-26') then 'founder' end,
  case when exists (select 1 from played where day = date '2026-11-26') then 'anniversary' end
 ], null)
$$;
revoke execute on function private.player_badges(uuid) from public, anon, authenticated;
