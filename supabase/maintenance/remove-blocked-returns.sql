-- Run only after the matching app deployment has stopped recording TR2 refusals.
-- Kept outside automatic migrations because migrations precede the Worker deploy.
DO $$
BEGIN
  DROP TABLE IF EXISTS public.tr2_refusals;
  DROP FUNCTION IF EXISTS public.tg_tr2_refusals_append_only();
END;
$$;
