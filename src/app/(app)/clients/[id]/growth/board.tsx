"use client";

import { useMemo, useState } from "react";
import type { GrowthData } from "@/lib/growth";
import { fmtNum, fmtWeek, LineChart, SERIES_COLORS, Spark, type Series } from "./charts";
import { renderImage } from "./export";

const RANGES = [
  ["3m", "3 months", 13],
  ["6m", "6 months", 26],
  ["12m", "12 months", 52],
  ["all", "All", 9999],
] as const;
type RangeKey = (typeof RANGES)[number][0];

const pct = (n: number) => `${n > 0 ? "+" : ""}${Math.round(n)}%`;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Percent change of the last 4 weeks vs the first 4 weeks shown (null when it started at zero). */
function change(vals: number[]): number | null {
  if (vals.length < 2) return null;
  const n = Math.min(4, Math.floor(vals.length / 2) || 1);
  const a = avg(vals.slice(0, n));
  const b = avg(vals.slice(-n));
  return a > 0 ? ((b - a) / a) * 100 : null;
}

/** Each series as percent change from its own first weeks, so different scales share one axis. */
function indexed(key: string, label: string, color: string, rows: { week: string; v: number }[]): Series | null {
  const n = Math.min(4, rows.length);
  const base = avg(rows.slice(0, n).map((r) => r.v));
  if (!rows.length || base <= 0) return null;
  return { key, label, color, points: rows.map((r) => ({ week: r.week, y: (r.v / base - 1) * 100 })) };
}

function Tile({ label, value, sub, good }: { label: string; value: string; sub: string; good?: boolean | null }) {
  return (
    <div className="rounded-lg bg-bg p-3">
      <p className="truncate text-xs font-semibold tracking-wide text-muted uppercase">{label}</p>
      <p className={`font-display text-2xl font-bold ${good === true ? "text-green-d" : good === false ? "text-red-700" : ""}`}>{value}</p>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}

type ChartKey = "overall" | "ai" | "clicks" | "impressions" | "maps" | "local";

export function GrowthBoard({ data, clientName, industry, whiteLabel }: { data: GrowthData; clientName: string; industry: string | null; whiteLabel: boolean }) {
  const [range, setRange] = useState<RangeKey>("6m");
  const weeksBack = RANGES.find((r) => r[0] === range)![2];
  // Counted back from the latest week we have, so the range never starts in the future of the data.
  const latest = [...data.ai, ...data.google, ...data.maps].reduce((m, r) => (r.week > m ? r.week : m), "");
  const cutoff = useMemo(() => (latest ? new Date(Date.parse(`${latest}T12:00:00Z`) - (weeksBack - 1) * 7 * 86400000).toISOString().slice(0, 10) : ""), [latest, weeksBack]);
  const inRange = <T extends { week: string }>(xs: T[]) => xs.filter((x) => x.week >= cutoff);

  const ai = inRange(data.ai);
  const google = inRange(data.google);
  const maps = inRange(data.maps);
  const [localKey, setLocalKey] = useState(data.local[0]?.key ?? "");
  const localSel = data.local.find((l) => l.key === localKey) ?? data.local[0];
  const localPts = localSel ? inRange(localSel.points) : [];
  const platformName = (p: string) => ({ google: "Google Maps", apple: "Apple Maps", gaio: "AI Overviews", aimode: "AI Mode", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok" })[p] ?? p;

  const overall = [
    indexed("ai", "AI answers", SERIES_COLORS.ai, ai.map((r) => ({ week: r.week, v: r.appearances }))),
    indexed("google", "Google Search", SERIES_COLORS.google, google.map((r) => ({ week: r.week, v: r.impressions }))),
    indexed("maps", "Google Maps", SERIES_COLORS.maps, maps.map((r) => ({ week: r.week, v: r.views }))),
  ].filter((s): s is Series => !!s);
  const startedAtZero = [ai.length && !overall.some((s) => s.key === "ai") ? "AI answers" : null, google.length && !overall.some((s) => s.key === "google") ? "Google Search" : null].filter(Boolean);

  const charts: Record<ChartKey, { title: string; series: Series[]; yFormat: (n: number) => string; baseline?: number; source: string } | null> = {
    overall: overall.length
      ? { title: "Overall visibility", series: overall, yFormat: pct, baseline: 0, source: "Change vs the first 4 weeks shown. AI: ProRankTracker. Google: Search Console and Business Profile." }
      : null,
    ai: ai.length
      ? { title: "AI visibility", series: [{ key: "ai", label: "AI visibility", color: SERIES_COLORS.ai, points: ai.map((r) => ({ week: r.week, y: r.visibility })) }], yFormat: (n) => `${Math.round(n)}%`, source: "Share of tracked AI searches that name the business. ProRankTracker, weekly." }
      : null,
    clicks: google.length
      ? { title: "Clicks from Google Search", series: [{ key: "clicks", label: "Clicks", color: SERIES_COLORS.google, points: google.map((r) => ({ week: r.week, y: r.clicks })) }], yFormat: fmtNum, source: "Google Search Console, weekly totals." }
      : null,
    impressions: google.length
      ? { title: "Times seen on Google Search", series: [{ key: "impr", label: "Impressions", color: SERIES_COLORS.google, points: google.map((r) => ({ week: r.week, y: r.impressions })) }], yFormat: fmtNum, source: "Google Search Console, weekly totals." }
      : null,
    maps: maps.length
      ? {
          title: "Google Maps: calls, website visits and directions",
          series: [{ key: "maps", label: "Customer actions", color: SERIES_COLORS.maps, points: maps.map((r) => ({ week: r.week, y: r.actions })) }],
          yFormat: fmtNum,
          source: "Google Business Profile, weekly totals.",
        }
      : null,
    local:
      localSel && localPts.length
        ? {
            title: `Map visibility for "${localSel.keyword}"`,
            series: [{ key: "solv", label: "Share of local voice", color: SERIES_COLORS.maps, points: localPts.map((p) => ({ week: p.week, y: p.solv })) }],
            yFormat: (n: number) => `${Math.round(n)}%`,
            source: `Share of local voice: how often the business is in the top 3 across a ${platformName(localSel.platform)} rank grid. Local Falcon scans.`,
          }
        : null,
  };

  const aiFirst = ai[0];
  const aiLast = ai[ai.length - 1];
  const tiles: { label: string; value: string; sub: string; good?: boolean | null }[] = [];
  if (aiFirst && aiLast) {
    const d = aiLast.visibility - aiFirst.visibility;
    tiles.push({ label: "AI visibility", value: `${aiLast.visibility}%`, sub: ai.length > 1 ? `${d >= 0 ? "+" : ""}${d} pts since ${fmtWeek(aiFirst.week)}` : `week of ${fmtWeek(aiLast.week)}`, good: ai.length > 1 ? d > 0 || (d < 0 ? false : null) : null });
    const c = change(ai.map((r) => r.appearances));
    if (c !== null) tiles.push({ label: "AI answers", value: pct(c), sub: "times named, last 4 wks vs first 4", good: c > 0 ? true : c < 0 ? false : null });
  }
  const ci = change(google.map((r) => r.impressions));
  if (ci !== null) tiles.push({ label: "Google impressions", value: pct(ci), sub: "last 4 wks vs first 4", good: ci > 0 ? true : ci < 0 ? false : null });
  const cc = change(google.map((r) => r.clicks));
  if (cc !== null) tiles.push({ label: "Google clicks", value: pct(cc), sub: "last 4 wks vs first 4", good: cc > 0 ? true : cc < 0 ? false : null });
  if (localPts.length > 1) {
    const d = Math.round(localPts[localPts.length - 1].solv - localPts[0].solv);
    tiles.push({ label: "Map visibility", value: `${Math.round(localPts[localPts.length - 1].solv)}%`, sub: `${d >= 0 ? "+" : ""}${d} pts SoLV, "${localSel!.keyword}"`, good: d > 0 ? true : d < 0 ? false : null });
  }
  const cm = change(maps.map((r) => r.actions));
  if (cm !== null) tiles.push({ label: "Maps actions", value: pct(cm), sub: "calls, clicks, directions", good: cm > 0 ? true : cm < 0 ? false : null });

  // Prompts: each prompt's weekly visibility in range, biggest gains first.
  const prompts = useMemo(
    () =>
      data.prompts
        .map((p) => {
          const pts = p.points.filter((q) => q.week >= cutoff);
          const first = pts[0]?.visibility ?? 0;
          const last = pts[pts.length - 1]?.visibility ?? 0;
          return { prompt: p.prompt, pts, first, last, delta: last - first };
        })
        .filter((p) => p.pts.length)
        .sort((a, b) => b.delta - a.delta || b.last - a.last),
    [data.prompts, cutoff],
  );
  const [allPrompts, setAllPrompts] = useState(false);

  const nothing = !data.ai.length && !data.google.length && !data.maps.length && !data.local.length;
  if (nothing) {
    return (
      <p className="card p-6 text-sm text-muted">
        No history for this client yet. Growth charts fill in from the weekly AI tracking (set the tracked domain), Search Console and Google Business Profile.
      </p>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="Time range">
          {RANGES.map(([k, label]) => (
            <button key={k} onClick={() => setRange(k)} aria-pressed={range === k} className={`rounded-md px-3 py-1.5 text-sm font-medium ${range === k ? "bg-ink text-white" : "text-muted hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">Weekly, complete weeks only. Hover a chart for the numbers.</p>
      </div>

      {tiles.length > 0 && <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{tiles.map((t) => <Tile key={t.label} {...t} />)}</div>}

      {charts.overall && (
        <section className="card min-w-0 overflow-hidden p-4" data-chart="overall">
          <h2 className="font-semibold">Overall visibility</h2>
          <p className="mb-3 text-sm text-muted">How often the business is seen in AI answers, Google Search and Google Maps, as a change from the first 4 weeks shown. Above the line means growth.</p>
          <LineChart series={charts.overall.series} yFormat={pct} baseline={0} zero label="Overall visibility, percent change by week" height={280} />
          {startedAtZero.length > 0 && <p className="mt-2 text-xs text-muted">{startedAtZero.join(" and ")} started at zero in this range, so {startedAtZero.length > 1 ? "they aren't" : "it isn't"} shown as a percent change. See the charts below.</p>}
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {charts.ai && (
          <section className="card min-w-0 overflow-hidden p-4" data-chart="ai">
            <h2 className="font-semibold">AI visibility</h2>
            <p className="mb-3 text-sm text-muted">Share of tracked AI searches that name the business (ChatGPT, Gemini, AI Overviews, AI Mode).</p>
            <LineChart series={charts.ai.series} yFormat={charts.ai.yFormat} label="AI visibility by week" />
          </section>
        )}
        {charts.clicks && (
          <section className="card min-w-0 overflow-hidden p-4" data-chart="clicks">
            <h2 className="font-semibold">Google Search clicks</h2>
            <p className="mb-3 text-sm text-muted">Visits from Google Search each week.</p>
            <LineChart series={charts.clicks.series} label="Google Search clicks by week" />
          </section>
        )}
        {charts.impressions && (
          <section className="card min-w-0 overflow-hidden p-4" data-chart="impressions">
            <h2 className="font-semibold">Google Search impressions</h2>
            <p className="mb-3 text-sm text-muted">Times the site showed up in Google results each week.</p>
            <LineChart series={charts.impressions.series} label="Google Search impressions by week" />
          </section>
        )}
        {charts.maps && (
          <section className="card min-w-0 overflow-hidden p-4" data-chart="maps">
            <h2 className="font-semibold">Google Maps actions</h2>
            <p className="mb-3 text-sm text-muted">Calls, website visits and direction requests from the Business Profile each week.</p>
            <LineChart series={charts.maps.series} label="Google Maps actions by week" />
          </section>
        )}
      </div>

      {data.local.length > 0 && (
        <section className="card min-w-0 overflow-hidden p-4" data-chart="local">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Local map rankings</h2>
              <p className="text-sm text-muted">Share of local voice from Local Falcon grids: how often the business is in the top 3 across the area. The last scan of each week.</p>
            </div>
            <select value={localSel?.key} onChange={(e) => setLocalKey(e.target.value)} className="field w-auto max-w-xs py-1.5 text-sm" aria-label="Keyword">
              {data.local.map((l) => (
                <option key={l.key} value={l.key}>
                  {l.keyword} ({platformName(l.platform)})
                </option>
              ))}
            </select>
          </div>
          {charts.local ? (
            <LineChart series={charts.local.series} yFormat={charts.local.yFormat} label={`Share of local voice by week for ${localSel?.keyword}`} />
          ) : (
            <p className="py-6 text-center text-sm text-muted">No scans for this keyword in this range.</p>
          )}
        </section>
      )}

      {prompts.length > 0 && (
        <section className="card" data-chart="prompts">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="font-semibold">AI prompts over time</h2>
            <span className="text-xs text-muted">Visibility per prompt, first week shown to latest. Biggest gains first.</span>
          </header>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold tracking-wide text-muted uppercase">
                  <th className="px-4 py-2.5">Prompt</th>
                  <th className="px-4 py-2.5">Trend</th>
                  <th className="px-4 py-2.5 text-right">First</th>
                  <th className="px-4 py-2.5 text-right">Latest</th>
                  <th className="px-4 py-2.5 text-right">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(allPrompts ? prompts : prompts.slice(0, 15)).map((p) => (
                  <tr key={p.prompt}>
                    <td className="px-4 py-2">{p.prompt}</td>
                    <td className="px-4 py-2">
                      <Spark points={p.pts.map((q) => ({ week: q.week, y: q.visibility }))} color={SERIES_COLORS.ai} />
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted">{p.first}%</td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums">{p.last}%</td>
                    <td className={`px-4 py-2 text-right font-semibold tabular-nums ${p.delta > 0 ? "text-green-d" : p.delta < 0 ? "text-red-700" : "text-muted"}`}>
                      {p.pts.length < 2 ? "" : p.delta === 0 ? "same" : `${p.delta > 0 ? "▲" : "▼"} ${Math.abs(p.delta)} pts`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {prompts.length > 15 && (
            <button className="w-full border-t border-line px-4 py-2 text-sm text-green-d hover:underline" onClick={() => setAllPrompts(!allPrompts)}>
              {allPrompts ? "Show fewer" : `Show all ${prompts.length} prompts`}
            </button>
          )}
        </section>
      )}

      <ImageMaker charts={charts} clientName={clientName} industry={industry} whiteLabel={whiteLabel} rangeLabel={RANGES.find((r) => r[0] === range)![1]} tiles={tiles} />
    </div>
  );
}

function ImageMaker({
  charts,
  clientName,
  industry,
  whiteLabel,
  rangeLabel,
  tiles,
}: {
  charts: Record<ChartKey, { title: string; series: Series[]; yFormat: (n: number) => string; baseline?: number; source: string } | null>;
  clientName: string;
  industry: string | null;
  whiteLabel: boolean;
  rangeLabel: string;
  tiles: { label: string; value: string }[];
}) {
  const available = (Object.keys(charts) as ChartKey[]).filter((k) => charts[k]);
  const [which, setWhich] = useState<ChartKey>(available[0] ?? "overall");
  const [showName, setShowName] = useState(false);
  const [hideNumbers, setHideNumbers] = useState(true);
  const [size, setSize] = useState<"wide" | "square">("wide");
  const [headline, setHeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (whiteLabel) {
    return (
      <section className="card p-4">
        <h2 className="font-semibold">Marketing image</h2>
        <p className="mt-1 text-sm text-muted">Not available for white-label clients: they&apos;re never used in our marketing or as case studies, even without their name.</p>
      </section>
    );
  }
  if (!available.length) return null;
  const c = charts[which] ?? charts[available[0]]!;
  const who = showName ? clientName : industry ? `A ${industry.toLowerCase()} client` : "A Yroc client";
  const best = tiles.find((t) => t.value.startsWith("+"));
  const suggested =
    which === "overall" && best
      ? `${best.label} ${best.value} in ${rangeLabel.toLowerCase()}`
      : which === "ai" && tiles[0]?.label === "AI visibility"
        ? `AI visibility now ${tiles[0].value}`
        : `${c.title}, ${rangeLabel.toLowerCase()}`;

  const download = async () => {
    setBusy(true);
    setErr(null);
    try {
      const blob = await renderImage({
        series: c.series,
        headline: headline.trim() || suggested,
        subtitle: `${who}. ${c.title}, week by week.`,
        source: c.source,
        yFormat: c.yFormat,
        baseline: c.baseline,
        hideNumbers: hideNumbers && which !== "overall" && which !== "ai",
        size,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${(showName ? clientName : "client").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${which}-${size}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-4" data-image-maker>
      <h2 className="font-semibold">Marketing image</h2>
      <p className="mb-4 text-sm text-muted">A branded picture of one chart for posts and decks. The client&apos;s name is left off unless you choose to show it (only with their OK).</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div>
          <label className="label" htmlFor="img_chart">
            Chart
          </label>
          <select id="img_chart" value={which} onChange={(e) => setWhich(e.target.value as ChartKey)} className="field">
            {available.map((k) => (
              <option key={k} value={k}>
                {charts[k]!.title}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="img_size">
            Size
          </label>
          <select id="img_size" value={size} onChange={(e) => setSize(e.target.value as "wide" | "square")} className="field">
            <option value="wide">Wide 1200 x 675 (LinkedIn, Facebook, X)</option>
            <option value="square">Square 1200 x 1200 (Instagram)</option>
          </select>
        </div>
        <div className="md:col-span-2">
          <label className="label" htmlFor="img_headline">
            Headline
          </label>
          <input id="img_headline" value={headline} onChange={(e) => setHeadline(e.target.value.replace(/\u2014/g, ","))} placeholder={suggested} className="field" />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={showName} onChange={(e) => setShowName(e.target.checked)} /> Show the client&apos;s name
        </label>
        {which !== "overall" && which !== "ai" && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={hideNumbers} onChange={(e) => setHideNumbers(e.target.checked)} /> Hide the axis numbers (show the shape only)
          </label>
        )}
        <span className="text-xs text-muted">Shown as: {who}</span>
        <button className="btn-green ml-auto" disabled={busy} onClick={download}>
          {busy ? "Making..." : "Download image"}
        </button>
      </div>
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
    </section>
  );
}
