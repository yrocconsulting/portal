"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { syncLocalFalcon } from "@/lib/localfalcon/sync";
import { createClient } from "@/lib/supabase/server";

/** Admins: pull Local Falcon locations and scans now (normally daily). */
export async function syncLocalFalconNow(): Promise<{ message?: string; error?: string }> {
  await requireAdmin();
  const r = await syncLocalFalcon();
  revalidatePath("/", "layout");
  if (!r.configured) return { error: "Local Falcon isn't set up: add LOCALFALCON_API_KEY in Vercel and redeploy." };
  const msg = `Synced ${r.locations} location${r.locations === 1 ? "" : "s"} and ${r.scans} scan${r.scans === 1 ? "" : "s"}${r.newScans ? ` (${r.newScans} new)` : ""}${r.details ? `, details for ${r.details}` : ""}.`;
  return r.errors.length ? { error: `${msg} Problem: ${r.errors[0]}` } : { message: msg };
}

/** Admins: hide a location the account uses for other things (or bring it back). Hidden ones lose their client and stored scans. */
export async function setLocationHidden(placeId: string, hidden: boolean) {
  await requireAdmin();
  const db = await createClient();
  await db.from("lf_locations").update(hidden ? { hidden: true, client_id: null, matched_by: null } : { hidden: false }).eq("place_id", placeId);
  revalidatePath("/", "layout");
}

/** Admins: choose which client a Local Falcon location belongs to. */
export async function setLocationClient(placeId: string, clientId: string | null) {
  await requireAdmin();
  const db = await createClient();
  await db.from("lf_locations").update({ client_id: clientId, matched_by: clientId ? "admin" : null }).eq("place_id", placeId);
  revalidatePath("/", "layout");
}
