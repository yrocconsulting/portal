import "server-only";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Client review portal sign-in: a contact's email (must be one of the client's contacts in the portal) plus
 * that client's password, set by staff. Sessions are a signed cookie (key derived from CREDENTIALS_KEY);
 * changing or disabling the password ends them. These visitors are not Supabase users: everything they can
 * read or change goes through src/lib/client-portal/data.ts, always scoped to the session's client.
 */

export const COOKIE = "yroc_cp";
const DAYS = 14;

export type ClientSession = { clientId: string; clientName: string; email: string; name: string };

function key(): Buffer {
  const raw = process.env.CREDENTIALS_KEY;
  if (!raw || raw.length < 32) throw new Error("CREDENTIALS_KEY is not set.");
  return createHash("sha256").update(`client-portal:${raw}`).digest();
}

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 32);
  return `s1:${salt.toString("base64")}:${hash.toString("base64")}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const [v, salt, hash] = stored.split(":");
  if (v !== "s1" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = scryptSync(pw, Buffer.from(salt, "base64"), want.length);
  return timingSafeEqual(want, got);
}

function sign(payload: string) {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

export function makeSessionValue(s: { clientId: string; email: string; name: string; version: number }): string {
  const payload = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + DAYS * 86400000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export const cookieOptions = (secure: boolean) => ({ httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: DAYS * 86400 });

/** The signed-in client, or null. Checks the signature, expiry, and that the password hasn't changed since. */
export async function getClientSession(): Promise<ClientSession | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig) return null;
  const good = sign(payload);
  if (good.length !== sig.length || !timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return null;
  let s: { clientId: string; email: string; name: string; version: number; exp: number };
  try {
    s = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    return null;
  }
  if (!s.exp || s.exp < Date.now()) return null;
  const db = createAdminClient();
  const [{ data: access }, { data: client }] = await Promise.all([
    db.from("client_portal_access").select("version, enabled").eq("client_id", s.clientId).maybeSingle(),
    db.from("clients").select("name").eq("id", s.clientId).maybeSingle(),
  ]);
  if (!access?.enabled || access.version !== s.version || !client) return null;
  return { clientId: s.clientId, clientName: client.name, email: s.email, name: s.name };
}

const norm = (e: string) => e.trim().toLowerCase();

/** Checks email + password. Returns the session cookie value, or an error. Slows down repeated failures. */
export async function signIn(emailIn: string, password: string): Promise<{ value?: string; error?: string }> {
  const email = norm(emailIn);
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const db = createAdminClient();
  const since = new Date(Date.now() - 15 * 60000).toISOString();
  const [{ count: byEmail }, { count: byIp }] = await Promise.all([
    db.from("client_portal_attempts").select("id", { count: "exact", head: true }).eq("email", email).eq("ok", false).gte("created_at", since),
    db.from("client_portal_attempts").select("id", { count: "exact", head: true }).eq("ip", ip).eq("ok", false).gte("created_at", since),
  ]);
  if ((byEmail ?? 0) >= 8 || (byIp ?? 0) >= 30) return { error: "Too many attempts. Please wait 15 minutes and try again." };

  const fail = async () => {
    await db.from("client_portal_attempts").insert({ email, ip, ok: false });
    return { error: "That email and password don't match. Check with your account manager if you need a new password." };
  };
  if (!email || !password) return fail();
  const { data: contacts } = await db.from("contacts").select("client_id, name, email").eq("email", email);
  if (!contacts?.length) return fail();
  const { data: access } = await db
    .from("client_portal_access")
    .select("client_id, password_hash, version, enabled")
    .in("client_id", contacts.map((c) => c.client_id))
    .eq("enabled", true);
  for (const a of access ?? []) {
    if (verifyPassword(password, a.password_hash)) {
      const c = contacts.find((x) => x.client_id === a.client_id)!;
      await db.from("client_portal_attempts").insert({ email, ip, ok: true });
      return { value: makeSessionValue({ clientId: a.client_id, email, name: c.name, version: a.version }) };
    }
  }
  return fail();
}
