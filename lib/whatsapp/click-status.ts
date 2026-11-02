/** Batched, server-only click summaries for staff conversation views. */
import "server-only";
import { getAdminSupabase } from "@/lib/admin/data";

export type MessageClickStatus = {
  status:
    | "not_tracked"
    | "no_click_recorded"
    | "click_recorded"
    | "unavailable";
  firstClickedAt: string | null;
};

/** Query by message UUIDs, never once per bubble or by destination URL. */
export async function loadClickStatuses(
  messages: readonly {
    id: string;
    direction: string;
    channel: string | null;
  }[],
): Promise<Record<string, MessageClickStatus>> {
  const ids = [
    ...new Set(
      messages
        .filter(
          (message) =>
            message.direction === "outbound" && message.channel === "whatsapp",
        )
        .map((message) => message.id),
    ),
  ];
  const statuses: Record<string, MessageClickStatus> = Object.fromEntries(
    ids.map((id) => [id, { status: "not_tracked", firstClickedAt: null }]),
  );
  for (let offset = 0; offset < ids.length; offset += 200) {
    const batch = ids.slice(offset, offset + 200);
    const { data, error } = await getAdminSupabase()
      .from("whatsapp_tracked_links")
      .select("message_id, first_clicked_at")
      .in("message_id", batch);
    if (error) {
      // A query fault is not evidence that a customer never clicked.
      for (const id of batch)
        statuses[id] = { status: "unavailable", firstClickedAt: null };
      continue;
    }
    for (const row of data ?? []) {
      const id = row.message_id as string;
      const first = row.first_clicked_at as string | null;
      const current = statuses[id];
      if (!current) continue;
      if (
        first &&
        (!current.firstClickedAt || first < current.firstClickedAt)
      ) {
        statuses[id] = { status: "click_recorded", firstClickedAt: first };
      } else if (current.status === "not_tracked") {
        statuses[id] = { status: "no_click_recorded", firstClickedAt: null };
      }
    }
  }
  return statuses;
}
