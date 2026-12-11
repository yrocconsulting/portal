import type { createClient } from "@/lib/supabase/server";
import "server-only";

/** Ticket columns plus client and assignee names. Two foreign keys point at staff, so name the one we mean. */
export const TICKET_ROW = "*, client:clients(id, name), assignee:staff!tickets_assignee_id_fkey(id, full_name, email), helpers:ticket_helpers(staff:staff!ticket_helpers_staff_id_fkey(id, full_name, email))";

/** Ticket ids where this person is a helper ("also working on it"), for "my tickets" filters. */
export async function helperTicketIds(supabase: Awaited<ReturnType<typeof createClient>>, staffId: string): Promise<string[]> {
  const { data } = await supabase.from("ticket_helpers").select("ticket_id").eq("staff_id", staffId);
  return (data ?? []).map((r) => r.ticket_id as string);
}

/** PostgREST filter: assigned to this person, or a helper on it. */
export const mineFilter = (staffId: string, helperIds: string[]) => (helperIds.length ? `assignee_id.eq.${staffId},id.in.(${helperIds.join(",")})` : `assignee_id.eq.${staffId}`);
