-- Durak Online: puzzles. Durak Online has a Puzzles tab (endgames to win); every solved puzzle
-- gives XP, and the XP moves a player along a roadmap where they also see their friends.
-- The puzzles themselves live in Durak Online (web/puzzles/bank.json); here only who solved what.
--
-- puzzle ids: '<level>-<number>' (e.g. '3-017') from the bank, or 'daily-YYYY-MM-DD'.
-- Nobody reads or writes the table directly: only through the functions below.
-- The browser decides whether a puzzle was solved, so XP can be cheated by calling the function
-- by hand; the limits (once per puzzle, at most 80 XP each, 60 puzzles a day, a daily puzzle only
-- around its own day) keep that small. XP never changes a rating.

create table public.puzzle_solves (
 user_id uuid not null references public.profiles(id) on delete cascade,
 puzzle_id text not null check (puzzle_id ~ '^([1-9]-[0-9]{3,4}|daily-[0-9]{4}-[0-9]{2}-[0-9]{2})$'),
 xp int not null check (xp between 0 and 80),
 solved_at timestamptz not null default now(),
 primary key (user_id, puzzle_id)
);
create index puzzle_solves_by_time on public.puzzle_solves(user_id, solved_at);
alter table public.puzzle_solves enable row level security;
revoke all on public.puzzle_solves from anon, authenticated;

-- A solved puzzle. Returns your XP after it. Solving the same puzzle again gives nothing.
create or replace function public.record_puzzle_solve(p_puzzle text, p_xp int)
returns int
language plpgsql security definer set search_path = '' as $$
declare
 uid uuid := private.current_user_id();
 day date;
begin
 if p_puzzle is null or p_puzzle !~ '^([1-9]-[0-9]{3,4}|daily-[0-9]{4}-[0-9]{2}-[0-9]{2})$' then
  raise exception 'Unknown puzzle';
 end if;
 if p_puzzle like 'daily-%' then
  day := substring(p_puzzle from 7)::date;
  -- a day before or after for the time zones: the browser names the day of the player
  if day not between current_date - 1 and current_date + 1 then
   raise exception 'That daily puzzle is over';
  end if;
 end if;
 if (select count(*) from public.puzzle_solves s where s.user_id = uid and s.solved_at > now() - interval '1 day') >= 60 then
  raise exception 'That is enough puzzles for today. Come back tomorrow!';
 end if;
 insert into public.puzzle_solves(user_id, puzzle_id, xp)
 values (uid, p_puzzle, least(greatest(coalesce(p_xp, 0), 0), 80))
 on conflict do nothing;
 return (select coalesce(sum(s.xp), 0)::int from public.puzzle_solves s where s.user_id = uid);
end $$;

-- XP and number of solved puzzles of yourself and your friends (other ids are left out).
create or replace function public.puzzle_progress(p_users uuid[])
returns table(user_id uuid, xp int, solved int, last_solved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := private.current_user_id();
begin
 if coalesce(array_length(p_users, 1), 0) > 500 then
  raise exception 'Too many players';
 end if;
 return query
 select u.id, coalesce(sum(s.xp), 0)::int, count(s.puzzle_id)::int, max(s.solved_at)
 from (select distinct x as id from unnest(p_users) as x) u
 left join public.puzzle_solves s on s.user_id = u.id
 where u.id = uid or private.are_friends(uid, u.id)
 group by u.id;
end $$;

-- The puzzles you solved, newest first.
create or replace function public.my_puzzle_solves()
returns table(puzzle_id text, xp int, solved_at timestamptz)
language sql stable security definer set search_path = '' as $$
 select s.puzzle_id, s.xp, s.solved_at from public.puzzle_solves s
 where s.user_id = private.current_user_id()
 order by s.solved_at desc;
$$;

revoke execute on function public.record_puzzle_solve(text, int) from public, anon;
revoke execute on function public.puzzle_progress(uuid[]) from public, anon;
revoke execute on function public.my_puzzle_solves() from public, anon;
grant execute on function public.record_puzzle_solve(text, int) to authenticated;
grant execute on function public.puzzle_progress(uuid[]) to authenticated;
grant execute on function public.my_puzzle_solves() to authenticated;
