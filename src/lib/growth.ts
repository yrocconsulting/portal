import "server-only";
import { siteForClient } from "@/lib/gsc/match";
import { createClient } from "@/lib/supabase/server";
import { trackedDomain } from "@/lib/visibility";

/**
 * Week-by-week history for a client's growth charts: AI visibility (weekly ProRankTracker reports),
 * Google Search (Search Console, summed by week) and Google Maps (Business Profile, summed by week).
 * Weeks run Monday to Sunday and are keyed by their Monday. Only complete weeks are included.
 */
export type GrowthData = {
  ai: { week: string; visibility: number; appearances: number; prompts: number }[];
  google: { week: string; clicks: number; impressions: number }[];
  maps: { week: string; views: number; actions: number }[];
  prompts: { prompt: string; points: { week: string; visibility: number }[] }[];
  /** Local Falcon map grids: per keyword (and platform), the last scan of each week. */
  local: { key: string; keyword: string; platform: string; points: { week: string; solv: number; atrp: number | null }[] }[];
  domain: string | null;
  site: string | null;
};

const monday = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Sum daily rows into Monday-keyed weeks, keeping only weeks with all 7 days present. */
function weekly<T extends { date: string }, K extends string>(rows: T[], pick: (r: T) => Record<K, number>): ({ week: string } & Record<K, number>)[] {
  const map = new Map<string, { days: number; sums: Record<string, number> }>();
  for (const r of rows) {
    const w = monday(r.date);
    const e = map.get(w) ?? { days: 0, sums: {} };
    e.days++;
    for (const [k, v] of Object.entries(pick(r))) e.sums[k] = (e.sums[k] ?? 0) + (v as number);
    map.set(w, e);
  }
  return [...map.entries()]
    .filter(([, e]) => e.days === 7)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, e]) => ({ week, ...e.sums }) as { week: string } & Record<K, number>);
}

export async function loadGrowth(c: { id: string; domain: string | null; tracking_domain: string | null; gsc_site_url: string | null }): Promise<GrowthData> {
  const db = await createClient();
  const domain = trackedDomain(c);
  const since = addDays(new Date().toISOString().slice(0, 10), -400);

  const [{ data: sites }, { data: locs }, { data: lfLocs }, { data: ai }, { data: prompts }] = await Promise.all([
    db.from("gsc_sites").select("site_url, domain"),
    db.from("gbp_locations").select("name").eq("client_id", c.id),
    db.from("lf_locations").select("place_id").eq("client_id", c.id),
    domain
      ? db.from("prt_site_results").select("report_date, visibility, appearances, prompts").eq("domain", domain).gte("report_date", since).order("report_date")
      : Promise.resolve({ data: [] as { report_date: string; visibility: number; appearances: number; prompts: number }[] }),
    domain
      ? db.from("prt_prompt_results").select("report_date, prompt, visibility").eq("domain", domain).gte("report_date", since).order("report_date").limit(20000)
      : Promise.resolve({ data: [] as { report_date: string; prompt: string; visibility: number }[] }),
  ]);
  const site = siteForClient(c, (sites ?? []) as { site_url: string; domain: string }[]);
  const names = (locs ?? []).map((l) => l.name);

  const places = (lfLocs ?? []).map((l) => l.place_id);
  const [{ data: gsc }, { data: gbp }, { data: scans }] = await Promise.all([
    site
      ? db.from("gsc_daily").select("date, clicks, impressions").eq("site_url", site).gte("date", since).order("date").limit(1000)
      : Promise.resolve({ data: [] as { date: string; clicks: number; impressions: number }[] }),
    names.length
      ? db.from("gbp_daily").select("date, views_search, views_maps, calls, website_clicks, directions").in("location", names).gte("date", since).limit(20000)
      : Promise.resolve({ data: [] as { date: string; views_search: number; views_maps: number; calls: number; website_clicks: number; directions: number }[] }),
    places.length
      ? db.from("lf_scans").select("keyword, platform, scanned_at, solv, atrp").in("place_id", places).gte("scanned_at", since).order("scanned_at").limit(5000)
      : Promise.resolve({ data: [] as { keyword: string; platform: string; scanned_at: string; solv: number | null; atrp: number | null }[] }),
  ]);
  const local = new Map<string, { key: string; keyword: string; platform: string; byWeek: Map<string, { solv: number; atrp: number | null }> }>();
  for (const s of scans ?? []) {
    const key = `${s.platform}|${s.keyword.toLowerCase()}`;
    const g = local.get(key) ?? { key, keyword: s.keyword, platform: s.platform, byWeek: new Map() };
    g.byWeek.set(monday(s.scanned_at.slice(0, 10)), { solv: Number(s.solv ?? 0), atrp: s.atrp === null ? null : Number(s.atrp) }); // ordered, so the week's last scan wins
    local.set(key, g);
  }

  // Several Maps locations: add them up per day first.
  const gbpDays = new Map<string, { date: string; views: number; actions: number }>();
  for (const d of gbp ?? []) {
    const e = gbpDays.get(d.date) ?? { date: d.date, views: 0, actions: 0 };
    e.views += d.views_search + d.views_maps;
    e.actions += d.calls + d.website_clicks + d.directions;
    gbpDays.set(d.date, e);
  }

  const byPrompt = new Map<string, { week: string; visibility: number }[]>();
  for (const p of prompts ?? []) byPrompt.set(p.prompt, [...(byPrompt.get(p.prompt) ?? []), { week: monday(p.report_date), visibility: p.visibility }]);

  return {
    ai: (ai ?? []).map((r) => ({ week: monday(r.report_date), visibility: r.visibility, appearances: r.appearances, prompts: r.prompts })),
    google: weekly(gsc ?? [], (r) => ({ clicks: r.clicks, impressions: r.impressions })),
    maps: weekly([...gbpDays.values()], (r) => ({ views: r.views, actions: r.actions })),
    prompts: [...byPrompt.entries()].map(([prompt, points]) => ({ prompt, points })),
    local: [...local.values()]
      .map((g) => ({ key: g.key, keyword: g.keyword, platform: g.platform, points: [...g.byWeek.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, v]) => ({ week, ...v })) }))
      .sort((a, b) => b.points.length - a.points.length),
    domain,
    site,
  };
}
