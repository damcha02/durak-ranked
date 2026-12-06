-- Statistics for every rating: Profile → Statistics ("Expected vs. actual losses", "Durak by number
-- of players", "Who's at the table") and Friends → "Duel" now work for Physical, Online and the Total,
-- like the rating chart. For the Total they count Physical and Online games together
-- (private.rated_in) and use the Total's own Elo (public.total_ledger via private.player_total_history).
-- Signatures and results are unchanged; read-only, nothing is re-rated.

-- A player's history in one rating: private.player_history for a played mode, the Total replay's for 'total'.
create or replace function private.player_rating_history(p_user uuid, p_mode public.durak_mode)
returns table(game_id uuid, delta numeric, rating_before numeric, rating_after numeric)
language sql stable security definer set search_path = '' as $$
 select * from private.player_history(p_user) where p_mode<>'total'
 union all
 select * from private.player_total_history(p_user) where p_mode='total'
$$;
revoke execute on function private.player_rating_history(uuid, public.durak_mode) from public, anon, authenticated;

create or replace function public.my_player_count_stats(p_mode public.durak_mode)
returns table(player_count int, games int, losses int, elo_change numeric)
language sql stable security definer set search_path = '' as $$
 with mine as (
  select x.id, x.loser_ids, h.delta,
   (select count(*)::int from public.round_players rp where rp.round_id=x.round_id) as n
  from private.player_rating_history(private.current_user_id(), p_mode) h
  join public.round_games x on x.id=h.game_id
  join public.rounds r on r.id=x.round_id
  join public.tables t on t.id=r.table_id
  where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
 )
 select n, count(*)::int,
  count(*) filter (where private.current_user_id()=any(loser_ids))::int,
  round(sum(delta),2)
 from mine group by n order by n
$$;

create or replace function public.my_table_effect(p_mode public.durak_mode)
returns table(user_id uuid, username text, games int, losses int, expected_losses numeric)
language sql stable security definer set search_path = '' as $$
 with mine as (
  select x.id, x.round_id, private.current_user_id()=any(x.loser_ids) as lost,
   1.0/(select count(*) from public.round_players rp where rp.round_id=x.round_id) as fair
  from private.player_rating_history(private.current_user_id(), p_mode) h
  join public.round_games x on x.id=h.game_id
  join public.rounds r on r.id=x.round_id
  join public.tables t on t.id=r.table_id
  where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
 )
 select o.user_id, p.username, count(*)::int, count(*) filter (where m.lost)::int, round(sum(m.fair),4)
 from mine m
 join public.round_players o on o.round_id=m.round_id and o.user_id<>private.current_user_id()
 join public.profiles p on p.id=o.user_id
 group by o.user_id, p.username
 order by count(*) desc, p.username
$$;

create or replace function public.duel_stats(p_friend uuid, p_mode public.durak_mode)
returns table(games int, my_losses int, their_losses int, both_lost int)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid:=private.current_user_id();
begin
 if p_friend is null or p_friend=uid or not private.are_friends(uid,p_friend) then
  raise exception 'You can only compare yourself with your friends';
 end if;
 return query
 select count(*)::int,
  count(*) filter (where uid=any(x.loser_ids))::int,
  count(*) filter (where p_friend=any(x.loser_ids))::int,
  count(*) filter (where uid=any(x.loser_ids) and p_friend=any(x.loser_ids))::int
 from private.player_rating_history(uid, p_mode) h
 join public.round_games x on x.id=h.game_id
 join public.rounds r on r.id=x.round_id
 join public.tables t on t.id=r.table_id
 where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
  and exists (select 1 from public.round_players rp where rp.round_id=x.round_id and rp.user_id=p_friend);
end $$;

-- Expected losses use everyone's rating at the start of the round in the chosen rating (for the
-- Total: the Total replay's balance).
create or replace function public.my_expected_losses(p_mode public.durak_mode)
returns table(player_count int, games int, losses numeric, expected_losses numeric)
language sql stable security definer set search_path = '' as $$
 with mine as (
  select x.id, x.round_id, x.loser_ids
  from private.player_rating_history(private.current_user_id(), p_mode) h
  join public.round_games x on x.id=h.game_id
  join public.rounds r on r.id=x.round_id
  join public.tables t on t.id=r.table_id
  where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
 ),
 people as (
  select distinct rp.user_id from mine m join public.round_players rp on rp.round_id=m.round_id
 ),
 hist as (
  select p.user_id, ph.game_id, ph.rating_before
  from people p cross join lateral private.player_rating_history(p.user_id, p_mode) ph
 ),
 seat as (
  select m.id, rp.user_id, hi.rating_before as r
  from mine m
  join public.round_players rp on rp.round_id=m.round_id
  join public.round_games g1 on g1.round_id=m.round_id and g1.slot=1
  join hist hi on hi.user_id=rp.user_id and hi.game_id=g1.id
 ),
 prob as (
  -- Exponent relative to the strongest player keeps every term in [1, 10^(gap/400)].
  select s.id, s.user_id, count(*) over (partition by s.id) as n,
   power(10::numeric,(max(s.r) over (partition by s.id)-s.r)/400) as g
  from seat s
 ),
 game as (
  select p.id, p.user_id, p.n, p.g/sum(p.g) over (partition by p.id) as p from prob p
 )
 select gm.n::int, count(*)::int,
  round(sum(case when private.current_user_id()=any(m.loser_ids) then 1.0/cardinality(m.loser_ids) else 0 end),4),
  round(sum(gm.p),4)
 from game gm join mine m on m.id=gm.id
 where gm.user_id=private.current_user_id()
 group by gm.n order by gm.n
$$;
