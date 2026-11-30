"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Line charts for the Growth page: thin 2px lines, one y-axis, recessive grid, direct labels at the line
 * ends plus a legend for 2+ series, crosshair tooltip on hover, and a table view for every chart.
 * Colors are validated for color-blind separation (green, blue, pink on white).
 */

export type Point = { week: string; y: number | null };
export type Series = { key: string; label: string; color: string; points: Point[]; dash?: boolean };

export const SERIES_COLORS = { ai: "#3F8F1C", google: "#1F6FC5", maps: "#D4559A" } as const;

export const fmtWeek = (w: string, long = false) =>
  new Date(`${w}T12:00:00Z`).toLocaleDateString("en-US", long ? { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" });
export const fmtNum = (n: number) => (Math.abs(n) >= 10000 ? `${(n / 1000).toFixed(Math.abs(n) >= 100000 ? 0 : 1)}k` : Math.round(n).toLocaleString("en-US"));

/** Shared geometry for the SVG chart and the canvas image: the y range, its ticks, and x positions by week. */
export function layout(series: Series[], opts: { zero?: boolean }) {
  const weeks = [...new Set(series.flatMap((s) => s.points.map((p) => p.week)))].sort();
  const ys = series.flatMap((s) => s.points.map((p) => p.y)).filter((y): y is number => y !== null && Number.isFinite(y));
  let lo = Math.min(...ys, opts.zero ? 0 : Infinity);
  let hi = Math.max(...ys, opts.zero ? 0 : -Infinity);
  if (!ys.length) {
    lo = 0;
    hi = 1;
  }
  if (lo === hi) hi = lo + 1;
  // Nice ticks: 4 or 5 steps of 1, 2, 2.5 or 5 x 10^n.
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) ?? 10) * mag;
  const y0 = Math.floor(lo / step) * step;
  const y1 = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = y0; v <= y1 + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { weeks, y0, y1, ticks };
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

export function LineChart({
  series,
  yFormat = fmtNum,
  zero = true,
  baseline,
  height = 240,
  label,
}: {
  series: Series[];
  yFormat?: (n: number) => string;
  zero?: boolean;
  baseline?: number; // a value to draw as the reference line (0 for percent change)
  height?: number;
  label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const { weeks, y0, y1, ticks } = layout(series, { zero });
  const multi = series.length > 1;
  const pad = { l: 48, r: multi ? 104 : 16, t: 12, b: 26 };
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const x = (w: string) => pad.l + (weeks.length < 2 ? iw / 2 : (weeks.indexOf(w) / (weeks.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - y0) / (y1 - y0)) * ih;

  const path = (s: Series) => {
    let d = "";
    let pen = false;
    for (const p of s.points) {
      if (p.y === null || !Number.isFinite(p.y)) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(p.week).toFixed(1)},${y(p.y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  // Month ticks along the bottom, thinned to fit.
  const monthTicks = weeks.filter((w, i) => i === 0 || w.slice(5, 7) !== weeks[i - 1].slice(5, 7));
  const every = Math.max(1, Math.ceil((monthTicks.length * 46) / Math.max(iw, 1)));
  const xTicks = monthTicks.filter((_, i) => i % every === 0);

  // Direct labels at the right end, nudged apart so they never overlap.
  const ends = series
    .map((s) => {
      const last = [...s.points].reverse().find((p) => p.y !== null && Number.isFinite(p.y));
      return last ? { s, yy: y(last.y!), v: last.y! } : null;
    })
    .filter((e): e is { s: Series; yy: number; v: number } => !!e)
    .sort((a, b) => a.yy - b.yy);
  for (let i = 1; i < ends.length; i++) if (ends[i].yy - ends[i - 1].yy < 15) ends[i].yy = ends[i - 1].yy + 15;

  const hw = hover !== null ? weeks[hover] : null;
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left - pad.l;
    if (weeks.length === 0) return;
    const i = weeks.length < 2 ? 0 : Math.round((px / iw) * (weeks.length - 1));
    setHover(Math.max(0, Math.min(weeks.length - 1, i)));
  };

  if (!weeks.length) return <p className="py-6 text-center text-sm text-muted">No data for this range yet.</p>;

  return (
    <div ref={ref} className="relative w-full min-w-0">
      {multi && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Legend">
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 rounded-full" style={{ background: s.color }} />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <svg width={width} height={height} role="img" aria-label={label} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-none select-none">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} stroke={t === baseline ? "#9AA6B5" : "#E9EDF2"} strokeWidth={t === baseline ? 1.25 : 1} />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-muted text-[11px] tabular-nums">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {xTicks.map((w) => (
          <text key={w} x={x(w)} y={height - 6} textAnchor="middle" className="fill-muted text-[11px]">
            {new Date(`${w}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" })}
          </text>
        ))}
        {hw && <line x1={x(hw)} x2={x(hw)} y1={pad.t} y2={pad.t + ih} stroke="#9AA6B5" strokeWidth="1" />}
        {series.map((s) => (
          <path key={s.key} d={path(s)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dash ? "6 4" : undefined} />
        ))}
        {series.map((s) =>
          s.points.length === 1 && s.points[0].y !== null ? <circle key={`${s.key}-dot`} cx={x(s.points[0].week)} cy={y(s.points[0].y)} r="4" fill={s.color} /> : null,
        )}
        {hw &&
          series.map((s) => {
            const p = s.points.find((q) => q.week === hw);
            return p && p.y !== null && Number.isFinite(p.y) ? <circle key={`${s.key}-h`} cx={x(hw)} cy={y(p.y)} r="4.5" fill={s.color} stroke="#fff" strokeWidth="2" /> : null;
          })}
        {multi &&
          ends.map((e) => (
            <g key={e.s.key}>
              <circle cx={pad.l + iw + 8} cy={e.yy} r="3.5" fill={e.s.color} />
              <text x={pad.l + iw + 15} y={e.yy} dy="0.32em" className="fill-ink text-[11px] font-semibold">
                {e.s.label}
              </text>
            </g>
          ))}
      </svg>
      {hw && (
        <div
          className="pointer-events-none absolute top-8 z-10 min-w-40 rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg"
          style={x(hw) > width / 2 ? { right: width - x(hw) + 12 } : { left: x(hw) + 12 }}
        >
          <p className="mb-1 font-semibold">Week of {fmtWeek(hw, true)}</p>
          {series.map((s) => {
            const p = s.points.find((q) => q.week === hw);
            return (
              <p key={s.key} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5 text-muted">
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
                  {s.label}
                </span>
                <span className="font-semibold tabular-nums">{p && p.y !== null && Number.isFinite(p.y) ? yFormat(p.y) : "none"}</span>
              </p>
            );
          })}
        </div>
      )}
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted hover:text-ink">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-line">
          <table className="w-full">
            <thead className="sticky top-0 bg-bg">
              <tr className="text-left text-muted">
                <th className="px-3 py-1.5">Week of</th>
                {series.map((s) => (
                  <th key={s.key} className="px-3 py-1.5 text-right">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {[...weeks].reverse().map((w) => (
                <tr key={w}>
                  <td className="px-3 py-1">{fmtWeek(w, true)}</td>
                  {series.map((s) => {
                    const p = s.points.find((q) => q.week === w);
                    return (
                      <td key={s.key} className="px-3 py-1 text-right tabular-nums">
                        {p && p.y !== null && Number.isFinite(p.y) ? yFormat(p.y) : ""}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Tiny trend line for the prompt table. */
export function Spark({ points, color }: { points: Point[]; color: string }) {
  const vals = points.filter((p) => p.y !== null) as { week: string; y: number }[];
  if (vals.length < 2) return <span className="text-xs text-muted">{vals.length ? "1 week" : ""}</span>;
  const w = 120;
  const h = 28;
  const d = vals.map((p, i) => `${i ? "L" : "M"}${((i / (vals.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - (p.y / 100) * (h - 6)).toFixed(1)}`).join("");
  return (
    <svg width={w} height={h} aria-hidden="true">
      <line x1="2" x2={w - 2} y1={h - 3} y2={h - 3} stroke="#E9EDF2" />
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
