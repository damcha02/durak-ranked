-- Ranked games from Durak Online count for the Online rating.
--
-- The Durak Online game server calls public.record_online_game once per finished ranked game.
-- The game is stored like a finished table game in mode 'online' (a closed table, one round with
-- the players, one confirmed game with the durak as the loser), then the normal replay
-- private.rebuild_mode('online') books the Elo. History, the rating chart, statistics and the
-- leaderboard therefore work for online games without any special case.
--
-- * Only the game server may book: it sends a shared secret, the database only keeps its SHA-256
--   (private.online_config, set up as described in Durak Online's deploy/ACCOUNTS.md). The public website key
--   alone can not book anything.
-- * The server is the referee: it knows who lost. Online games are not voted on and can not be
--   corrected with a reversal vote.
-- * Every game has a reference from the server. Sending it again (a retry after a timeout)
--   books it only once.
-- * A draw (the last players ran out of cards at the same time) is not booked.

create table private.online_config (
  id boolean primary key default true check (id),            -- exactly one row
  secret_sha256 text not null check (secret_sha256 ~ '^[0-9a-f]{64}$'),
  updated_at timestamptz not null default now()
);
revoke all on private.online_config from public, anon, authenticated;

create table private.online_games (
  game_ref text primary key,                                  -- the game server's id of the game
  game_id uuid not null unique references public.round_games(id) on delete cascade,
  booked_at timestamptz not null default now()
);
revoke all on private.online_games from public, anon, authenticated;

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
 insert into public.round_players(round_id, user_id) select rid, u from unnest(p_players) u;
 insert into public.round_games(round_id, slot, state, loser_ids, finalized_at)
 values (rid, 1, 'confirmed', array[p_durak], now()) returning id into gid;
 update public.tables set closed_at = now() where id = tid;

 insert into private.online_games(game_ref, game_id) values (p_game_ref, gid);
 perform private.rebuild_mode('online');
 return gid;
end $$;
revoke all on function public.record_online_game(text, text, uuid[], uuid, timestamptz) from public;
-- the game server calls it with the public key only (role anon); the secret is the real check
grant execute on function public.record_online_game(text, text, uuid[], uuid, timestamptz) to anon;

-- The game server decides online games: a reversal vote could let the durak and a friend
-- erase a real loss.
create or replace function private.reversal_cases_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if exists (select 1 from public.round_games g
            join public.rounds r on r.id = g.round_id
            join public.tables t on t.id = r.table_id
            where g.id = new.game_id and t.mode = 'online') then
  raise exception 'Online games are decided by the game server and can not be corrected';
 end if;
 return new;
end $$;
create trigger reversal_cases_guard before insert on public.reversal_cases
for each row execute function private.reversal_cases_guard();
