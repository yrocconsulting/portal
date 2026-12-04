import "server-only";
import { createHmac } from "node:crypto";

/**
 * Meta Marketing API, read only (insights). One Business Manager system user token. Version pinned in
 * META_GRAPH_VERSION (default below); META_APP_ID / META_APP_SECRET (optional) add appsecret_proof and let the
 * daily cron refresh a 60-day token. META_GRAPH_BASE points tests at a local stand-in.
 */

export const graphVersion = () => process.env.META_GRAPH_VERSION?.trim() || "v25.0";
const base = () => (process.env.META_GRAPH_BASE || "https://graph.facebook.com").replace(/\/$/, "");

export class MetaError extends Error {
  constructor(
    message: string,
    public code?: number,
  ) {
    super(message);
  }
}

function proof(token: string): string | null {
  const secret = process.env.META_APP_SECRET?.trim();
  return secret ? createHmac("sha256", secret).update(token).digest("hex") : null;
}

export async function graph<T>(token: string, path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  q.set("access_token", token);
  const p = proof(token);
  if (p) q.set("appsecret_proof", p);
  const url = path.startsWith("http") ? path : `${base()}/${graphVersion()}${path}?${q}`;
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error ?? {};
    const msg =
      e.code === 190
        ? "The Meta token expired or was revoked. Paste a new one on the Facebook Ads page."
        : e.code === 4 || e.code === 17 || e.code === 80004 || e.error_subcode === 1504022
          ? "Meta says too many requests (rate limit). The next sync will try again."
          : e.code === 10 || e.code === 200
            ? `Meta refused access (${e.message ?? "permission"}). Check the system user has the ad account and the ads_read permission.`
            : `Meta: ${e.message ?? res.statusText}`;
    throw new MetaError(msg, e.code);
  }
  return data as T;
}

/** All pages of a list endpoint (follows paging.next). */
export async function all<T>(token: string, path: string, params: Record<string, string | number | undefined>, maxPages = 20): Promise<T[]> {
  const out: T[] = [];
  let page = await graph<{ data?: T[]; paging?: { next?: string } }>(token, path, { limit: 100, ...params });
  for (let i = 0; i < maxPages; i++) {
    out.push(...(page.data ?? []));
    const next = page.paging?.next;
    if (!next) break;
    page = await graph(token, next);
  }
  return out;
}

export type MetaMe = { id: string; name?: string };
export const me = (token: string) => graph<MetaMe>(token, "/me", { fields: "id,name" });

export type MetaAccount = { id: string; account_id?: string; name?: string; currency?: string; account_status?: number; business?: { name?: string } };
/** Ad accounts the token can read. The business name needs business_management; without it, skip that label. */
export async function listAccounts(token: string): Promise<MetaAccount[]> {
  try {
    return await all<MetaAccount>(token, "/me/adaccounts", { fields: "id,account_id,name,currency,account_status,business{name}" });
  } catch (e) {
    if (!/business_management/i.test((e as Error).message)) throw e;
    return all<MetaAccount>(token, "/me/adaccounts", { fields: "id,account_id,name,currency,account_status" });
  }
}

type Action = { action_type: string; value: string };
export type InsightRow = {
  date_start: string;
  date_stop: string;
  campaign_id?: string;
  campaign_name?: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  inline_link_clicks?: string;
  reach?: string;
  frequency?: string;
  actions?: Action[];
  action_values?: Action[];
};

/** Results we report, from Meta's grouped action types (each counted once). */
export function results(r: InsightRow) {
  const a = (list: Action[] | undefined, type: string) => Number(list?.find((x) => x.action_type === type)?.value ?? 0) || 0;
  return {
    leads: Math.round(a(r.actions, "lead")),
    messages: Math.round(a(r.actions, "onsite_conversion.messaging_conversation_started_7d")),
    purchases: Math.round(a(r.actions, "omni_purchase")),
    purchase_value: a(r.action_values, "omni_purchase"),
    calls: Math.round(a(r.actions, "click_to_call_native_call_placed")),
  };
}

const BASE_FIELDS = "spend,impressions,clicks,inline_link_clicks,actions,action_values";

export const dailyInsights = (token: string, account: string, since: string, until: string) =>
  all<InsightRow>(token, `/${account}/insights`, { level: "account", time_increment: 1, fields: BASE_FIELDS, time_range: JSON.stringify({ since, until }) });

export const monthlyReach = (token: string, account: string, since: string, until: string) =>
  all<InsightRow>(token, `/${account}/insights`, { level: "account", time_increment: "monthly", fields: "reach,frequency", time_range: JSON.stringify({ since, until }) });

export const monthlyCampaigns = (token: string, account: string, since: string, until: string) =>
  all<InsightRow>(token, `/${account}/insights`, { level: "campaign", time_increment: "monthly", fields: `campaign_id,campaign_name,${BASE_FIELDS}`, time_range: JSON.stringify({ since, until }) });

/** Swap a 60-day system user token for a fresh one (needs META_APP_ID and META_APP_SECRET). */
export async function refreshToken(token: string): Promise<string | null> {
  const id = process.env.META_APP_ID?.trim();
  const secret = process.env.META_APP_SECRET?.trim();
  if (!id || !secret) return null;
  const r = await graph<{ access_token?: string }>(token, "/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: id,
    client_secret: secret,
    fb_exchange_token: token,
    set_token_expires_in_60_days: "true",
  });
  return r.access_token ?? null;
}
