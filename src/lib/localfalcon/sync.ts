import "server-only";
import { cleanDomain } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { getReport, lfConfigured, listLocations, listReports, type LfReport, type LfReportDetail } from "./api";

export type LfSyncResult = { configured: boolean; locations: number; scans: number; newScans: number; details: number; errors: string[] };

/** Rank per grid point plus who shows up across the grid (the client's own listing is flagged). */
export function summarize(d: LfReportDetail, ownPlace: string) {
  const grid = (d.data_points ?? []).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), rank: typeof p.rank === "number" && p.rank > 0 ? p.rank : null }));
  const biz = new Map<string, { place_id: string; name: string; top3: number; found: number; sum: number }>();
  for (const p of d.data_points ?? []) {
    for (const r of p.results ?? []) {
      if (!r.place_id) continue;
      const b = biz.get(r.place_id) ?? { place_id: r.place_id, name: r.name, top3: 0, found: 0, sum: 0 };
      b.found++;
      b.sum += r.rank;
      if (r.rank <= 3) b.top3++;
      biz.set(r.place_id, b);
    }
  }
  const competitors = [...biz.values()]
    .sort((a, b) => b.top3 - a.top3 || b.found - a.found || a.sum / a.found - b.sum / b.found)
    .slice(0, 12)
    .map((b) => ({ place_id: b.place_id, name: b.name, top3: b.top3, found: b.found, avg_rank: Math.round((b.sum / b.found) * 10) / 10, self: b.place_id === ownPlace }));
  return {
    grid,
    competitors,
    center_lat: d.lat ? Number(d.lat) : null,
    center_lng: d.lng ? Number(d.lng) : null,
    unique_competitors: d.unique_competitors === undefined ? biz.size : Number(d.unique_competitors),
    details_at: new Date().toISOString(),
  };
}

const num = (v: string | undefined) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const hostOf = (u: string | null | undefined) => {
  if (!u) return null;
  try {
    return cleanDomain(new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname);
  } catch {
    return null;
  }
};
const scannedAt = (r: LfReport) => {
  const ts = Number(r.timestamp);
  if (ts > 0) return new Date(ts * 1000).toISOString();
  const d = r.date ? Date.parse(r.date) : NaN;
  return Number.isNaN(d) ? new Date().toISOString() : new Date(d).toISOString();
};

/**
 * Pulls Local Falcon locations and scan reports (18 months on the first run, then the last 2 weeks again
 * so late-finishing scans are caught). Matches locations to clients by the linked Business Profile or the
 * website domain, unless an admin chose the client.
 */
export async function syncLocalFalcon(): Promise<LfSyncResult> {
  const out: LfSyncResult = { configured: lfConfigured(), locations: 0, scans: 0, newScans: 0, details: 0, errors: [] };
  if (!out.configured) return out;
  const db = createAdminClient();
  try {
    const [{ data: clients }, { data: gbp }, { data: existing }, { data: last }] = await Promise.all([
      db.from("clients").select("id, domain, website").neq("status", "former"),
      db.from("gbp_locations").select("name, client_id").not("client_id", "is", null),
      db.from("lf_locations").select("place_id, client_id, matched_by, hidden"),
      db.from("lf_scans").select("scanned_at").order("scanned_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const byDomain = new Map<string, string>();
    for (const c of clients ?? []) for (const d of [cleanDomain(c.domain), hostOf(c.website)]) if (d && !byDomain.has(d)) byDomain.set(d, c.id);
    const byGbp = new Map((gbp ?? []).map((g) => [g.name, g.client_id as string]));
    const known = new Map((existing ?? []).map((e) => [e.place_id, e]));

    const since = last?.scanned_at ? new Date(Date.parse(last.scanned_at) - 14 * 86400000) : new Date(Date.now() - 540 * 86400000);
    const [locs, reports] = await Promise.all([listLocations(), listReports(since.toISOString().slice(0, 10))]);

    // Locations: from the location list, plus any only seen on a scan.
    const places = new Map<string, { place_id: string; name: string; address: string | null; website: string | null; gbp: string | null }>();
    for (const l of locs) places.set(l.place_id, { place_id: l.place_id, name: l.name, address: l.address ?? null, website: l.url ?? null, gbp: typeof l.gbp_location_id === "string" ? l.gbp_location_id : null });
    for (const r of reports)
      if (r.place_id && !places.has(r.place_id))
        places.set(r.place_id, { place_id: r.place_id, name: r.location?.name ?? r.place_id, address: r.location?.address ?? null, website: r.location?.url ?? null, gbp: null });

    const rows = [...places.values()].map((p) => {
      const prev = known.get(p.place_id);
      const domain = hostOf(p.website);
      const gbpName = p.gbp?.match(/locations\/[^/]+$/)?.[0] ?? null;
      const viaGbp = gbpName ? byGbp.get(gbpName) : undefined;
      const viaDomain = domain ? byDomain.get(domain) : undefined;
      // Every row carries client_id and matched_by: in a bulk upsert a missing column is written as null,
      // which would wipe an admin's choice.
      const match = prev?.hidden
        ? { client_id: null, matched_by: null }
        : prev?.matched_by === "admin"
          ? { client_id: prev.client_id as string | null, matched_by: "admin" }
          : viaGbp
            ? { client_id: viaGbp, matched_by: "gbp" }
            : viaDomain
              ? { client_id: viaDomain, matched_by: "domain" }
              : { client_id: null, matched_by: null };
      return {
        place_id: p.place_id,
        name: p.name,
        address: p.address,
        website: p.website,
        domain,
        gbp_location: gbpName,
        hidden: prev?.hidden ?? false,
        last_synced_at: new Date().toISOString(),
        ...match,
      };
    });
    if (rows.length) {
      const { error } = await db.from("lf_locations").upsert(rows);
      if (error) throw new Error(error.message);
    }
    out.locations = rows.length;

    const { data: had } = reports.length ? await db.from("lf_scans").select("report_key").in("report_key", reports.map((r) => r.report_key)) : { data: [] };
    const hadSet = new Set((had ?? []).map((h) => h.report_key));
    const hiddenPlaces = new Set((existing ?? []).filter((e) => e.hidden).map((e) => e.place_id));
    const scans = reports
      .filter((r) => r.report_key && r.place_id && r.keyword && !hiddenPlaces.has(r.place_id))
      .map((r) => ({
        report_key: r.report_key,
        place_id: r.place_id,
        keyword: r.keyword.trim().slice(0, 300),
        scanned_at: scannedAt(r),
        platform: r.platform || "google",
        scan_type: r.type ?? null,
        grid_size: num(r.grid_size),
        radius: num(r.radius),
        measurement: r.measurement ?? null,
        points: num(r.data_points),
        found_in: num(r.found_in),
        arp: num(r.arp),
        atrp: num(r.atrp),
        solv: num(r.solv),
        image: r.image ?? null,
        heatmap: r.heatmap ?? null,
        public_url: r.public_url ?? null,
      }));
    for (let i = 0; i < scans.length; i += 500) {
      const { error } = await db.from("lf_scans").upsert(scans.slice(i, i + 500));
      if (error) throw new Error(error.message);
    }
    out.scans = scans.length;
    out.newScans = scans.filter((s) => !hadSet.has(s.report_key)).length;

    // Full reports for scans without details yet, newest first, a batch per sync (older ones fill in over the next days).
    const { data: todoAll } = await db.from("lf_scans").select("report_key, place_id").is("details_at", null).order("scanned_at", { ascending: false }).limit(1000);
    const todo = (todoAll ?? []).filter((t) => !hiddenPlaces.has(t.place_id)).slice(0, 80);
    for (const t of todo) {
      try {
        const d = await getReport(t.report_key);
        if (!d) continue; // still processing
        const { error } = await db.from("lf_scans").update(summarize(d, t.place_id)).eq("report_key", t.report_key);
        if (error) throw new Error(error.message);
        out.details++;
      } catch (e) {
        out.errors.push(`Scan ${t.report_key}: ${(e as Error).message}`);
        break;
      }
    }
  } catch (e) {
    out.errors.push((e as Error).message);
  }
  await db.from("app_settings").upsert({ key: "lf_sync", value: { last_sync: new Date().toISOString(), last_error: out.errors[0] ?? null, ...out }, updated_at: new Date().toISOString() });
  return out;
}
