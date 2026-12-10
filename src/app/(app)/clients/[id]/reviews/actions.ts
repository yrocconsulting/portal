"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { hashPassword } from "@/lib/client-portal/auth";
import { clientPortalUrl } from "@/lib/client-portal/base";
import { KIND_LABEL } from "@/lib/client-portal/links";
import { credentialsReady } from "@/lib/crypto";
import { mailConfig, sendClientMail } from "@/lib/email/graph";
import { createClient } from "@/lib/supabase/server";

type Res = { error?: string; ok?: number };
const KINDS = Object.keys(KIND_LABEL);
const done = (clientId: string): Res => {
  revalidatePath(`/clients/${clientId}/reviews`);
  revalidatePath(`/clients/${clientId}`);
  return { ok: Date.now() };
};

/** A readable random password: 4 groups of 4 letters/digits without look-alikes. */
function generate() {
  const alphabet = "abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = randomBytes(16);
  return Array.from(b, (x) => alphabet[x % alphabet.length])
    .join("")
    .replace(/(.{4})(?=.)/g, "$1-");
}

/** Set (or reset) the client's password. Returns it once so staff can share it; only a hash is stored. */
export async function setClientPassword(clientId: string, chosen: string): Promise<Res & { password?: string }> {
  const me = await requireStaff();
  if (!credentialsReady()) return { error: "CREDENTIALS_KEY isn't set, so passwords can't be stored safely." };
  const password = chosen.trim() || generate();
  if (password.length < 10) return { error: "Use at least 10 characters (or leave it empty to generate one)." };
  const db = await createClient();
  const { data: cur } = await db.from("client_portal_access").select("version").eq("client_id", clientId).maybeSingle();
  const { error } = await db.from("client_portal_access").upsert({
    client_id: clientId,
    password_hash: hashPassword(password),
    version: (cur?.version ?? 0) + 1,
    enabled: true,
    updated_at: new Date().toISOString(),
    updated_by: me.id,
  });
  if (error) return { error: error.message };
  return { ...done(clientId), password };
}

/** Turn access off (signs everyone out). Setting a new password turns it back on. */
export async function disableClientAccess(clientId: string): Promise<Res> {
  await requireStaff();
  const db = await createClient();
  const { data: cur } = await db.from("client_portal_access").select("version").eq("client_id", clientId).maybeSingle();
  if (!cur) return done(clientId);
  const { error } = await db.from("client_portal_access").update({ enabled: false, version: cur.version + 1, updated_at: new Date().toISOString() }).eq("client_id", clientId);
  return error ? { error: error.message } : done(clientId);
}

/** Add an item: a link (usually a Google Doc) and/or a file the browser already uploaded to review-files. */
export async function addReviewItem(clientId: string, input: { title: string; kind: string; url: string; note: string; file?: { path: string; name: string; type: string } | null }): Promise<Res> {
  const me = await requireStaff();
  const title = input.title.trim().slice(0, 200);
  let url = input.url.trim();
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (!title) return { error: "Give it a title." };
  if (!url && !input.file) return { error: "Add a link or upload a file." };
  if (input.file && !input.file.path.startsWith(`${clientId}/`)) return { error: "Upload failed. Try again." };
  const db = await createClient();
  const { error } = await db.from("review_items").insert({
    client_id: clientId,
    title,
    kind: KINDS.includes(input.kind) ? input.kind : "other",
    url: url || null,
    file_path: input.file?.path ?? null,
    file_name: input.file?.name?.slice(0, 200) ?? null,
    file_type: input.file?.type?.slice(0, 100) ?? null,
    note: input.note.trim().slice(0, 4000) || null,
    created_by: me.id,
  });
  return error ? { error: error.message } : done(clientId);
}

/** After changes: send it back to "Ready for review". Or archive it (hidden from the client). */
export async function updateReviewItem(clientId: string, itemId: string, patch: { status?: "pending"; archived?: boolean }): Promise<Res> {
  await requireStaff();
  const db = await createClient();
  const upd: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status === "pending") Object.assign(upd, { status: "pending", decided_at: null, decided_by: null });
  if (typeof patch.archived === "boolean") upd.archived = patch.archived;
  const { data: it, error } = await db.from("review_items").update(upd).eq("id", itemId).eq("client_id", clientId).select("ticket_id").maybeSingle();
  if (error) return { error: error.message };
  // Sent back to the client: its open ticket waits on them.
  if (patch.status === "pending" && it?.ticket_id) await db.from("tickets").update({ status: "waiting" }).eq("id", it.ticket_id).not("status", "in", "(done,closed)");
  return done(clientId);
}

/** A reply from our team, shown to the client on the item. */
export async function staffReviewComment(clientId: string, itemId: string, body: string): Promise<Res> {
  const me = await requireStaff();
  const text = body.trim().slice(0, 5000);
  if (!text) return { error: "Write a reply first." };
  const db = await createClient();
  const { data: it } = await db.from("review_items").select("id").eq("id", itemId).eq("client_id", clientId).maybeSingle();
  if (!it) return { error: "Item not found." };
  const first = (me.full_name ?? "").trim().split(" ")[0] || null;
  const { error } = await db.from("review_comments").insert({ item_id: itemId, author_kind: "staff", author_name: first, staff_id: me.id, body: text });
  return error ? { error: error.message } : done(clientId);
}

/**
 * The only email the portal sends to clients, and only when someone clicks Send: the chosen items and contacts.
 * From the no-reply mailbox; replies go to the account manager (or the lead).
 */
export async function emailClient(clientId: string, itemIds: string[], contactIds: string[], message: string): Promise<Res & { sentTo?: string[] }> {
  const me = await requireStaff();
  const cfg = mailConfig();
  if (!cfg) return { error: "Email isn't set up for the portal (Microsoft settings)." };
  if (!itemIds.length) return { error: "Choose at least one item." };
  if (!contactIds.length) return { error: "Choose at least one contact." };
  const db = await createClient();
  const [{ data: client }, { data: access }, { data: items }, { data: contacts }] = await Promise.all([
    db.from("clients").select("name, account_manager:staff!clients_account_manager_id_fkey(email, full_name), lead:staff!clients_lead_id_fkey(email, full_name)").eq("id", clientId).single(),
    db.from("client_portal_access").select("enabled").eq("client_id", clientId).maybeSingle(),
    db.from("review_items").select("id, title, kind").eq("client_id", clientId).eq("archived", false).in("id", itemIds),
    db.from("contacts").select("id, name, email").eq("client_id", clientId).in("id", contactIds),
  ]);
  if (!client) return { error: "Client not found." };
  if (!access?.enabled) return { error: "Set a review portal password for this client first, so they can sign in." };
  const to = [...new Set((contacts ?? []).map((c) => c.email).filter((e): e is string => !!e))];
  if (!to.length) return { error: "The chosen contacts have no email address." };
  if (!items?.length) return { error: "Those items aren't available." };
  type Person = { email: string; full_name: string | null } | null;
  const am = client.account_manager as unknown as Person;
  const lead = client.lead as unknown as Person;
  const replyTo = am?.email ?? lead?.email ?? null;
  const signer = (am?.full_name ?? lead?.full_name ?? "").trim();
  const firsts = [...new Set((contacts ?? []).map((c) => c.name.trim().split(" ")[0]).filter(Boolean))];
  const greet = firsts.length ? `Hi ${firsts.length > 2 ? "everyone" : firsts.join(" and ")},` : "Hi,";
  const n = items.length;
  const subject = `${client.name}: ${n === 1 ? `"${items[0].title}" is` : `${n} items are`} ready for your review`;
  const text = [
    greet,
    "",
    message.trim() || `We have ${n === 1 ? "something" : `${n} things`} ready for you to review:`,
    "",
    ...items.map((i) => `- ${i.title} (${KIND_LABEL[i.kind] ?? "Document"})`),
    "",
    `Review ${n === 1 ? "it" : "them"} here: ${clientPortalUrl()}`,
    "Sign in with your email address and your review password. On each item you can add notes and choose Needs review or Approved.",
    "",
    replyTo ? "Questions? Just reply to this email." : "Questions? Contact your account manager.",
    "",
    "Thank you,",
    signer ? `${signer}\nYroc Consulting` : "The Yroc Consulting team",
  ]
    .join("\n")
    .replace(/\u2014/g, ",");
  let error: string | null = null;
  try {
    await sendClientMail(cfg, to, subject, text, replyTo);
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  await db.from("review_emails").insert({ client_id: clientId, item_ids: items.map((i) => i.id), recipients: to, message: message.trim() || null, sent_by: me.id, error });
  if (error) return { error: `Couldn't send: ${error}` };
  await db.from("review_items").update({ emailed_at: new Date().toISOString() }).in("id", items.map((i) => i.id)).eq("client_id", clientId);
  return { ...done(clientId), sentTo: to };
}
