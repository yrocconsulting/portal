"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { credentialsReady, encryptSecret } from "@/lib/crypto";
import { me } from "@/lib/meta/api";
import { syncMeta } from "@/lib/meta/sync";
import { createClient } from "@/lib/supabase/server";

/** Admins: save the Business Manager system user token (checked with Meta first, stored encrypted). */
export async function connectMeta(_prev: { error?: string; ok?: number }, fd: FormData): Promise<{ error?: string; ok?: number }> {
  const admin = await requireAdmin();
  const token = String(fd.get("token") ?? "").trim();
  if (!token) return { error: "Paste the token first." };
  if (!credentialsReady()) return { error: "CREDENTIALS_KEY isn't set, so the token can't be stored safely." };
  let who: { id: string; name?: string };
  try {
    who = await me(token);
  } catch (e) {
    return { error: (e as Error).message };
  }
  const db = await createClient();
  const { error } = await db.from("app_settings").upsert({
    key: "meta_ads",
    value: { token_enc: encryptSecret(token), name: who.name ?? null, connected_at: new Date().toISOString(), connected_by: admin.id, refreshed_at: new Date().toISOString(), last_error: null },
    updated_at: new Date().toISOString(),
  });
  if (error) return { error: error.message };
  after(() => syncMeta().catch(() => undefined));
  revalidatePath("/ads");
  return { ok: Date.now() };
}

export async function disconnectMeta() {
  await requireAdmin();
  const db = await createClient();
  await db.from("app_settings").delete().eq("key", "meta_ads");
  revalidatePath("/ads");
}

export async function syncMetaNow(): Promise<{ message?: string; error?: string }> {
  await requireAdmin();
  const r = await syncMeta();
  revalidatePath("/", "layout");
  if (!r.connected) return { error: "Connect the Meta token first." };
  const msg = `Synced ${r.accounts} ad account${r.accounts === 1 ? "" : "s"}: ${r.days} days of numbers, ${r.campaigns} campaign months.`;
  return r.errors.length ? { error: `${msg} Problem: ${r.errors[0]}` } : { message: msg };
}

export async function setAdAccountClient(id: string, clientId: string | null) {
  await requireAdmin();
  const db = await createClient();
  await db.from("meta_accounts").update({ client_id: clientId, matched_by: clientId ? "admin" : null }).eq("id", id);
  revalidatePath("/", "layout");
}

/** Admins: hide every ad account that isn't matched to a client (restorable from Hidden). */
export async function hideUnmatchedAdAccounts() {
  await requireAdmin();
  const db = await createClient();
  await db.from("meta_accounts").update({ hidden: true }).is("client_id", null).eq("hidden", false);
  revalidatePath("/", "layout");
}

export async function setAdAccountHidden(id: string, hidden: boolean) {
  await requireAdmin();
  const db = await createClient();
  await db.from("meta_accounts").update(hidden ? { hidden: true, client_id: null, matched_by: null } : { hidden: false }).eq("id", id);
  revalidatePath("/", "layout");
}
