import "server-only";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { dailyInsights, listAccounts, monthlyCampaigns, monthlyReach, refreshToken, results } from "./api";

export type MetaConnection = { token_enc: string; name: string | null; connected_at: string; connected_by: string | null; refreshed_at?: string; last_sync?: string; last_error?: string | null };
export type MetaSyncResult = { connected: boolean; accounts: number; days: number; campaigns: number; errors: string[] };

type Admin = ReturnType<typeof createAdminClient>;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => ymd(new Date(Date.now() - n * 86400000));
const addDays = (s: string, n: number) => ymd(new Date(Date.parse(`${s}T12:00:00Z`) + n * 86400000));
const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
const norm = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/\b(inc|llc|ltd|co|corp|company|the)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const num = (v: string | undefined) => Number(v ?? 0) || 0;

export async function metaConnection(db: Admin): Promise<MetaConnection | null> {
  const { data } = await db.from("app_settings").select("value").eq("key", "meta_ads").maybeSingle();
  const v = data?.value as MetaConnection | undefined;
  return v?.token_enc ? v : null;
}

/**
 * Daily: ad accounts the token can see, daily totals (13 months the first time, then the last 28 days
 * again, since Meta keeps adjusting recent days), monthly reach and monthly campaign totals.
 */
export async function syncMeta(): Promise<MetaSyncResult> {
  const out: MetaSyncResult = { connected: false, accounts: 0, days: 0, campaigns: 0, errors: [] };
  const db = createAdminClient();
  const conn = await metaConnection(db);
  if (!conn) return out;
  out.connected = true;
  let token = decryptSecret(conn.token_enc);
  const save = async (patch: Partial<MetaConnection>) => {
    Object.assign(conn, patch);
    await db.from("app_settings").upsert({ key: "meta_ads", value: conn, updated_at: new Date().toISOString() });
  };

  // Keep a 60-day token alive: swap it weekly (only when the app id and secret are set).
  if (!conn.refreshed_at || Date.parse(conn.refreshed_at) < Date.now() - 7 * 86400000) {
    try {
      const fresh = await refreshToken(token);
      if (fresh) {
        token = fresh;
        await save({ token_enc: encryptSecret(fresh), refreshed_at: new Date().toISOString() });
      }
    } catch {
      /* a never-expiring token can't be exchanged; that's fine */
    }
  }

  try {
    const [accounts, { data: clients }, { data: existing }] = await Promise.all([
      listAccounts(token),
      db.from("clients").select("id, name").neq("status", "former"),
      db.from("meta_accounts").select("id, client_id, matched_by, hidden"),
    ]);
    const known = new Map((existing ?? []).map((e) => [e.id, e]));
    const named = (clients ?? []).map((c) => ({ id: c.id, n: norm(c.name) })).filter((c) => c.n.length >= 4);
    const rows = accounts.map((a) => {
      const prev = known.get(a.id);
      const an = norm(a.name ?? "");
      const hit = named.filter((c) => an.includes(c.n) || (an.length >= 4 && c.n.includes(an))).sort((x, y) => y.n.length - x.n.length)[0];
      // Every row carries client_id and matched_by (a missing column in a bulk upsert is written as null).
      const match = prev?.hidden
        ? { client_id: null, matched_by: null }
        : prev?.matched_by === "admin"
          ? { client_id: prev.client_id as string | null, matched_by: "admin" }
          : hit
            ? { client_id: hit.id, matched_by: "name" }
            : { client_id: null, matched_by: null };
      return { id: a.id, name: a.name ?? a.id, currency: a.currency ?? null, status: a.account_status ?? null, business_name: a.business?.name ?? null, hidden: prev?.hidden ?? false, ...match };
    });
    if (rows.length) {
      const { error } = await db.from("meta_accounts").upsert(rows);
      if (error) throw new Error(error.message);
    }
    out.accounts = rows.length;

    for (const acc of rows.filter((r) => !r.hidden)) {
      try {
        await syncAccount(db, token, acc.id, out);
        await db.from("meta_accounts").update({ last_synced_at: new Date().toISOString(), last_error: null }).eq("id", acc.id);
      } catch (e) {
        const msg = (e as Error).message;
        out.errors.push(`${acc.name}: ${msg}`);
        await db.from("meta_accounts").update({ last_error: msg.slice(0, 500) }).eq("id", acc.id);
        if (/token expired|rate limit/i.test(msg)) break;
      }
    }
  } catch (e) {
    out.errors.push((e as Error).message);
  }
  await save({ last_sync: new Date().toISOString(), last_error: out.errors[0] ?? null });
  return out;
}

async function syncAccount(db: Admin, token: string, account: string, out: MetaSyncResult) {
  const { data: last } = await db.from("meta_daily").select("date").eq("account", account).order("date", { ascending: false }).limit(1).maybeSingle();
  const until = daysAgo(0);
  const since = last?.date ? addDays(last.date, -28) : daysAgo(400);

  // Daily totals, in 90-day pieces (big ranges can time out).
  for (let from = since; from <= until; from = addDays(from, 90)) {
    const to = addDays(from, 89) < until ? addDays(from, 89) : until;
    const days = await dailyInsights(token, account, from, to);
    const rows = days.map((d) => ({
      account,
      date: d.date_start,
      spend: num(d.spend),
      impressions: Math.round(num(d.impressions)),
      clicks: Math.round(num(d.clicks)),
      link_clicks: Math.round(num(d.inline_link_clicks)),
      ...results(d),
    }));
    if (rows.length) {
      const { error } = await db.from("meta_daily").upsert(rows);
      if (error) throw new Error(error.message);
    }
    out.days += rows.length;
  }

  // Monthly reach and campaigns: 13 months the first time, then last month and this month.
  const mSince = last?.date ? monthStart(addDays(monthStart(until), -1)) : monthStart(daysAgo(395));
  const [reach, campaigns] = await Promise.all([monthlyReach(token, account, mSince, until), monthlyCampaigns(token, account, mSince, until)]);
  if (reach.length) {
    const { error } = await db.from("meta_months").upsert(reach.map((r) => ({ account, month: monthStart(r.date_start), reach: Math.round(num(r.reach)), frequency: r.frequency ? num(r.frequency) : null })));
    if (error) throw new Error(error.message);
  }
  const crow = campaigns
    .filter((c) => c.campaign_id)
    .map((c) => {
      const r = results(c);
      return {
        account,
        month: monthStart(c.date_start),
        campaign_id: c.campaign_id!,
        campaign_name: (c.campaign_name ?? c.campaign_id!).slice(0, 300),
        spend: num(c.spend),
        impressions: Math.round(num(c.impressions)),
        link_clicks: Math.round(num(c.inline_link_clicks)),
        leads: r.leads,
        messages: r.messages,
        purchases: r.purchases,
        calls: r.calls,
      };
    });
  if (crow.length) {
    const { error } = await db.from("meta_campaign_months").upsert(crow);
    if (error) throw new Error(error.message);
  }
  out.campaigns += crow.length;
}
