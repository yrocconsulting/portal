import "server-only";
import { siteUrl } from "@/lib/email/process";
import { sendPendingNotifications } from "@/lib/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ClientSession } from "./auth";

/**
 * Everything the client review portal reads or writes. Uses the secret key, so EVERY query here is scoped
 * to the signed-in client's id. Never pass a client id that didn't come from getClientSession().
 */

export type ClientItem = {
  id: string;
  title: string;
  kind: string;
  url: string | null;
  file_path: string | null;
  file_name: string | null;
  file_type: string | null;
  note: string | null;
  status: "pending" | "needs_review" | "approved";
  decided_at: string | null;
  decided_by: string | null;
  created_at: string;
};
export type ClientComment = { id: string; author_kind: "client" | "staff"; author_name: string | null; decision: string | null; body: string | null; created_at: string };

const COLS = "id, title, kind, url, file_path, file_name, file_type, note, status, decided_at, decided_by, created_at";

export async function listItems(s: ClientSession): Promise<ClientItem[]> {
  const { data } = await createAdminClient().from("review_items").select(COLS).eq("client_id", s.clientId).eq("archived", false).order("created_at", { ascending: false }).limit(300);
  return (data ?? []) as ClientItem[];
}

export async function getItem(s: ClientSession, id: string): Promise<{ item: ClientItem; comments: ClientComment[]; fileUrl: string | null } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = createAdminClient();
  const { data: item } = await db.from("review_items").select(COLS).eq("id", id).eq("client_id", s.clientId).eq("archived", false).maybeSingle();
  if (!item) return null;
  const [{ data: comments }, signed] = await Promise.all([
    db.from("review_comments").select("id, author_kind, author_name, decision, body, created_at").eq("item_id", id).order("created_at"),
    item.file_path ? db.storage.from("review-files").createSignedUrl(item.file_path, 600, { download: item.file_name ?? true }) : Promise.resolve({ data: null }),
  ]);
  return { item: item as ClientItem, comments: (comments ?? []) as ClientComment[], fileUrl: signed.data?.signedUrl ?? null };
}

/** A preview link (inline, not a download) for images and PDFs. */
export async function previewUrl(s: ClientSession, item: ClientItem): Promise<string | null> {
  if (!item.file_path || !/^(image\/|application\/pdf)/.test(item.file_type ?? "")) return null;
  const { data } = await createAdminClient().storage.from("review-files").createSignedUrl(item.file_path, 600);
  return data?.signedUrl ?? null;
}

/**
 * The client's response: a note, a decision ("Needs review" / "Approved"), or both. A decision opens a ticket
 * for the lead (see ticketFor); the account manager gets the review email (their notify_review_response switch).
 */
export async function respond(s: ClientSession, id: string, decision: "needs_review" | "approved" | null, body: string): Promise<{ error?: string }> {
  const text = body.trim().slice(0, 5000);
  if (!decision && !text) return { error: "Write a note or choose Needs review or Approved." };
  const db = createAdminClient();
  const { data: item } = await db.from("review_items").select("id, client_id, title, kind, ticket_id").eq("id", id).eq("client_id", s.clientId).eq("archived", false).maybeSingle();
  if (!item) return { error: "That item isn't available any more." };
  const who = s.name || s.email;
  const { error } = await db.from("review_comments").insert({ item_id: id, author_kind: "client", author_name: who, decision, body: text || null });
  if (error) return { error: "Couldn't save that. Please try again." };
  await db
    .from("review_items")
    .update(decision ? { status: decision, decided_at: new Date().toISOString(), decided_by: who, updated_at: new Date().toISOString() } : { updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("client_id", s.clientId);

  // A decision opens a ticket for the lead (or the account manager); later notes and decisions on the same item
  // go on that ticket while it's open. The ticket's own "new ticket" / "client reply" emails tell the assignee.
  const { data: c } = await db.from("clients").select("account_manager_id, lead_id").eq("id", s.clientId).single();
  const assignee = c?.lead_id ?? c?.account_manager_id ?? null;
  let notified: string | null = null;
  try {
    notified = await ticketFor(db, s, item, decision, text, who, assignee);
  } catch {
    /* the review itself is saved; the team still gets the review email below */
  }

  // Everyone else (usually the account manager) gets the review email.
  const people = [...new Set([c?.account_manager_id, c?.lead_id].filter((x): x is string => !!x && x !== notified))];
  if (people.length) await db.from("notifications").insert(people.map((staff_id) => ({ staff_id, kind: "review_response", review_item_id: id, comment_id: null })));
  try {
    await sendPendingNotifications(db);
  } catch {
    /* the daily cron catches up */
  }
  return {};
}

const DECIDED = { needs_review: "Changes requested", approved: "Approved" } as const;

/**
 * Opens (or adds to) the item's ticket. Returns the staff id the ticket notifies, or null when nothing was
 * posted to a ticket (a note with no open ticket, or no lead or account manager on the client).
 */
async function ticketFor(
  db: ReturnType<typeof createAdminClient>,
  s: ClientSession,
  item: { id: string; title: string; kind: string; ticket_id: string | null },
  decision: "needs_review" | "approved" | null,
  text: string,
  who: string,
  assignee: string | null,
): Promise<string | null> {
  const line = decision ? `${who} marked this ${DECIDED[decision]}.` : `${who} added a note.`;
  if (item.ticket_id) {
    const { data: t } = await db.from("tickets").select("id, status, assignee_id").eq("id", item.ticket_id).maybeSingle();
    if (t && !["done", "closed"].includes(t.status)) {
      await db.from("ticket_comments").insert({ ticket_id: t.id, author_kind: "email", author_name: who, body: text ? `${line}\n\n${text}` : line, internal: true });
      if (decision === "needs_review" && ["review", "waiting"].includes(t.status)) await db.from("tickets").update({ status: "in_progress" }).eq("id", t.id);
      return t.assignee_id;
    }
  }
  if (!decision || !assignee) return null;
  const { data: contact } = await db.from("contacts").select("id").eq("client_id", s.clientId).ilike("email", s.email).limit(1).maybeSingle();
  const base = siteUrl();
  const description = [
    line,
    text ? `\nTheir notes:\n${text}` : "\nNo notes.",
    `\n${decision === "approved" ? "Next step: deliver or publish it." : "Next step: make the changes, then click Ready for review again so they can look again."}`,
    `\nReview page: ${base}/clients/${s.clientId}/reviews#item-${item.id}`,
  ].join("\n");
  const { data: t, error } = await db
    .from("tickets")
    .insert({
      title: `${DECIDED[decision]}: ${item.title}`.slice(0, 200),
      description,
      client_id: s.clientId,
      contact_id: contact?.id ?? null,
      type: "request",
      source: "client_review",
      priority: "normal",
      assignee_id: assignee,
    })
    .select("id")
    .single();
  if (error || !t) return null;
  await db.from("review_items").update({ ticket_id: t.id }).eq("id", item.id).eq("client_id", s.clientId);
  return assignee;
}
