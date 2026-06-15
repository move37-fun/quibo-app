-- RPC for delete-account Edge Function: list all Storage object keys owned by a user.
-- Callable with service role; used before auth.admin.deleteUser() to clear Storage ownership.

CREATE OR REPLACE FUNCTION public.get_storage_object_keys_by_owner(owner_uuid uuid)
RETURNS TABLE(bucket_id text, name text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = storage, public
AS $$
  SELECT o.bucket_id, o.name
  FROM storage.objects o
  WHERE o.owner = owner_uuid;
$$;

COMMENT ON FUNCTION public.get_storage_object_keys_by_owner(uuid) IS
  'Returns (bucket_id, name) for all Storage objects owned by the given user. Used by delete-account Edge Function to clear Storage before deleteUser().';
