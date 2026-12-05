-- Total: one rating over Physical and Online games together (202612050003 uses it).
-- Own file because a new enum value cannot be used in the same transaction that adds it.
alter type public.durak_mode add value if not exists 'total';
