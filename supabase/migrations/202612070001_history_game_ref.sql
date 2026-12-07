-- Durak Online: the game history names the Durak Online game (game_ref, see 202612050001_online_results),
-- so Durak Online can open the replay of a ranked game from its History tab. The game server saves the
-- recording of a ranked game under its game_ref. null for every other game.
-- Same as public.my_game_history of 202610290001_loss_streak_penalty, with game_ref as the last column.

drop function public.my_game_history(uuid,int);
create function public.my_game_history(p_before uuid default null, p_limit int default 20)
returns table(game_id uuid, round_id uuid, mode public.durak_mode, slot int, games_in_round int,
 state public.game_state, played_at timestamptz, finalized_at timestamptz, player_count int,
 loser_ids uuid[], loser_names text[], delta numeric, rating_before numeric, rating_after numeric,
 correction text, loss_streak int, streak_extra numeric, streak_penalty boolean, game_ref text)
language sql stable security definer set search_path = '' as $$
 with cursor_game as (
  select r.started_at, r.id as round_id, x.slot from public.round_games x join public.rounds r on r.id=x.round_id
  where x.id=p_before
 )
 select x.id, r.id, t.mode, x.slot,
  (select count(*)::int from public.round_games y where y.round_id=r.id),
  x.state, r.started_at, x.finalized_at,
  (select count(*)::int from public.round_players rp where rp.round_id=r.id),
  x.loser_ids,
  array(select p.username from unnest(x.loser_ids) with ordinality as u(id,o) join public.profiles p on p.id=u.id order by u.o),
  h.delta, h.rating_before, h.rating_after,
  (select c.state from public.reversal_cases c where c.game_id=x.id order by c.created_at desc limit 1),
  own.loss_streak, round(coalesce(own.streak_extra,0)::numeric,2),
  exists(select 1 from public.rating_ledger l where l.game_id=x.id and l.streak_extra<0),
  og.game_ref
 from private.player_history(private.current_user_id()) h
 join public.round_games x on x.id=h.game_id
 join public.rounds r on r.id=x.round_id
 join public.tables t on t.id=r.table_id
 left join public.rating_ledger own on own.game_id=x.id and own.user_id=private.current_user_id()
 left join private.online_games og on og.game_id=x.id
 where p_before is null
  or (r.started_at,r.id,x.slot) < (select c.started_at,c.round_id,c.slot from cursor_game c)
 order by r.started_at desc, r.id desc, x.slot desc
 limit least(greatest(coalesce(p_limit,20),1),100)
$$;

revoke execute on function public.my_game_history(uuid,int) from public,anon;
grant execute on function public.my_game_history(uuid,int) to authenticated;
