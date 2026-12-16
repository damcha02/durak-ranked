-- Durak Online puzzles: at most 5 new puzzles a day. The daily puzzle does not count.
-- "A day" is the last 24 hours, the same in every time zone: a puzzle you solved comes back as a
-- free place 24 hours later (Durak Online shows when). Durak Online locks its training once the
-- 5 are used; this keeps it so. Replaces the limit of 60 a day of 202612100001_puzzle_xp.sql.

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
 elsif not exists (select 1 from public.puzzle_solves s where s.user_id = uid and s.puzzle_id = p_puzzle)
   and (select count(*) from public.puzzle_solves s
        where s.user_id = uid and s.puzzle_id not like 'daily-%' and s.solved_at > now() - interval '24 hours') >= 5 then
  raise exception 'You solved 5 puzzles today. Come back tomorrow!';
 end if;
 insert into public.puzzle_solves(user_id, puzzle_id, xp)
 values (uid, p_puzzle, least(greatest(coalesce(p_xp, 0), 0), 80))
 on conflict do nothing;
 return (select coalesce(sum(s.xp), 0)::int from public.puzzle_solves s where s.user_id = uid);
end $$;

revoke execute on function public.record_puzzle_solve(text, int) from public, anon;
grant execute on function public.record_puzzle_solve(text, int) to authenticated;
