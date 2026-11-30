-- A friend's most recent games, for their statistics in the player sheet: the same rows as
-- public.my_game_history (newest first), for another player, readable only by yourself or an
-- accepted friend. Read-only.
create or replace function public.friend_game_history(p_user uuid, p_limit int default 4)
returns table(game_id uuid, round_id uuid, mode public.durak_mode, slot int, games_in_round int,
 state public.game_state, played_at timestamptz, finalized_at timestamptz, player_count int,
 loser_ids uuid[], loser_names text[], delta numeric, rating_before numeric, rating_after numeric)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid:=private.current_user_id();
begin
 if p_user is null or (p_user<>uid and not private.are_friends(uid,p_user)) then
  raise exception 'You can only see the game history of your friends';
 end if;
 return query
 select x.id, r.id, t.mode, x.slot,
  (select count(*)::int from public.round_games y where y.round_id=r.id),
  x.state, r.started_at, x.finalized_at,
  (select count(*)::int from public.round_players rp where rp.round_id=r.id),
  x.loser_ids,
  array(select p.username from unnest(x.loser_ids) with ordinality as u(id,o) join public.profiles p on p.id=u.id order by u.o),
  h.delta, h.rating_before, h.rating_after
 from private.player_history(p_user) h
 join public.round_games x on x.id=h.game_id
 join public.rounds r on r.id=x.round_id
 join public.tables t on t.id=r.table_id
 order by r.started_at desc, r.id desc, x.slot desc
 limit least(greatest(coalesce(p_limit,4),1),20);
end $$;

revoke execute on function public.friend_game_history(uuid,int) from public,anon;
grant execute on function public.friend_game_history(uuid,int) to authenticated;
