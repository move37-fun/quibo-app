-- Re-assert the declared intent of 20260630130000_create_cis_documents.sql: the CIS PII
-- functions are SERVER-ROLE ONLY. On both projects the live EXECUTE grants had drifted to
-- also include the `anon` and `authenticated` roles, which the Supabase security advisor
-- flags (0028 anon / 0029 authenticated can execute a SECURITY DEFINER function).
--
-- The app never calls these as anon: the tokenised upload page (app/upload/[token]) POSTs to
-- app/api/cis-documents/submit, which uses the service-role client (lib/supabase/server.ts) —
-- see lib/cis-documents/store.ts. read_cis_documents_pii has no app call site at all (ops-only).
-- There is no anon/publishable Supabase client anywhere in the codebase. So the anon/
-- authenticated grants are pure surplus attack surface. Revoke them; keep service_role.
--
-- Idempotent: revoking an absent grant is a no-op, and re-granting to service_role is safe.
revoke all on function public.read_cis_documents_pii(text, text)             from public, anon, authenticated;
revoke all on function public.save_cis_documents_pii(text, text, text, text) from public, anon, authenticated;
grant execute on function public.read_cis_documents_pii(text, text)             to service_role;
grant execute on function public.save_cis_documents_pii(text, text, text, text) to service_role;
