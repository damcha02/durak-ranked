-- Luck in Online games, and a luck ranking among friends.
--
-- Durak Online's game review measures luck: how many percentage points the cards (the deal and
-- every card drawn from the deck) lowered a player's Durak chance, against the average over all
-- cards that could have come. Positive is lucky; in every game the luck of all players adds up to 0.
-- The review computes it in the browser. For a ranking it has to be the same for everyone, so
-- Durak Online's luck service (luck/main.mjs there) computes it once per ranked game from the
-- server's replay, with the review's code and seeds, and books it here with record_online_luck.
--
-- * Only the game server may book, with the same secret as record_online_game.
-- * The players come in the order of the replay, which is the seat order of record_online_game's
--   p_players: matched by seat, or (games booked before seats were kept) by username.
-- * Booking a game again replaces its luck (a newer analysis version recomputes old games).
-- Read-only for players: public.friends_luck(). Nothing is re-rated.

create table private.online_luck (
  game_id uuid not null references public.round_games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  luck numeric(7, 2) not null,       -- percentage points, the deal and the draws together
  deal numeric(7, 2) not null,       -- ... of that, the deal
  draws numeric(7, 2) not null,      -- ... of that, the cards drawn later
  version smallint not null,         -- Durak Online's ANALYSIS_VERSION
  booked_at timestamptz not null default now(),
  primary key (game_id, user_id)
);
revoke all on private.online_luck from public, anon, authenticated;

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
 if k < 3 or k > 6 or coalesce(cardinality(p_luck), 0) <> k or coalesce(cardinality(p_deal), 0) <> k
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
revoke all on function public.record_online_luck(text, text, text[], numeric[], numeric[], numeric[], int) from public;
-- the luck service calls it with the public key only (role anon); the secret is the real check
grant execute on function public.record_online_luck(text, text, text[], numeric[], numeric[], numeric[], int) to anon;

-- You and your friends, with the luck of your Online games: games with a known luck, the sum and
-- the average per game (also split into the deal and the draws). Players without such games are
-- left out.
create or replace function public.friends_luck()
returns table(user_id uuid, username text, games int, luck numeric, avg_luck numeric,
              avg_deal numeric, avg_draws numeric)
language sql stable security definer set search_path = '' as $$
 with people as (
  select private.current_user_id() as id
  union
  select case when f.user_a = private.current_user_id() then f.user_b else f.user_a end
  from public.friendships f
  where f.status = 'accepted' and private.current_user_id() in (f.user_a, f.user_b)
 )
 select l.user_id, p.username, count(*)::int, sum(l.luck),
  round(avg(l.luck), 2), round(avg(l.deal), 2), round(avg(l.draws), 2)
 from private.online_luck l
 join people pe on pe.id = l.user_id
 join public.profiles p on p.id = l.user_id
 where private.current_user_id() is not null
 group by l.user_id, p.username
 order by avg(l.luck) desc, p.username
$$;
revoke execute on function public.friends_luck() from public, anon;
grant execute on function public.friends_luck() to authenticated;
