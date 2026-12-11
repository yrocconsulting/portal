import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { mailConfig, sendMail } from "@/lib/email/graph";
import { siteUrl } from "@/lib/email/process";
import { createClient } from "@/lib/supabase/server";

/**
 * Emails the team about tickets: assigned to you, and client replies on your tickets. Staff only, never
 * clients, sent from the no-reply mailbox. The queue (public.notifications) is filled by database
 * triggers; this sends it. Each person chooses which kinds they get (staff.notify_*).
 */

export const NOTIFICATION_KINDS = [
  ["assigned", "A ticket is assigned to me", "notify_assigned"],
  ["client_reply", "A client replies on a ticket assigned to me", "notify_client_reply"],
  ["new_review", "A client I manage or lead gets a new Google review", "notify_new_review"],
  ["review_response", "A client I manage or lead responds in the review portal", "notify_review_response"],
] as const;

type Row = {
  id: number;
  staff_id: string;
  ticket_id: string | null;
  kind: "assigned" | "client_reply" | "new_review" | "review_response";
  actor_id: string | null;
  comment_id: string | null;
  review_name: string | null;
  review_item_id: string | null;
  created_at: string;
};
type Person = { id: string; email: string; full_name: string | null; active: boolean; notify_assigned: boolean; notify_client_reply: boolean; notify_new_review: boolean; notify_review_response: boolean };
type ReviewItem = { id: string; title: string; status: string; client_id: string; client: { name: string } | null; last: { author_name: string | null; decision: string | null; body: string | null } | null };
const DECISION: Record<string, string> = { approved: "Approved", needs_review: "Needs review" };
type Review = { name: string; reviewer: string | null; rating: number | null; comment: string | null; client: string; clientId: string | null; maps: string | null };
const stars = (n: number | null) => (n ? `${"★".repeat(n)}${"☆".repeat(5 - n)} (${n} star${n === 1 ? "" : "s"})` : "No rating");
type Ticket = { id: string; number: number; title: string; priority: string; due_date: string | null; description: string | null; assignee_id: string | null; client: { name: string } | null };

const name = (p: { full_name: string | null; email: string } | undefined) => p?.full_name?.trim() || p?.email || "Someone";
const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}...` : t;
};
const day = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null);

export async function sendPendingNotifications(db: SupabaseClient): Promise<{ sent: number; configured: boolean; errors: string[] }> {
  const cfg = mailConfig();
  if (!cfg) return { sent: 0, configured: false, errors: [] };
  const errors: string[] = [];

  // Old items (mail was off, or a send failed long ago) are dropped rather than sent late.
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  await db.from("notifications").update({ sent_at: new Date().toISOString(), error: "expired" }).is("sent_at", null).lt("created_at", cutoff);

  const { data: pending } = await db.from("notifications").select("id").is("sent_at", null).order("created_at").limit(200);
  if (!pending?.length) return { sent: 0, configured: true, errors };
  // Claim them first so two runs at once never send the same email twice.
  const { data: claimed } = await db
    .from("notifications")
    .update({ sent_at: new Date().toISOString() })
    .in("id", pending.map((p) => p.id))
    .is("sent_at", null)
    .select("id, staff_id, ticket_id, kind, actor_id, comment_id, review_name, review_item_id, created_at");
  const rows = (claimed ?? []) as Row[];
  if (!rows.length) return { sent: 0, configured: true, errors };

  const ids = <T,>(xs: (T | null)[]) => [...new Set(xs.filter((x): x is T => !!x))];
  const reviewNames = ids(rows.map((r) => r.review_name));
  const itemIds = ids(rows.map((r) => r.review_item_id));
  const [{ data: staff }, { data: tickets }, { data: comments }, { data: reviewRows }, { data: itemRows }, { data: itemComments }] = await Promise.all([
    db.from("staff").select("id, email, full_name, active, notify_assigned, notify_client_reply, notify_new_review, notify_review_response"),
    db.from("tickets").select("id, number, title, priority, due_date, description, assignee_id, client:clients(name)").in("id", ids(rows.map((r) => r.ticket_id))),
    ids(rows.map((r) => r.comment_id)).length
      ? db.from("ticket_comments").select("id, body, author_name").in("id", ids(rows.map((r) => r.comment_id)))
      : Promise.resolve({ data: [] as { id: string; body: string; author_name: string | null }[] }),
    reviewNames.length
      ? db.from("gbp_reviews").select("name, reviewer, rating, comment, loc:gbp_locations(title, maps_uri, client:clients(id, name))").in("name", reviewNames)
      : Promise.resolve({ data: [] as unknown[] }),
    itemIds.length ? db.from("review_items").select("id, title, status, client_id, client:clients(name)").in("id", itemIds) : Promise.resolve({ data: [] as unknown[] }),
    itemIds.length
      ? db.from("review_comments").select("item_id, author_name, decision, body, created_at").in("item_id", itemIds).eq("author_kind", "client").order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as unknown[] }),
  ]);
  const items = new Map<string, ReviewItem>(
    ((itemRows ?? []) as unknown as Omit<ReviewItem, "last">[]).map((it) => [
      it.id,
      { ...it, last: ((itemComments ?? []) as { item_id: string; author_name: string | null; decision: string | null; body: string | null }[]).find((c) => c.item_id === it.id) ?? null },
    ]),
  );
  const revs = new Map<string, Review>(
    ((reviewRows ?? []) as { name: string; reviewer: string | null; rating: number | null; comment: string | null; loc: { title: string; maps_uri: string | null; client: { id: string; name: string } | null } | null }[]).map((x) => [
      x.name,
      { name: x.name, reviewer: x.reviewer, rating: x.rating, comment: x.comment, client: x.loc?.client?.name ?? x.loc?.title ?? "a client", clientId: x.loc?.client?.id ?? null, maps: x.loc?.maps_uri ?? null },
    ]),
  );
  const people = new Map(((staff ?? []) as Person[]).map((p) => [p.id, p]));
  const tix = new Map(((tickets ?? []) as unknown as Ticket[]).map((t) => [t.id, t]));
  const notes = new Map((comments ?? []).map((c) => [c.id, c]));
  const base = siteUrl();

  const byPerson = new Map<string, Row[]>();
  for (const r of rows) byPerson.set(r.staff_id, [...(byPerson.get(r.staff_id) ?? []), r]);

  let sent = 0;
  for (const [staffId, list] of byPerson) {
    const p = people.get(staffId);
    // Only active staff, and only the kinds they want.
    const wants = (r: Row) =>
      r.kind === "assigned" ? p?.notify_assigned : r.kind === "client_reply" ? p?.notify_client_reply : r.kind === "review_response" ? p?.notify_review_response : p?.notify_new_review;
    const exists = (r: Row) =>
      r.kind === "new_review" ? !!r.review_name && revs.has(r.review_name) : r.kind === "review_response" ? !!r.review_item_id && items.has(r.review_item_id) : !!r.ticket_id && tix.has(r.ticket_id);
    const wanted = list.filter((r) => p?.active && p.email && wants(r) && exists(r));
    if (!p || !wanted.length) continue;

    const line = (r: Row) => {
      const t = tix.get(r.ticket_id!)!;
      return `#${t.number} ${t.title}${t.client ? ` (${t.client.name})` : ""}`;
    };
    let subject: string;
    let body: string;
    if (wanted.length === 1 && wanted[0].kind === "review_response") {
      const it = items.get(wanted[0].review_item_id!)!;
      const l = it.last;
      const what = l?.decision ? DECISION[l.decision] : "left a note";
      subject = `${it.client?.name ?? "A client"}: ${l?.decision ? `${DECISION[l.decision]}, ` : "note on "}${it.title}`;
      body = [
        `${l?.author_name || "The client"} ${l?.decision ? `marked "${it.title}" as ${what}` : `left a note on "${it.title}"`} in the review portal.`,
        "",
        l?.body ? `"${clip(l.body, 800)}"` : "",
        "",
        `Open it in the portal: ${base}/clients/${it.client_id}/reviews#item-${it.id}`,
      ].join("\n");
    } else if (wanted.length === 1 && wanted[0].kind === "new_review") {
      const v = revs.get(wanted[0].review_name!)!;
      subject = v.rating ? `New ${v.rating}-star Google review for ${v.client}` : `New Google review for ${v.client}`;
      body = [
        `${v.reviewer || "Someone"} left a new Google review for ${v.client}.`,
        "",
        stars(v.rating),
        v.comment ? `"${clip(v.comment, 800)}"` : "(No written review.)",
        "",
        v.clientId ? `Client page: ${base}/clients/${v.clientId}` : "",
        v.maps ? `Reply on Google: ${v.maps}` : "",
      ].join("\n");
    } else if (wanted.length === 1) {
      const r = wanted[0];
      const t = tix.get(r.ticket_id!)!;
      const url = `${base}/tickets/${t.number}`;
      if (r.kind === "assigned") {
        const meta = [`Priority: ${t.priority[0].toUpperCase()}${t.priority.slice(1)}`, t.due_date ? `Due: ${day(t.due_date)}` : null].filter(Boolean).join(" · ");
        subject = `New ticket for you: #${t.number} ${t.title}`;
        body = [
          `${r.actor_id ? name(people.get(r.actor_id)) : "The portal"} ${t.assignee_id && t.assignee_id !== r.staff_id ? "added you to" : "assigned you"} a ticket${t.client ? ` for ${t.client.name}` : ""}.`,
          "",
          `#${t.number} ${t.title}`,
          meta,
          t.description ? `\n${clip(t.description, 400)}` : "",
          "",
          `Open the ticket: ${url}`,
        ].join("\n");
      } else {
        const c = r.comment_id ? notes.get(r.comment_id) : null;
        subject = `Client reply on #${t.number}: ${t.title}`;
        body = [
          `${c?.author_name?.trim() || "The client"} replied on a ticket you're on${t.client ? ` for ${t.client.name}` : ""}.`,
          "",
          c ? `"${clip(c.body, 600)}"` : "",
          "",
          `Open the ticket: ${url}`,
        ].join("\n");
      }
    } else {
      const fresh = wanted.filter((r) => r.kind === "assigned");
      const replies = wanted.filter((r) => r.kind === "client_reply");
      const newRevs = wanted.filter((r) => r.kind === "new_review");
      const responses = wanted.filter((r) => r.kind === "review_response");
      subject = [
        fresh.length ? `${fresh.length} new ticket${fresh.length === 1 ? "" : "s"}` : "",
        replies.length ? `${replies.length} client repl${replies.length === 1 ? "y" : "ies"}` : "",
        newRevs.length ? `${newRevs.length} new Google review${newRevs.length === 1 ? "" : "s"}` : "",
        responses.length ? `${responses.length} client review response${responses.length === 1 ? "" : "s"}` : "",
      ]
        .filter(Boolean)
        .join(", ")
        .replace(/, ([^,]*)$/, " and $1");
      subject = `${subject[0].toUpperCase()}${subject.slice(1)} for you`;
      body = [
        fresh.length ? `New tickets assigned to you:\n${fresh.map((r) => `- ${line(r)}: ${base}/tickets/${tix.get(r.ticket_id!)!.number}`).join("\n")}` : "",
        replies.length ? `Client replies on your tickets:\n${replies.map((r) => `- ${line(r)}: ${base}/tickets/${tix.get(r.ticket_id!)!.number}`).join("\n")}` : "",
        newRevs.length
          ? `New Google reviews:\n${newRevs
              .map((r) => {
                const v = revs.get(r.review_name!)!;
                return `- ${v.rating ?? "?"} stars for ${v.client}${v.reviewer ? ` from ${v.reviewer}` : ""}${v.comment ? `: "${clip(v.comment, 160)}"` : ""}`;
              })
              .join("\n")}`
          : "",
        responses.length
          ? `Client responses in the review portal:\n${responses
              .map((r) => {
                const it = items.get(r.review_item_id!)!;
                const l = it.last;
                return `- ${it.client?.name ?? "Client"}: ${it.title} (${l?.decision ? DECISION[l.decision] : "note"})${l?.body ? `: "${clip(l.body, 160)}"` : ""} ${base}/clients/${it.client_id}/reviews`;
              })
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");
    }
    body += `\n\nChoose which emails you get: ${base}/profile`;

    try {
      await sendMail(cfg, p.email, subject, body.replace(/\n{3,}/g, "\n\n"));
      sent++;
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      errors.push(msg);
      await db.from("notifications").update({ error: msg }).in("id", wanted.map((r) => r.id));
    }
  }
  return { sent, configured: true, errors };
}

/** Sends the queue right after the response, as the signed-in person. */
export function notifySoon() {
  after(async () => {
    try {
      await sendPendingNotifications(await createClient());
    } catch (e) {
      console.error("notifications", (e as Error).message);
    }
  });
}
