/**
 * Delete Account Edge Function
 *
 * Verifies the request JWT, then:
 * 1. Deletes all Storage objects owned by the user (via get_storage_object_keys_by_owner RPC)
 *    so Auth allows deleteUser().
 * 2. Calls auth.admin.deleteUser(uid). Profile row is removed by ON DELETE CASCADE from auth.users.
 *
 * Important: We must not delete the profile before deleteUser(). If deleteUser() fails (e.g.
 * still owns storage, or not deployed to this project), the user would be left without a
 * profile. So we only clear storage and then call deleteUser(); CASCADE handles the rest.
 *
 * Requires migration 20260606102000_delete_account_storage_rpc.sql (RPC) on the same Supabase project.
 * Deploy to both test and live Supabase projects if you use two environments.
 * Caller must send: Authorization: Bearer <access_token>.
 */
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const STORAGE_BATCH_SIZE = 500;

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...headers },
  });
}

/** Delete objects from a bucket in batches. Returns first error message if any batch fails. */
async function deleteStorageObjects(
  supabaseAdmin: ReturnType<typeof createClient>,
  bucket: string,
  objectKeys: string[]
): Promise<string | null> {
  for (let i = 0; i < objectKeys.length; i += STORAGE_BATCH_SIZE) {
    const batch = objectKeys.slice(i, i + STORAGE_BATCH_SIZE);
    const { error } = await supabaseAdmin.storage.from(bucket).remove(batch);
    if (error) {
      console.error(`delete-account: storage remove ${bucket} batch error`, error.message);
      return error.message;
    }
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse(
      { success: false, error: "Method not allowed" },
      405
    );
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse(
      { success: false, error: "Missing or invalid Authorization header" },
      401
    );
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error(
      "delete-account: missing SUPABASE_URL, SUPABASE_ANON_KEY, or SUPABASE_SERVICE_ROLE_KEY"
    );
    return jsonResponse(
      { success: false, error: "Server configuration error" },
      500
    );
  }

  const token = authHeader.replace("Bearer ", "");

  try {
    const supabaseAnon = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const {
      data: { user },
      error: getUserError,
    } = await supabaseAnon.auth.getUser(token);

    if (getUserError) {
      console.error("delete-account: getuser error", getUserError.message);
      return jsonResponse(
        { success: false, error: "Invalid or expired token" },
        401
      );
    }

    if (!user?.id) {
      return jsonResponse(
        { success: false, error: "User not found" },
        404
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const uid = user.id;

    // 1. Delete all Storage objects owned by this user (via DB function so we don't miss any).
    const { data: storageRows, error: rpcError } = await supabaseAdmin.rpc(
      "get_storage_object_keys_by_owner",
      { owner_uuid: uid }
    );

    if (rpcError) {
      console.error("delete-account: get_storage_object_keys_by_owner error", rpcError.message);
      return jsonResponse(
        { success: false, error: rpcError.message, step: "storage_list" },
        500
      );
    }

    const rows = (storageRows ?? []) as { bucket_id: string; name: string }[];
    if (rows.length > 0) {
      const byBucket = new Map<string, string[]>();
      for (const row of rows) {
        const b = row.bucket_id;
        if (!b) continue;
        if (!byBucket.has(b)) byBucket.set(b, []);
        byBucket.get(b)!.push(row.name);
      }
      for (const [bucket, keys] of byBucket) {
        const err = await deleteStorageObjects(supabaseAdmin, bucket, keys);
        if (err) {
          return jsonResponse(
            { success: false, error: err, step: "storage" },
            500
          );
        }
      }
    }

    // 2. Delete auth user. Profile is removed by ON DELETE CASCADE from auth.users. We do not delete the profile first, so if
    //    deleteUser() fails the user is not left in a broken state (profile gone, user still there).
    //    Supabase blocks deleteUser() if the user owns any Storage object; we cleared them above.
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(uid);

    if (deleteError) {
      console.error("delete-account: deleteUser error", deleteError.message);
      // Return the exact Auth error so the app can show it (e.g. "user owns storage objects"
      // if the RPC/migration is missing on this project, or another blocker).
      return jsonResponse(
        { success: false, error: deleteError.message, step: "auth" },
        500
      );
    }

    return jsonResponse({ success: true }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("delete-account: unexpected error", err);
    return jsonResponse(
      { success: false, error: message, step: "unexpected" },
      500
    );
  }
});
