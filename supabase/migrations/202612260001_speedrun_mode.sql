-- Durak Online: a separate "speedrun" rating for ranked speedrun rooms (a clock for every move).
-- Own file because a new enum value cannot be used in the same transaction that adds it;
-- 202612260002 uses it.
alter type public.durak_mode add value if not exists 'speedrun';
