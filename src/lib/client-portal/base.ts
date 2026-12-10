import "server-only";
import { headers } from "next/headers";

const HOST = (process.env.CLIENT_PORTAL_HOST || "clients.yrocconsulting.com").toLowerCase();

/** Link prefix for client portal pages: "" on clients.yrocconsulting.com, "/cp" anywhere else (local testing). */
export async function cpBase(): Promise<string> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(":")[0].toLowerCase();
  return host === HOST ? "" : "/cp";
}

/** The public address in emails to clients. */
export const clientPortalUrl = () => (process.env.CLIENT_PORTAL_URL || `https://${HOST}`).replace(/\/$/, "");
