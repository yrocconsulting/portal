"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, cookieOptions, getClientSession, signIn } from "@/lib/client-portal/auth";
import { cpBase } from "@/lib/client-portal/base";
import { respond } from "@/lib/client-portal/data";

async function secure() {
  const h = await headers();
  return (h.get("x-forwarded-proto") ?? "https") === "https";
}

export async function clientSignIn(_prev: { error?: string }, fd: FormData): Promise<{ error?: string }> {
  const r = await signIn(String(fd.get("email") ?? ""), String(fd.get("password") ?? ""));
  if (r.error || !r.value) return { error: r.error ?? "Couldn't sign in." };
  (await cookies()).set(COOKIE, r.value, cookieOptions(await secure()));
  redirect(`${await cpBase()}/`);
}

export async function clientSignOut() {
  (await cookies()).delete(COOKIE);
  redirect(`${await cpBase()}/login`);
}

export async function clientRespond(itemId: string, decision: "needs_review" | "approved" | null, note: string): Promise<{ error?: string; ok?: number }> {
  const s = await getClientSession();
  if (!s) return { error: "Your session ended. Please sign in again." };
  if (decision !== null && decision !== "needs_review" && decision !== "approved") return { error: "Unknown choice." };
  const r = await respond(s, itemId, decision, note);
  return r.error ? r : { ok: Date.now() };
}
