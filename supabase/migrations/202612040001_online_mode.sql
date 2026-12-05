-- Durak Online: a separate "online" rating for ranked games played on Durak Online.
-- Own file because a new enum value cannot be used in the same transaction that adds it;
-- 202612040002 uses it.
alter type public.durak_mode add value if not exists 'online';
