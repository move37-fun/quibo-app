-- user-avatars bucket for profile pictures. Public read for stable URLs; writes scoped per user folder.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'user-avatars',
  'user-avatars',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY user_avatars_select_own
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'user-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

COMMENT ON POLICY user_avatars_select_own ON storage.objects IS
  'Authenticated users can read avatar objects in their own user-avatars folder.';

CREATE POLICY user_avatars_insert_own
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'user-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

COMMENT ON POLICY user_avatars_insert_own ON storage.objects IS
  'Authenticated users can upload avatars only under their own user id prefix.';

CREATE POLICY user_avatars_update_own
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'user-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
  bucket_id = 'user-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

COMMENT ON POLICY user_avatars_update_own ON storage.objects IS
  'Authenticated users can update avatar objects in their own folder.';

CREATE POLICY user_avatars_delete_own
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'user-avatars'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

COMMENT ON POLICY user_avatars_delete_own ON storage.objects IS
  'Authenticated users can delete avatar objects in their own folder.';
