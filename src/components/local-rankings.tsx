import Link from "next/link";
import { fmtDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

/** Local Falcon map rank grids for one client: the latest scan per keyword with its heat map and change since the scan before. */

export const PLATFORM_LABEL: Record<string, string> = { google: "Google Maps", apple: "Apple Maps", gaio: "AI Overviews", aimode: "AI Mode", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok" };

type Scan = { report_key: string; place_id: string; keyword: string; scanned_at: string; platform: string; grid_size: number | null; radius: number | null; measurement: string | null; arp: number | null; atrp: number | null; solv: number | null; found_in: number | null; points: number | null; heatmap: string | null; image: string | null; public_url: string | null };

/** Latest and previous scan for each keyword + platform. */
export function latestByKeyword(scans: Scan[]) {
  const groups = new Map<string, Scan[]>();
  for (const s of [...scans].sort((a, b) => b.scanned_at.localeCompare(a.scanned_at))) {
    const k = `${s.place_id}|${s.platform}|${s.keyword.toLowerCase()}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.values()].map((g) => ({ latest: g[0], previous: g[1] ?? null, count: g.length }));
}

function Change({ now, before, lowerIsBetter, suffix = "" }: { now: number | null; before: number | null | undefined; lowerIsBetter?: boolean; suffix?: string }) {
  if (now === null || before === null || before === undefined) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (!d) return <span className="text-[11px] text-muted">same</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return (
    <span className={`whitespace-nowrap text-[11px] font-semibold ${good ? "text-green-d" : "text-red-700"}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d)}
      {suffix}
    </span>
  );
}

export async function LocalRankings({ clientId }: { clientId: string }) {
  const db = await createClient();
  const { data: locs } = await db.from("lf_locations").select("place_id, name").eq("client_id", clientId);
  if (!locs?.length) {
    return (
      <section className="card p-4" id="local-rankings">
        <h2 className="font-semibold">Local rankings</h2>
        <p className="mt-1 text-sm text-muted">
          No Local Falcon location is matched to this client yet. <Link href="/local-rankings" className="text-green-d hover:underline">See Local rankings</Link>.
        </p>
      </section>
    );
  }
  const { data } = await db
    .from("lf_scans")
    .select("report_key, place_id, keyword, scanned_at, platform, grid_size, radius, measurement, arp, atrp, solv, found_in, points, heatmap, image, public_url")
    .in("place_id", locs.map((l) => l.place_id))
    .order("scanned_at", { ascending: false })
    .limit(500);
  const groups = latestByKeyword((data ?? []) as Scan[]).slice(0, 6);
  const locName = (p: string) => locs.find((l) => l.place_id === p)?.name;

  return (
    <section className="card" id="local-rankings">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">Local rankings</h2>
        <span className="text-xs text-muted">Local Falcon map grids, latest scan per keyword · {locs.length === 1 ? locs[0].name : `${locs.length} locations`}</span>
      </header>
      {groups.length ? (
        <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ latest: s, previous: p, count }) => (
            <figure key={s.report_key} className="overflow-hidden rounded-lg border border-line" data-scan>
              {(s.heatmap || s.image) && (
                <Link href={`/clients/${clientId}/local/${s.report_key}`} className="block bg-bg" title="Open the scan details">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={s.image ?? s.heatmap!} alt={`Map of rankings for "${s.keyword}"`} loading="lazy" className="aspect-square w-full object-cover" />
                </Link>
              )}
              <figcaption className="space-y-2 p-3">
                <p className="text-sm font-semibold">&ldquo;{s.keyword}&rdquo;</p>
                <p className="text-[11px] text-muted">
                  {PLATFORM_LABEL[s.platform] ?? s.platform} · {s.grid_size ? `${s.grid_size}x${s.grid_size} grid` : "grid"}
                  {s.radius ? `, ${s.radius} ${s.measurement ?? "mi"}` : ""} · {fmtDate(s.scanned_at)}
                  {locs.length > 1 ? ` · ${locName(s.place_id)}` : ""}
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded bg-bg p-1.5" title="Share of Local Voice: how often they're in the top 3 across the grid">
                    <p className="text-[10px] font-semibold text-muted uppercase">SoLV</p>
                    <p className="font-display font-bold">{s.solv ?? 0}%</p>
                    <Change now={s.solv} before={p?.solv} />
                  </div>
                  <div className="rounded bg-bg p-1.5" title="Average rank across the whole grid (not found counts as 21). Lower is better.">
                    <p className="text-[10px] font-semibold text-muted uppercase">ATRP</p>
                    <p className="font-display font-bold">{s.atrp ?? "none"}</p>
                    <Change now={s.atrp} before={p?.atrp} lowerIsBetter />
                  </div>
                  <div className="rounded bg-bg p-1.5" title="Average rank where they show up in the top 20. Lower is better.">
                    <p className="text-[10px] font-semibold text-muted uppercase">ARP</p>
                    <p className="font-display font-bold">{s.arp ?? "none"}</p>
                    <Change now={s.arp} before={p?.arp} lowerIsBetter />
                  </div>
                </div>
                <p className="text-[11px] text-muted">
                  <Link href={`/clients/${clientId}/local/${s.report_key}`} className="font-semibold text-green-d hover:underline">
                    Details
                  </Link>
                  {" · "}
                  {p ? `vs ${fmtDate(p.scanned_at)}` : "First scan"} · {count} scan{count === 1 ? "" : "s"}
                  {s.public_url && (
                    <>
                      {" · "}
                      <a href={s.public_url} target="_blank" rel="noreferrer" className="text-green-d hover:underline">
                        Local Falcon
                      </a>
                    </>
                  )}
                </p>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="p-4 text-sm text-muted">No scans yet. Scans set up in Local Falcon show here after the next sync.</p>
      )}
    </section>
  );
}
