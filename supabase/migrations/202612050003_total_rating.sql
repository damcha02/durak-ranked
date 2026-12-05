-- Total: one Elo rating over Physical and Online games together, next to the separate Physical
-- and Online ratings. The Christmas tournament is played for the Total.
--
-- * 'total' is a rating-only mode (202612050002): no table is ever started in it. Its rating is a
--   third Elo V2 replay over every Physical ('natural') and Online game, in the order they were
--   played (rounds by started_at), with the same K and losing-streak rule as the other ratings.
-- * Every rebuild of Physical or Online also rebuilds the Total, so votes, corrections and online
--   bookings keep it current without changes to their code.
-- * A game already has a ledger row in its own mode (public.rating_ledger, one row per game and
--   player), so the Total keeps its changes in public.total_ledger. The many queries that read
--   rating_ledger stay as they are.
-- * With the legacy V1 formula (rollback only) the Total is still replayed with V2.
-- * The old modes (Double Single, Single Double, Double Double) are not part of the Total.

-- Does a game at a table of this mode count for this rating?
create or replace function private.rated_in(p_table_mode public.durak_mode, p_rating public.durak_mode)
returns boolean language sql immutable set search_path = '' as $$
 select p_table_mode = p_rating or (p_rating = 'total' and p_table_mode in ('natural', 'online'))
$$;
revoke execute on function private.rated_in(public.durak_mode, public.durak_mode) from public, anon, authenticated;

insert into private.mode_settings (mode, startable) values ('total', false)
on conflict (mode) do update set startable = false;

-- every player gets a Total rating (new players get it from the signup trigger, one row per enum value)
insert into public.ratings (user_id, mode)
select id, 'total'::public.durak_mode from public.profiles
on conflict (user_id, mode) do nothing;

create table public.total_ledger (
 game_id uuid not null references public.round_games(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 delta double precision not null,
 recorded_at timestamptz not null,
 streak_extra double precision not null default 0,
 loss_streak int,
 primary key (game_id, user_id)
);
create index total_ledger_by_user on public.total_ledger(user_id, recorded_at);
-- read only through the history functions below
alter table public.total_ledger enable row level security;
revoke all on public.total_ledger from public, anon, authenticated;

-- The V2 replay, counting the games of every table mode that is rated in p_mode.
create or replace function private.elo_v2_replay(p_mode public.durak_mode, p_k numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; g record; n int; ids uuid[]; rats numeric[]; streak_from timestamptz; penalized uuid[];
begin
 create temporary table if not exists elo_v2_ratings(
  user_id uuid primary key, rating numeric not null, games int not null, losses int not null,
  loss_streak int not null default 0) on commit drop;
 create temporary table if not exists elo_v2_ledger(
  game_id uuid not null, user_id uuid not null, delta numeric not null, recorded_at timestamptz not null,
  streak_extra numeric not null default 0, loss_streak int,
  primary key(game_id,user_id)) on commit drop;
 truncate table pg_temp.elo_v2_ratings, pg_temp.elo_v2_ledger;
 select case when c.streak_rule='loss_streak_v1' then c.streak_from end into streak_from from private.rating_config c;
 insert into pg_temp.elo_v2_ratings(user_id,rating,games,losses,loss_streak)
 select rat.user_id,1200,0,0,0 from public.ratings rat where rat.mode=p_mode;
 for r in
  select ro.id,ro.started_at from public.rounds ro join public.tables t on t.id=ro.table_id
  where private.rated_in(t.mode,p_mode) and exists(select 1 from public.round_games x where x.round_id=ro.id and x.state in ('confirmed','tied'))
  order by ro.started_at,ro.id
 loop
  select count(*) into n from public.round_players rp where rp.round_id=r.id;
  if n<3 then raise exception 'Invalid historical round with fewer than 3 players'; end if;
  select array_agg(s.user_id order by s.user_id),array_agg(s.rating order by s.user_id) into ids,rats
  from public.round_players rp join pg_temp.elo_v2_ratings s on s.user_id=rp.user_id
  where rp.round_id=r.id;
  if coalesce(cardinality(ids),0)<>n then raise exception 'Round player without a rating row in this mode'; end if;
  for g in
   select x.id,x.loser_ids,x.finalized_at from public.round_games x
   where x.round_id=r.id and x.state in ('confirmed','tied') order by x.slot
  loop
   if streak_from is null or r.started_at<streak_from then
    insert into pg_temp.elo_v2_ledger(game_id,user_id,delta,recorded_at)
    select g.id,d.user_id,d.delta,g.finalized_at from private.elo_v2_game_deltas(ids,rats,g.loser_ids,p_k,g.id::text) d;
   else
    -- Losers for whom this is at least the 4th loss in a row.
    select coalesce(array_agg(s.user_id order by s.user_id),'{}') into penalized
    from pg_temp.elo_v2_ratings s where s.user_id=any(g.loser_ids) and s.loss_streak+1>=4;
    insert into pg_temp.elo_v2_ledger(game_id,user_id,delta,recorded_at,streak_extra,loss_streak)
    select g.id,d.user_id,d.delta,g.finalized_at,d.streak_extra,
     case when d.user_id=any(g.loser_ids) then s.loss_streak+1 else 0 end
    from private.elo_streak_game_deltas(ids,rats,g.loser_ids,p_k,g.id::text,penalized) d
    join pg_temp.elo_v2_ratings s on s.user_id=d.user_id;
    -- Each game of a round moves the count on its own; ratings still change after the round.
    update pg_temp.elo_v2_ratings s set loss_streak=case when s.user_id=any(g.loser_ids) then s.loss_streak+1 else 0 end
    where s.user_id=any(ids);
   end if;
  end loop;
  update pg_temp.elo_v2_ratings s set rating=s.rating+x.total,games=s.games+x.played,losses=s.losses+x.lost
  from (
   select l.user_id,sum(l.delta) as total,count(*)::int as played,
    count(*) filter(where l.user_id=any(rg.loser_ids))::int as lost
   from pg_temp.elo_v2_ledger l join public.round_games rg on rg.id=l.game_id
   where rg.round_id=r.id group by l.user_id
  ) x
  where s.user_id=x.user_id;
 end loop;
end $$;

create or replace function private.rebuild_mode_v2(p_mode public.durak_mode) returns void
language plpgsql security definer set search_path = '' as $$
declare k numeric;
begin
 perform pg_advisory_xact_lock(hashtextextended('durak-rating-'||p_mode::text,0));
 select c.k into k from private.rating_config c;
 perform private.elo_v2_replay(p_mode,k);
 if p_mode='total' then
  delete from public.total_ledger where true;
  insert into public.total_ledger(game_id,user_id,delta,recorded_at,streak_extra,loss_streak)
  select l.game_id,l.user_id,l.delta::double precision,l.recorded_at,l.streak_extra::double precision,l.loss_streak
  from pg_temp.elo_v2_ledger l order by l.game_id,l.user_id;
 else
  delete from public.rating_ledger where mode=p_mode;
  insert into public.rating_ledger(game_id,user_id,mode,delta,recorded_at,streak_extra,loss_streak)
  select l.game_id,l.user_id,p_mode,l.delta::double precision,l.recorded_at,l.streak_extra::double precision,l.loss_streak
  from pg_temp.elo_v2_ledger l order by l.game_id,l.user_id;
 end if;
 update public.ratings rat set rating=s.rating::double precision,games=s.games,losses=s.losses,loss_streak=s.loss_streak
 from pg_temp.elo_v2_ratings s where rat.mode=p_mode and rat.user_id=s.user_id;
end $$;

-- Rebuilding Physical or Online rebuilds the Total too (always after the mode's own lock, so two
-- rebuilds can not wait on each other).
create or replace function private.rebuild_mode(p_mode public.durak_mode) returns void
language plpgsql security definer set search_path = '' as $$
begin
 if p_mode='total' then
  perform private.rebuild_mode_v2('total');
  return;
 end if;
 if (select c.formula from private.rating_config c)='v2' then
  perform private.rebuild_mode_v2(p_mode);
 else
  perform private.rebuild_mode_v1(p_mode);
  update public.ratings set loss_streak=0 where mode=p_mode and loss_streak<>0;
 end if;
 if private.rated_in(p_mode,'total') then
  perform private.rebuild_mode_v2('total');
 end if;
end $$;

-- A player's Total history: like private.player_history, but over Physical and Online games
-- together, with the changes of the Total replay.
create or replace function private.player_total_history(p_user uuid)
returns table(game_id uuid, delta numeric, rating_before numeric, rating_after numeric)
language sql stable security definer set search_path = '' as $$
 with g as (
  select x.id, r.started_at, r.id as round_id, x.slot, coalesce(l.delta::numeric,0) as d
  from public.round_players rp
  join public.rounds r on r.id=rp.round_id
  join public.tables t on t.id=r.table_id
  join public.round_games x on x.round_id=r.id
  left join public.total_ledger l on l.game_id=x.id and l.user_id=rp.user_id
  where rp.user_id=p_user and private.rated_in(t.mode,'total')
   and x.state in ('confirmed','tied','void','unresolved')
 )
 select g.id, round(g.d,2), round(1200+sum(g.d) over w-g.d,2), round(1200+sum(g.d) over w,2)
 from g
 window w as (order by g.started_at,g.round_id,g.slot rows between unbounded preceding and current row)
$$;

-- The rating charts also work for the Total.
create or replace function public.my_rating_history(p_mode public.durak_mode)
returns table(game_id uuid, round_id uuid, slot int, games_in_round int, state public.game_state,
 played_at timestamptz, finalized_at timestamptz, delta numeric, rating_before numeric, rating_after numeric)
language sql stable security definer set search_path = '' as $$
 select x.id, r.id, x.slot,
  (select count(*)::int from public.round_games y where y.round_id=r.id),
  x.state, r.started_at, x.finalized_at, h.delta, h.rating_before, h.rating_after
 from (
  select * from private.player_history(private.current_user_id()) where p_mode<>'total'
  union all
  select * from private.player_total_history(private.current_user_id()) where p_mode='total'
 ) h
 join public.round_games x on x.id=h.game_id
 join public.rounds r on r.id=x.round_id
 join public.tables t on t.id=r.table_id
 where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
 order by r.started_at, r.id, x.slot
$$;

create or replace function public.friend_rating_history(p_user uuid,p_mode public.durak_mode)
returns table(game_id uuid, round_id uuid, slot int, games_in_round int, state public.game_state,
 played_at timestamptz, finalized_at timestamptz, delta numeric, rating_before numeric, rating_after numeric)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid:=private.current_user_id();
begin
 if p_user is null or (p_user<>uid and not private.are_friends(uid,p_user)) then
  raise exception 'You can only see the rating history of your friends';
 end if;
 return query
 select x.id, r.id, x.slot,
  (select count(*)::int from public.round_games y where y.round_id=r.id),
  x.state, r.started_at, x.finalized_at, h.delta, h.rating_before, h.rating_after
 from (
  select * from private.player_history(p_user) where p_mode<>'total'
  union all
  select * from private.player_total_history(p_user) where p_mode='total'
 ) h
 join public.round_games x on x.id=h.game_id
 join public.rounds r on r.id=x.round_id
 join public.tables t on t.id=r.table_id
 where private.rated_in(t.mode,p_mode) and x.state in ('confirmed','tied')
 order by r.started_at, r.id, x.slot;
end $$;

-- Tournaments can be played for the Total: a tournament of mode 'total' counts Physical and Online games.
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
  where private.rated_in(tb.mode, t.mode::public.durak_mode) and ro.started_at <@ win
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

update private.tournaments set mode = 'total' where id = 'christmas-2026';

revoke execute on function private.player_total_history(uuid) from public, anon, authenticated;

select private.rebuild_mode('total');
