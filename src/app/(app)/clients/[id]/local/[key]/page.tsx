import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { WhiteLabelBadge } from "@/components/badges";
import { PLATFORM_LABEL } from "@/components/local-rankings";
import { requireStaff } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { BUCKETS, bucketCounts, type GridPoint } from "@/lib/localfalcon/buckets";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Local ranking scan" };

type Competitor = { place_id: string; name: string; top3: number; found: number; avg_rank: number; self: boolean };


function Delta({ now, before, lowerIsBetter, suffix = "" }: { now: number | null; before: number | null | undefined; lowerIsBetter?: boolean; suffix?: string }) {
  if (now === null || before === null || before === undefined) return null;
  const d = Math.round((now - before) * 10) / 10;
  if (!d) return <span className="text-xs text-muted">same as last scan</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  return (
    <span className={`text-xs font-semibold ${good ? "text-green-d" : "text-red-700"}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d)}
      {suffix} vs last scan
    </span>
  );
}

/** One Local Falcon scan in depth: the map, scan history for the keyword, where they rank across the grid, and who shows up instead. */
export default async function ScanPage({ params }: PageProps<"/clients/[id]/local/[key]">) {
  await requireStaff();
  const { id, key } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[A-Za-z0-9_-]{4,80}$/.test(key)) notFound();
  const db = await createClient();
  const [{ data: client }, { data: scan }] = await Promise.all([
    db.from("clients").select("id, name, white_label").eq("id", id).maybeSingle(),
    db.from("lf_scans").select("*").eq("report_key", key).maybeSingle(),
  ]);
  if (!client || !scan) notFound();
  const { data: loc } = await db.from("lf_locations").select("name, address, client_id").eq("place_id", scan.place_id).maybeSingle();
  if (!loc || loc.client_id !== client.id) notFound();

  const { data: history } = await db
    .from("lf_scans")
    .select("report_key, scanned_at, solv, atrp")
    .eq("place_id", scan.place_id)
    .eq("platform", scan.platform)
    .ilike("keyword", scan.keyword.replace(/[%_\\]/g, (c: string) => `\\${c}`))
    .order("scanned_at");
  const scans = history ?? [];
  const idx = scans.findIndex((s) => s.report_key === scan.report_key);
  const prev = idx > 0 ? scans[idx - 1] : null;
  const { data: prevFull } = prev ? await db.from("lf_scans").select("arp, atrp, solv, found_in, points").eq("report_key", prev.report_key).maybeSingle() : { data: null };

  const grid = (scan.grid as GridPoint[] | null) ?? [];
  const competitors = (scan.competitors as Competitor[] | null) ?? [];
  const total = grid.length || scan.points || 0;
  const counts = bucketCounts(grid);
  const coverage = total ? Math.round(((scan.found_in ?? grid.filter((g) => g.rank !== null).length) / total) * 100) : null;
  const prevCoverage = prevFull?.points ? Math.round(((prevFull.found_in ?? 0) / prevFull.points) * 100) : null;
  const n = (v: number | string | null) => (v === null ? null : Number(v));
  const platform = PLATFORM_LABEL[scan.platform] ?? scan.platform;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div>
        <Link href={`/clients/${client.id}#local-rankings`} className="text-sm text-muted hover:text-ink">
          ← {client.name}
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold">
          &ldquo;{scan.keyword}&rdquo; {client.white_label && <WhiteLabelBadge />}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {loc.name}
          {loc.address ? `, ${loc.address}` : ""} · {platform} · {scan.grid_size ? `${scan.grid_size}x${scan.grid_size} grid` : "grid"}
          {scan.radius ? ` over ${scan.radius} ${scan.measurement ?? "mi"}` : ""} · scanned {fmtDate(scan.scanned_at)}
        </p>
      </div>

      {scans.length > 1 && (
        <nav className="card overflow-x-auto p-3" aria-label="Scans of this keyword">
          <ol className="flex min-w-max items-end gap-1">
            {[...scans].reverse().map((s) => {
              const on = s.report_key === scan.report_key;
              return (
                <li key={s.report_key}>
                  <Link
                    href={`/clients/${client.id}/local/${s.report_key}`}
                    aria-current={on ? "page" : undefined}
                    className={`flex w-20 flex-col items-center rounded-lg px-2 py-1.5 text-center ${on ? "bg-ink text-white" : "hover:bg-bg"}`}
                  >
                    <span className="text-[11px]">{new Date(s.scanned_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" })}</span>
                    <span className="font-display text-sm font-bold">{Math.round(Number(s.solv ?? 0))}%</span>
                  </Link>
                </li>
              );
            })}
          </ol>
          <p className="mt-1 px-2 text-[11px] text-muted">Share of local voice for each scan of this keyword, newest first. Click a date to open that scan.</p>
        </nav>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <section className="card min-w-0 self-start overflow-hidden">
          {scan.image ? (
            <a href={scan.public_url ?? scan.image} target="_blank" rel="noreferrer" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={scan.image} alt={`Map of rankings for "${scan.keyword}" across the grid`} className="aspect-square w-full object-cover" />
            </a>
          ) : (
            <p className="p-6 text-sm text-muted">No map image for this scan.</p>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs">
            {BUCKETS.map((b) => (
              <span key={b.key} className="flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-full" style={{ background: b.color }} />
                {b.label}
              </span>
            ))}
            <span className="ml-auto text-muted">Each circle is a Google search made from that spot. The number is where the business ranked.</span>
          </div>
        </section>

        <div className="space-y-6">
          <section className="card p-4">
            <h2 className="mb-3 font-semibold">How they rank across the area</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-bg p-3" title="Share of Local Voice: the percent of grid points where they're in the top 3">
                <p className="text-xs font-semibold tracking-wide text-muted uppercase">Top 3 share (SoLV)</p>
                <p className="font-display text-2xl font-bold">{Math.round(Number(scan.solv ?? 0) * 10) / 10}%</p>
                <Delta now={n(scan.solv)} before={n(prevFull?.solv ?? null)} suffix=" pts" />
              </div>
              <div className="rounded-lg bg-bg p-3" title="The percent of grid points where they show up anywhere in the top 20">
                <p className="text-xs font-semibold tracking-wide text-muted uppercase">Coverage</p>
                <p className="font-display text-2xl font-bold">{coverage === null ? "none" : `${coverage}%`}</p>
                <Delta now={coverage} before={prevCoverage} suffix=" pts" />
              </div>
              <div className="rounded-lg bg-bg p-3" title="Average rank across every grid point; not found counts as 21. Lower is better.">
                <p className="text-xs font-semibold tracking-wide text-muted uppercase">Avg. rank, whole area (ATRP)</p>
                <p className="font-display text-2xl font-bold">{scan.atrp ?? "none"}</p>
                <Delta now={n(scan.atrp)} before={n(prevFull?.atrp ?? null)} lowerIsBetter />
              </div>
              <div className="rounded-lg bg-bg p-3" title="Average rank only where they show up in the top 20. Lower is better.">
                <p className="text-xs font-semibold tracking-wide text-muted uppercase">Avg. rank where found (ARP)</p>
                <p className="font-display text-2xl font-bold">{scan.arp ?? "none"}</p>
                <Delta now={n(scan.arp)} before={n(prevFull?.arp ?? null)} lowerIsBetter />
              </div>
            </div>

            {grid.length > 0 && (
              <div className="mt-4">
                <p className="mb-1.5 text-xs font-semibold tracking-wide text-muted uppercase">Grid points by rank ({total})</p>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={counts.map((c) => `${c.label}: ${c.n}`).join(", ")}>
                  {counts.filter((c) => c.n).map((c) => (
                    <span key={c.key} style={{ width: `${(c.n / total) * 100}%`, background: c.color }} />
                  ))}
                </div>
                <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  {counts.map((c) => (
                    <li key={c.key} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />
                        {c.label}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {c.n} <span className="font-normal text-muted">({Math.round((c.n / total) * 100)}%)</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!grid.length && <p className="mt-4 text-xs text-muted">Point-by-point details arrive with the next sync.</p>}
          </section>

          {competitors.length > 0 && (
            <section className="card">
              <header className="border-b border-line px-4 py-3">
                <h2 className="font-semibold">Who shows up in this area</h2>
                <p className="text-xs text-muted">
                  Businesses ranked most often across the {total} searches{scan.unique_competitors ? `, out of ${scan.unique_competitors} that appeared` : ""}.
                </p>
              </header>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-semibold tracking-wide text-muted uppercase">
                    <th className="px-4 py-2">Business</th>
                    <th className="whitespace-nowrap px-2 py-2 text-right" title="Grid points where they're in the top 3">Top 3</th>
                    <th className="px-2 py-2 text-right" title="Grid points where they show up in the top 20">Found</th>
                    <th className="px-4 py-2 text-right" title="Average rank where they show up">Avg.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {competitors.map((c, i) => (
                    <tr key={c.place_id} className={c.self ? "bg-green/10 font-semibold" : ""}>
                      <td className="px-4 py-2">
                        <span className="mr-1.5 text-xs text-muted">{i + 1}.</span>
                        {c.name}
                        {c.self && <span className="ml-1.5 rounded bg-green-d px-1.5 py-0.5 text-[10px] font-semibold text-white uppercase">Client</span>}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.top3}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{c.found}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{c.avg_rank}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!competitors.some((c) => c.self) && <p className="border-t border-line px-4 py-2 text-xs text-muted">{loc.name} isn&apos;t among the most visible businesses for this search yet.</p>}
            </section>
          )}

          <section className="card space-y-2 p-4 text-sm">
            <h2 className="font-semibold">What am I looking at?</h2>
            <p className="text-muted">
              Local Falcon runs the same Google Maps search from {total || "many"} spots laid out in a grid around the business, like customers searching from different parts of
              town. Each circle on the map is one of those searches, and the number is where the business ranked from that spot.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>
                <b className="text-ink">Top 3 share (SoLV)</b> is the most important number: Google shows only 3 businesses in the map pack, so this is how much of the area sees them
                without scrolling.
              </li>
              <li>
                <b className="text-ink">Coverage</b> is how much of the area they show up in at all (top 20).
              </li>
              <li>
                <b className="text-ink">ATRP</b> averages the rank over every spot (not found counts as 21); <b className="text-ink">ARP</b> averages only where they show up. Lower
                is better for both.
              </li>
              <li>Rankings usually drop toward the edges of the grid. Growth shows up as green spreading outward from the business over time.</li>
            </ul>
            <p className="flex flex-wrap gap-3 pt-1">
              {scan.public_url && (
                <a href={scan.public_url} target="_blank" rel="noreferrer" className="text-green-d hover:underline">
                  Open in Local Falcon
                </a>
              )}
              <Link href={`/clients/${client.id}/growth`} className="text-green-d hover:underline">
                Trend on Growth charts
              </Link>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
