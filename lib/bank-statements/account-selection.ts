/** Account addressing shared by token and verified-account upload doors. */
export interface UploadAccountSelection {
  accountId?: string;
  newAccountId?: string;
}

/** A batch names either an existing account or a retry-stable new UUID. */
export function parseUploadAccountSelection(
  form: FormData,
): UploadAccountSelection | null {
  const text = (key: string) =>
    typeof form.get(key) === "string" ? String(form.get(key)).trim() : "";
  const accountId = text("accountId");
  const newAccountId = text("newAccountId");
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    (accountId && newAccountId) ||
    (accountId && !uuid.test(accountId)) ||
    (newAccountId && !uuid.test(newAccountId))
  )
    return null;
  return {
    ...(accountId ? { accountId } : {}),
    ...(newAccountId ? { newAccountId } : {}),
  };
}
