-- The trade hero photo was dropped from the pSEO pages (placeholders only, no
-- real value), so remove the now-unused column. It was `not null` with no
-- default, which would otherwise force every future trade insert to supply a
-- meaningless value.
--
-- Forward-only and safe to replay: the earlier seed migrations insert
-- hero_photo_url and run BEFORE this drop, so a fresh replay does insert-then-drop.
alter table public.trades drop column if exists hero_photo_url;
