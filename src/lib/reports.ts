import "server-only";
import { bucketCounts, type GridPoint } from "@/lib/localfalcon/buckets";
import { addTotals, zeroTotals, type AdTotals } from "@/lib/meta/format";
import { siteForClient } from "@/lib/gsc/match";
import { createClient } from "@/lib/supabase/server";
import { trackedDomain } from "@/lib/visibility";

export type GscMonth = { clicks: number; impressions: number; ctr: number; position: number; days: number };
export type Results = {
  // partial_days: when the month isn't over yet, the comparison uses the same days of the previous month.
  gsc?: { site: string; month: GscMonth; previous: GscMonth | null; through?: string; partial_days?: number };
  ai?: { domain: string; report_date: string; visibility: number; appearances: number; mentions: number; links: number; prompts: number; strong_prompts: number };
  local?: LocalResult[];
  ads?: AdsResult;
  gbp?: { month: GbpMonth; previous: GbpMonth | null; through: string; partial_days?: number; rating: number | null; reviews: number; new_reviews: number };
};

/** Facebook / Instagram ads for the month (all the client's ad accounts), vs the month before (same days while in progress). */
export type AdsResult = {
  currency: string | null;
  month: AdTotals & { reach: number };
  previous: (AdTotals & { reach: number }) | null;
  through: string;
  partial_days?: number;
  campaigns: { name: string; spend: number; link_clicks: number; results: number }[];
};

/** Ads show on the client report whenever the account spent money that month (or when forced). */
export const adsActive = (r: Results) => (r.ads?.month.spend ?? 0) > 0;

/** Local Falcon: the month's last scan per keyword, compared with the last scan before the month. */
export type LocalResult = {
  keyword: string;
  platform: string;
  date: string;
  solv: number;
  atrp: number | null;
  arp: number | null;
  grid: string | null;
  heatmap: string | null;
  image?: string | null; // map with the rank at each point
  buckets?: Record<"top3" | "mid" | "low" | "none", number> | null; // grid points by rank
  previous: { date: string; solv: number; atrp: number | null } | null;
};

/** Map rankings show on the client report when the team says so, or (auto) when share of local voice went up overall. */
export function localPositive(r: Results): boolean {
  const withPrev = (r.local ?? []).filter((l) => l.previous);
  return withPrev.length > 0 && withPrev.reduce((a, l) => a + (l.solv - l.previous!.solv), 0) > 0;
}

export type GbpMonth = { views: number; calls: number; website_clicks: number; directions: number };

/** Business Profile shows on the client report when the team says so, or (auto) when calls, clicks, directions or views went up. */
export function gbpPositive(r: Results): boolean {
  const g = r.gbp;
  if (!g?.previous) return false;
  const actions = (m: GbpMonth) => m.calls + m.website_clicks + m.directions;
  return actions(g.month) > actions(g.previous) || g.month.views > g.previous.views;
}

export const monthStart = (ym: string) => `${ym.slice(0, 7)}-01`;
export const monthEnd = (ym: string) => {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export const prevMonth = (ym: string) => {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
export const nextMonth = (ym: string) => {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
};
export function monthLabel(ym: string): string {
  const [y, m] = ym.slice(0, 7).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function sumDays(days: { clicks: number; impressions: number; position: number }[]): GscMonth {
  const clicks = days.reduce((a, d) => a + d.clicks, 0);
  const impressions = days.reduce((a, d) => a + d.impressions, 0);
  const position = impressions ? days.reduce((a, d) => a + d.position * d.impressions, 0) / impressions : 0;
  return { clicks, impressions, ctr: impressions ? clicks / impressions : 0, position: Math.round(position * 10) / 10, days: days.length };
}

/** That month's Google Search totals (vs the month before) and the latest AI visibility report in the month. */
export async function computeResults(
  client: { id?: string; domain: string | null; tracking_domain: string | null; gsc_site_url: string | null },
  month: string,
): Promise<Results> {
  const supabase = await createClient();
  const out: Results = {};
  const start = monthStart(month);
  const end = monthEnd(month);

  const { data: sites } = await supabase.from("gsc_sites").select("site_url, domain");
  const site = siteForClient(client, sites ?? []);
  if (site) {
    const pStart = monthStart(prevMonth(month));
    const { data: days } = await supabase.from("gsc_daily").select("date, clicks, impressions, position").eq("site_url", site).gte("date", pStart).lte("date", end);
    const cur = (days ?? []).filter((d) => d.date >= start);
    if (cur.length) {
      const through = cur.map((d) => d.date).sort().at(-1)!;
      const lastDay = Number(through.slice(8, 10));
      const partial = through < end ? lastDay : undefined;
      // Compare like with like: a month in progress against the same days of the previous month.
      const prev = (days ?? []).filter((d) => d.date < start && (partial === undefined || Number(d.date.slice(8, 10)) <= partial));
      out.gsc = { site, month: sumDays(cur), previous: prev.length ? sumDays(prev) : null, through, partial_days: partial };
    }
  }

  // Local Falcon map grids. Scans run at the start of a month show the month just finished, so a month's
  // window is the 8th through the 7th of the next month: November uses the latest scan from Nov 8 to Dec 7,
  // compared with the latest scan up to Nov 7. Each scan counts for one month only.
  const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const lfFrom = addDays(start, 7);
  const lfTo = addDays(end, 7);
  if (client.id) {
    const { data: places } = await supabase.from("lf_locations").select("place_id").eq("client_id", client.id);
    if (places?.length) {
      const { data: scans } = await supabase
        .from("lf_scans")
        .select("keyword, platform, scanned_at, solv, atrp, arp, grid_size, radius, measurement, heatmap, image, grid")
        .in("place_id", places.map((p) => p.place_id))
        .lte("scanned_at", `${lfTo}T23:59:59Z`)
        .order("scanned_at", { ascending: false })
        .limit(2000);
      const groups = new Map<string, NonNullable<typeof scans>>();
      for (const s of scans ?? []) {
        const k = `${s.platform}|${s.keyword.toLowerCase()}`;
        groups.set(k, [...(groups.get(k) ?? []), s]);
      }
      const local: LocalResult[] = [];
      for (const g of groups.values()) {
        const cur = g.find((s) => s.scanned_at.slice(0, 10) >= lfFrom);
        if (!cur) continue;
        const prev = g.find((s) => s.scanned_at.slice(0, 10) < lfFrom);
        local.push({
          keyword: cur.keyword,
          platform: cur.platform,
          date: cur.scanned_at.slice(0, 10),
          solv: Number(cur.solv ?? 0),
          atrp: cur.atrp === null ? null : Number(cur.atrp),
          arp: cur.arp === null ? null : Number(cur.arp),
          grid: cur.grid_size ? `${cur.grid_size}x${cur.grid_size}${cur.radius ? `, ${cur.radius} ${cur.measurement ?? "mi"}` : ""}` : null,
          heatmap: cur.heatmap,
          image: cur.image,
          buckets: Array.isArray(cur.grid) && cur.grid.length ? (Object.fromEntries(bucketCounts(cur.grid as GridPoint[]).map((b) => [b.key, b.n])) as LocalResult["buckets"]) : null,
          previous: prev ? { date: prev.scanned_at.slice(0, 10), solv: Number(prev.solv ?? 0), atrp: prev.atrp === null ? null : Number(prev.atrp) } : null,
        });
      }
      if (local.length) out.local = local.sort((a, b) => b.solv - a.solv).slice(0, 8);
    }
  }

  // Facebook / Instagram ads.
  if (client.id) {
    const { data: accts } = await supabase.from("meta_accounts").select("id, currency").eq("client_id", client.id).eq("hidden", false);
    if (accts?.length) {
      const ids = accts.map((a) => a.id);
      const pStart = monthStart(prevMonth(month));
      const [{ data: days }, { data: reach }, { data: camps }] = await Promise.all([
        supabase.from("meta_daily").select("date, spend, impressions, clicks, link_clicks, leads, messages, purchases, purchase_value, calls").in("account", ids).gte("date", pStart).lte("date", end).limit(5000),
        supabase.from("meta_months").select("month, reach").in("account", ids).gte("month", pStart).lte("month", start),
        supabase.from("meta_campaign_months").select("campaign_name, spend, link_clicks, leads, messages, purchases, calls").in("account", ids).eq("month", start).order("spend", { ascending: false }).limit(5),
      ]);
      const cur = (days ?? []).filter((d) => d.date >= start);
      if (cur.length) {
        const through = cur.map((d) => d.date).sort().at(-1)!;
        const partial = through < end ? Number(through.slice(8, 10)) : undefined;
        const prev = (days ?? []).filter((d) => d.date < start && (partial === undefined || Number(d.date.slice(8, 10)) <= partial));
        const reachFor = (m: string) => (reach ?? []).filter((r) => r.month === m).reduce((a, r) => a + Number(r.reach), 0);
        out.ads = {
          currency: accts[0].currency,
          month: { ...cur.reduce((a, d) => addTotals(a, d), zeroTotals()), reach: reachFor(start) },
          previous: prev.length ? { ...prev.reduce((a, d) => addTotals(a, d), zeroTotals()), reach: partial ? 0 : reachFor(pStart) } : null,
          through,
          partial_days: partial,
          campaigns: (camps ?? []).filter((c) => Number(c.spend) > 0).map((c) => ({ name: c.campaign_name, spend: Number(c.spend), link_clicks: c.link_clicks, results: c.leads + c.messages + c.purchases + c.calls })),
        };
      }
    }
  }

  // Google Business Profile: all of the client's locations together.
  if (client.id) {
    const { data: locs } = await supabase.from("gbp_locations").select("name, average_rating, review_count").eq("client_id", client.id);
    if (locs?.length) {
      const names = locs.map((l) => l.name);
      const pStart = monthStart(prevMonth(month));
      const [{ data: days }, { count: newReviews }] = await Promise.all([
        supabase.from("gbp_daily").select("date, views_search, views_maps, calls, website_clicks, directions").in("location", names).gte("date", pStart).lte("date", end),
        supabase.from("gbp_reviews").select("name", { count: "exact", head: true }).in("location", names).gte("created_at", start).lte("created_at", `${end}T23:59:59Z`),
      ]);
      const sum = (rows: NonNullable<typeof days>): GbpMonth =>
        rows.reduce((a, d) => ({ views: a.views + d.views_search + d.views_maps, calls: a.calls + d.calls, website_clicks: a.website_clicks + d.website_clicks, directions: a.directions + d.directions }), {
          views: 0,
          calls: 0,
          website_clicks: 0,
          directions: 0,
        });
      const cur = (days ?? []).filter((d) => d.date >= start);
      if (cur.length) {
        const through = cur.map((d) => d.date).sort().at(-1)!;
        const partial = through < end ? Number(through.slice(8, 10)) : undefined;
        const prev = (days ?? []).filter((d) => d.date < start && (partial === undefined || Number(d.date.slice(8, 10)) <= partial));
        const reviews = locs.reduce((a, l) => a + (l.review_count ?? 0), 0);
        const rated = locs.filter((l) => l.average_rating !== null);
        const weight = rated.reduce((a, l) => a + (l.review_count ?? 1), 0);
        out.gbp = {
          month: sum(cur),
          previous: prev.length ? sum(prev) : null,
          through,
          partial_days: partial,
          rating: weight ? Math.round((rated.reduce((a, l) => a + Number(l.average_rating) * (l.review_count ?? 1), 0) / weight) * 10) / 10 : null,
          reviews,
          new_reviews: newReviews ?? 0,
        };
      }
    }
  }

  const domain = trackedDomain(client);
  if (domain) {
    const { data: ai } = await supabase
      .from("prt_site_results")
      .select("*")
      .eq("domain", domain)
      .lte("report_date", end)
      .order("report_date", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (ai && ai.report_date >= monthStart(prevMonth(month))) {
      const { count } = await supabase
        .from("prt_prompt_results")
        .select("id", { count: "exact", head: true })
        .eq("domain", domain)
        .eq("report_date", ai.report_date)
        .gte("visibility", 75);
      out.ai = {
        domain,
        report_date: ai.report_date,
        visibility: ai.visibility,
        appearances: ai.appearances,
        mentions: ai.mentions,
        links: ai.links,
        prompts: ai.prompts,
        strong_prompts: count ?? 0,
      };
    }
  }
  return out;
}
