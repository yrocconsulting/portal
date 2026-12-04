import type { ClientSnapshot } from "@/lib/client-report";
import { BUCKETS } from "@/lib/localfalcon/buckets";
import { mainResult, money, RESULT_KINDS } from "@/lib/meta/format";
import { PLATFORMS, TRACKED_PLATFORMS } from "@/lib/visibility";
import { reportBody, reportDisplay } from "./report-fonts";

/**
 * The client-facing monthly report. Pure presentation of a published snapshot.
 * Colors come from the client's brand color and logo. brand "none" (white-label clients): no Yroc
 * name or logo anywhere. brand "yroc": a small "Prepared by Yroc Consulting" in the footer.
 */

const n = (v: number) => Math.round(v).toLocaleString("en-US");
const monthName = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
};
const shortMonth = (ym: string, offset = 0) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
};
const platformLabel = (k: string) => PLATFORMS.find(([key]) => key === k)?.[1] ?? (k === "unknown" ? "AI answer" : k);
const host = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
const path = (u: string) => {
  try {
    const p = new URL(u).pathname;
    return p === "/" ? host(u) : p;
  } catch {
    return u;
  }
};
const lines = (t: string | null | undefined) =>
  (t ?? "")
    .split(/\n+/)
    .map((l) => l.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean);

// ---- color: everything derives from the client's brand color ----
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
const mix = (c: string, with_: string, t: number) => {
  const a = hex(c);
  const b = hex(with_);
  return toHex(a.map((v, i) => v + (b[i] - v) * t));
};
const lum = (c: string) => {
  const [r, g, b] = hex(c).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
function palette(snap: ClientSnapshot) {
  const base = snap.color ?? (snap.brand === "yroc" ? "#3F8F1C" : "#3B6EA5");
  // On the dark hero the accent must be light enough to read; on white it must be dark enough.
  let onDark = base;
  while (lum(onDark) < 0.18) onDark = mix(onDark, "#ffffff", 0.15);
  let ink = base;
  while (lum(ink) > 0.12) ink = mix(ink, "#000000", 0.15);
  return { accent: base, onDark, ink, soft: mix(base, "#ffffff", 0.88), wash: mix(base, "#ffffff", 0.94) };
}

function Highlight({ text, mark }: { text: string; mark: string }) {
  // *words* become the accent color.
  const parts = text.split(/(\*[^*]+\*)/g).filter(Boolean);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("*") && p.endsWith("*") ? (
          <span key={i} className={mark}>
            {p.slice(1, -1)}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/** The client's name (and the name without LLC/Inc.) highlighted inside an AI quote. */
function QuoteText({ quote, client }: { quote: string; client: string }) {
  const short = client.replace(/[\s,]+(llc|inc\.?|co\.?|corp\.?|ltd\.?|pllc)$/i, "").trim();
  const names = [...new Set([client, short].filter((x) => x.length > 2))].sort((a, b) => b.length - a.length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${names.map(esc).join("|")})`, "gi");
  return (
    <>
      {quote.split(re).map((p, i) =>
        names.some((nm) => nm.toLowerCase() === p.toLowerCase()) ? (
          <span key={i} className="cr-mk">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function Change({ now, before, lowerIsBetter = false }: { now: number; before: number | null | undefined; lowerIsBetter?: boolean }) {
  if (before === null || before === undefined || before === 0) return null;
  const d = now - before;
  if (Math.abs(d) < 0.05) return <span className="cr-chg">steady</span>;
  const good = lowerIsBetter ? d < 0 : d > 0;
  const pct = !lowerIsBetter ? Math.round((d / before) * 100) : null;
  return (
    <span className={`cr-chg ${good ? "up" : "down"}`}>
      {d > 0 ? "▲" : "▼"}
      {pct !== null ? ` ${Math.abs(pct)}%` : ` ${Math.abs(d).toFixed(1)}`} vs last month
    </span>
  );
}

function ClicksChart({ snap, color }: { snap: ClientSnapshot; color: string }) {
  const g = snap.gsc!;
  const cur = g.daily.filter((d) => d.date.startsWith(snap.month));
  const prev = g.daily.filter((d) => !d.date.startsWith(snap.month));
  if (cur.length < 2) return null;
  const w = 640;
  const h = 180;
  const days = 31;
  const max = Math.max(...g.daily.map((d) => d.clicks), 1);
  const d = (list: { date: string; clicks: number }[]) =>
    list
      .map((x, i) => {
        const px = ((Number(x.date.slice(8, 10)) - 1) / (days - 1)) * w;
        const py = h - 8 - (x.clicks / max) * (h - 24);
        return `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`;
      })
      .join(" ");
  const curPath = d(cur);
  const lastX = ((Number(cur[cur.length - 1].date.slice(8, 10)) - 1) / (days - 1)) * w;
  return (
    <figure className="cr-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Daily Google clicks, this month compared with last month">
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2={w} y1={h - 8 - f * (h - 24)} y2={h - 8 - f * (h - 24)} stroke="#e3e0da" strokeDasharray="3 4" />
        ))}
        {prev.length > 1 && <path d={d(prev)} fill="none" stroke="#9a968f" strokeWidth="2" strokeDasharray="5 5" />}
        <path d={`${curPath} L${lastX.toFixed(1)},${h} L0,${h} Z`} fill={color} opacity="0.12" />
        <path d={curPath} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <figcaption>
        <span>
          <i style={{ background: color }} /> {shortMonth(snap.month)}
        </span>
        {prev.length > 1 && (
          <span>
            <i className="dash" /> {shortMonth(snap.month, -1)}
          </span>
        )}
        <span>Daily clicks from Google Search</span>
      </figcaption>
    </figure>
  );
}

/** AI visibility week by week (up to 6 months), in the client's color. */
function AiTrendChart({ points, color }: { points: { date: string; visibility: number }[]; color: string }) {
  const w = 640;
  const h = 180;
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: number) => h - 8 - (v / 100) * (h - 24);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.visibility).toFixed(1)}`).join(" ");
  const last = points[points.length - 1];
  return (
    <figure className="cr-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`AI visibility by week, from ${points[0].visibility}% to ${last.visibility}%`}>
        {[25, 50, 75].map((v) => (
          <g key={v}>
            <line x1="0" x2={w} y1={y(v)} y2={y(v)} stroke="#e3e0da" strokeDasharray="3 4" />
            <text x="2" y={y(v) - 4} fontSize="11" fill="#9a968f">
              {v}%
            </text>
          </g>
        ))}
        <path d={`${path} L${w},${h} L0,${h} Z`} fill={color} opacity="0.12" />
        <path d={path} fill="none" stroke={color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(points.length - 1)} cy={y(last.visibility)} r="5" fill={color} stroke="#fff" strokeWidth="2" />
      </svg>
      <figcaption>
        <span>
          <i style={{ background: color }} /> AI visibility by week
        </span>
        <span>
          {new Date(`${points[0].date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })} to{" "}
          {new Date(`${last.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
        </span>
      </figcaption>
    </figure>
  );
}

function GridBar({ b }: { b: Record<"top3" | "mid" | "low" | "none", number> }) {
  const total = b.top3 + b.mid + b.low + b.none;
  if (!total) return null;
  return (
    <>
      <div className="gbar" role="img" aria-label={BUCKETS.map((x) => `${x.label}: ${b[x.key]}`).join(", ")}>
        {BUCKETS.filter((x) => b[x.key]).map((x) => (
          <span key={x.key} style={{ width: `${(b[x.key] / total) * 100}%`, background: x.color }} />
        ))}
      </div>
      <div className="gbar-l">
        Top 3 in <b>{b.top3}</b> of {total} spots · found in {total - b.none}
      </div>
    </>
  );
}

/** A short, stable id for a screenshot's full-size view. */
const shotId = (url: string) => {
  let h = 0;
  for (let i = 0; i < url.length; i++) h = (Math.imul(31, h) + url.charCodeAt(i)) | 0;
  return `shot-${(h >>> 0).toString(36)}`;
};

/**
 * Screenshots; click one to see it full size. Plain HTML and CSS (:target), no script, because the copy
 * served on yrocconsulting.com has its scripts removed. Clicking outside the image or Close returns.
 */
function Shots({ items }: { items: NonNullable<ClientSnapshot["media"]> }) {
  if (!items.length) return null;
  return (
    <>
      <div className={`cr-shots ${items.length === 1 ? "one" : ""}`}>
        {items.map((m) => (
          <figure key={m.url}>
            <a href={`#${shotId(m.url)}`} className="zoom" aria-label={`Open ${m.caption ?? "screenshot"} full size`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={m.url} alt={m.caption ?? "Screenshot"} loading="lazy" />
              <span className="zoom-hint">Click to enlarge</span>
            </a>
            {m.caption && <figcaption>{m.caption}</figcaption>}
          </figure>
        ))}
      </div>
      {items.map((m) => (
        <div key={m.url} id={shotId(m.url)} className="shot-lb" role="dialog" aria-label={m.caption ?? "Screenshot"}>
          <a href="#_" className="shot-lb-bg" aria-label="Close" />
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.url} alt={m.caption ?? "Screenshot"} loading="lazy" />
            {m.caption && <figcaption>{m.caption}</figcaption>}
          </figure>
          <a href="#_" className="shot-lb-x">
            Close ✕
          </a>
        </div>
      ))}
    </>
  );
}

const CSS = `
.cr{--bg:#f6f5f3;--surface:#fff;--surface-2:#efedea;--fg:#1a1a1a;--muted:#6c6a66;--line:#e3e0da;--good:#1f9d55;--hero-bg:#161514;--hero-fg:#f5f3f0;--hero-muted:#b9b4ad;--hero-line:#332f2b;
  --disp:var(--font-report-display),"Arial Narrow",sans-serif;--body:var(--font-report-body),system-ui,sans-serif;
  background:var(--bg);color:var(--fg);font-family:var(--body);line-height:1.55;-webkit-font-smoothing:antialiased;min-height:100vh;font-size:15px}
.cr *{box-sizing:border-box}
.cr .wrap{max-width:960px;margin:0 auto;padding-left:18px;padding-right:18px}
.cr h1,.cr h2,.cr h3{font-family:var(--disp);text-wrap:balance;margin:0;line-height:1.02;letter-spacing:.01em;text-transform:uppercase}
.cr p{margin:0}
.cr .eyebrow{font-family:var(--disp);text-transform:uppercase;letter-spacing:.16em;font-weight:600;font-size:.8rem}
.cr .tnum{font-variant-numeric:tabular-nums}
.cr .hero{background:var(--hero-bg);color:var(--hero-fg)}
.cr .hero .wrap{padding-top:46px;padding-bottom:52px}
.cr .hero .eyebrow{color:var(--on-dark);margin-bottom:22px}
.cr .brandrow{display:flex;align-items:center;gap:13px;margin-bottom:30px}
.cr .logo{height:56px;width:auto;max-width:180px;object-fit:contain;display:block;background:#fff;border-radius:10px;padding:6px}
.cr .brandname{font-family:var(--disp);font-weight:700;font-size:1.15rem;letter-spacing:.04em;text-transform:uppercase}
.cr .hero h1{font-size:clamp(2.5rem,7.2vw,4.6rem);font-weight:700}
.cr .hl{color:var(--on-dark)}
.cr .lede{color:var(--hero-muted);font-size:clamp(1.05rem,2.4vw,1.3rem);max-width:none;margin-top:20px;line-height:1.5;white-space:pre-wrap}
.cr .meta{display:flex;flex-wrap:wrap;gap:10px 26px;margin-top:30px;color:var(--hero-muted);font-size:.9rem}
.cr .meta b{color:var(--hero-fg);font-weight:600}
.cr .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:38px}
.cr .kpis.c3{grid-template-columns:repeat(3,1fr)}.cr .kpis.c2,.cr .kpis.c1{grid-template-columns:repeat(4,1fr)}
.cr .kpi{background:rgba(255,255,255,.04);border:1px solid var(--hero-line);border-radius:12px;padding:18px 16px;transition:transform .25s,border-color .25s}
.cr .kpi:hover{transform:translateY(-3px);border-color:var(--on-dark)}
/* Top numbers are always green (good news), whatever the client's brand color: a red brand would read as a drop. */
.cr .kpi .n{font-family:var(--disp);font-weight:700;font-size:clamp(2.1rem,5vw,2.9rem);line-height:1;color:#7ED957}
.cr .kpi .l{color:var(--hero-muted);font-size:.84rem;margin-top:8px;line-height:1.35}
@media(max-width:620px){.cr .kpis,.cr .kpis.c3,.cr .kpis.c2,.cr .kpis.c1{grid-template-columns:repeat(2,1fr)}}
.cr section.band{padding-top:48px;padding-bottom:48px}
.cr section.alt{background:var(--surface-2)}
.cr .sec-head{margin-bottom:8px}.cr .sec-head .eyebrow{color:var(--ink)}
.cr h2.big{font-size:clamp(1.9rem,4.6vw,2.9rem);font-weight:700}
.cr .sec-sub{color:var(--muted);max-width:none;margin-top:12px;font-size:1.02rem}
.cr .sec-sub b{color:var(--fg)}
.cr .card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:22px;transition:transform .25s,box-shadow .25s,border-color .25s}
.cr .card:hover{transform:translateY(-4px);box-shadow:0 16px 36px rgba(0,0,0,.1);border-color:var(--accent)}
.cr .grid2{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:28px}
.cr .grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:16px;margin-top:28px}
@media(max-width:860px){.cr .grid3{grid-template-columns:1fr 1fr}}
@media(max-width:720px){.cr .grid2{grid-template-columns:1fr}}
@media(max-width:560px){.cr .grid3{grid-template-columns:1fr}}
.cr .rcard{display:flex;flex-direction:column;gap:16px}
.cr .q{font-weight:600;font-size:1.12rem;line-height:1.3}
.cr .vis{display:flex;align-items:center;gap:10px}
.cr .vis .pct{font-family:var(--disp);font-weight:700;font-size:2.3rem;color:var(--good);line-height:1}
.cr .vis .vl{font-size:.8rem;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;font-weight:600;line-height:1.2}
.cr .pf{display:flex;flex-direction:column;gap:9px}
.cr .pf .row{display:grid;grid-template-columns:140px 1fr 28px;align-items:center;gap:10px}
.cr .pf .pn{font-size:.88rem;font-weight:500}
.cr .pf .track{height:9px;background:var(--surface-2);border-radius:99px;overflow:hidden}
.cr .pf .fill{display:block;height:100%;background:var(--accent);border-radius:99px}
.cr .pf .pc{font-family:var(--disp);font-weight:700;font-size:1.05rem;text-align:right}
.cr .appd{border-top:1px solid var(--line);padding-top:13px;display:flex;justify-content:space-between;align-items:baseline}
.cr .appd b{font-family:var(--disp);font-size:1.5rem;font-weight:700;color:var(--ink)}
.cr .appd span{color:var(--muted);font-size:.84rem}
.cr .platline{color:var(--muted);font-size:.94rem;margin-top:22px}.cr .platline b{color:var(--fg);font-weight:600}
.cr .quote{display:flex;flex-direction:column;gap:13px}
.cr .ptag{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;font-family:var(--disp);text-transform:uppercase;letter-spacing:.06em;font-weight:600;font-size:.84rem;padding:5px 13px;border-radius:99px;background:var(--surface-2)}
.cr .ptag i{width:9px;height:9px;border-radius:99px;background:var(--accent)}
.cr blockquote{margin:0;font-size:1.06rem;line-height:1.5}
.cr .cr-mk{background:var(--soft);color:var(--ink);font-weight:600;padding:0 4px;border-radius:4px}
.cr .by{color:var(--muted);font-size:.88rem}
.cr .cite{background:var(--hero-bg);color:var(--hero-fg);border-radius:16px;padding:clamp(24px,4vw,38px);margin-top:32px}
.cr .cite .eyebrow{color:var(--on-dark)}
.cr .cite h3{font-size:clamp(1.6rem,4vw,2.3rem);font-weight:700;text-transform:none;letter-spacing:0;margin-top:14px}
.cr .cite .cp{color:var(--hero-muted);max-width:none;margin-top:12px}
.cr .urls{display:flex;flex-direction:column;gap:10px;margin-top:24px}
.cr .u{display:flex;align-items:center;gap:13px;flex-wrap:wrap;background:rgba(255,255,255,.05);border:1px solid var(--hero-line);border-radius:10px;padding:13px 16px;transition:transform .25s,border-color .25s;color:inherit;text-decoration:none}
.cr .u:hover{transform:translateX(5px);border-color:var(--on-dark)}
.cr .u .ck{color:var(--good);font-weight:700}
.cr .u .url{font-family:var(--disp);letter-spacing:.02em;font-weight:600;font-size:1.04rem;word-break:break-word}
.cr .u .tag{margin-left:auto;font-size:.78rem;color:var(--hero-muted);background:rgba(255,255,255,.07);padding:4px 10px;border-radius:99px}
.cr .u .tag.built{color:var(--on-dark)}
.cr .pill{border-top:3px solid var(--accent)}
.cr .pill .pt{display:flex;align-items:center;gap:11px;margin-bottom:12px}
.cr .pill .num{font-family:var(--disp);font-weight:700;font-size:1.1rem;color:#fff;background:var(--accent);width:30px;height:30px;border-radius:8px;display:flex;align-items:center;justify-content:center;flex:0 0 auto}
.cr .pill h3,.cr .dcard h3{font-size:1.28rem;font-weight:700;text-transform:none;letter-spacing:0}
.cr ul.diam,.cr ul.chk,.cr ul.arr{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:9px}
.cr ul.diam li,.cr ul.chk li,.cr ul.arr li{position:relative;padding-left:22px;font-size:.97rem}
.cr ul.diam li::before{content:"";position:absolute;left:3px;top:.55em;width:7px;height:7px;border-radius:2px;background:var(--accent);transform:rotate(45deg)}
.cr ul.chk li::before{content:"\\2713";position:absolute;left:0;color:var(--good);font-weight:700}
.cr ul.arr li::before{content:"\\2192";position:absolute;left:0;color:var(--ink);font-weight:700}
.cr .dcard{border-top:3px solid var(--accent)}.cr .dcard h3{font-size:1.08rem;margin-bottom:12px}
.cr .dcard .lk{display:block;font-family:var(--disp);font-weight:600;letter-spacing:.02em;color:var(--ink);word-break:break-word;text-decoration:none}
.cr .dcard .lk:hover{text-decoration:underline}
.cr ul.diam li .inote{display:block;color:var(--muted);font-size:.88rem;margin-top:4px;white-space:pre-wrap;line-height:1.45}
.cr ul.diam li .ilink{display:block;font-family:var(--disp);font-weight:600;font-size:.86rem;color:var(--ink);text-decoration:none;word-break:break-word;margin-top:3px}.cr ul.diam li .ilink:hover{text-decoration:underline}
.cr .dlist{display:flex;flex-direction:column;gap:16px;margin-top:28px}.cr .dlist .card:hover{transform:none}
.cr .dcard .dn{font-family:var(--disp);font-size:.85rem;font-weight:600;color:var(--muted);margin-left:6px}
.cr ul.chk.dcols{display:block;columns:3 250px;column-gap:32px}.cr ul.chk.dcols.n1{columns:1}.cr ul.chk.dcols.n2{columns:2 250px}.cr ul.chk.dcols li{break-inside:avoid;-webkit-column-break-inside:avoid;margin-bottom:12px}
.cr .wins{display:flex;flex-direction:column;gap:12px;margin-top:24px}
.cr .win{display:flex;gap:14px;align-items:flex-start;font-size:1.12rem;font-weight:500;line-height:1.4}
.cr .win i{flex:0 0 auto;width:28px;height:28px;border-radius:8px;background:var(--soft);color:var(--ink);display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:700}
.cr .gstats{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:26px}
@media(max-width:620px){.cr .gstats{grid-template-columns:1fr}}
.cr .lgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:18px;margin-top:26px}@media(min-width:900px){.cr .lgrid.three{grid-template-columns:repeat(3,1fr)}}@media(max-width:700px){.cr .lgrid{grid-template-columns:1fr}}
.cr .adcamps{margin-top:18px;padding:6px 0;overflow-x:auto}.cr .adcamps:hover{transform:none}.cr .adcamps table{width:100%;border-collapse:collapse;font-size:.92rem}
.cr .adcamps th{text-align:right;font-size:.72rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);padding:10px 18px;font-weight:600}.cr .adcamps th:first-child,.cr .adcamps td:first-child{text-align:left}
.cr .adcamps td{text-align:right;padding:10px 18px;border-top:1px solid var(--line)}
.cr .lcard{overflow:hidden;padding:0}.cr .lcard img{display:block;width:100%;aspect-ratio:1/1;object-fit:cover;background:var(--surface-2)}
.cr .lcard .lb{padding:16px 18px}.cr .lcard .kw{font-weight:700;font-size:1.05rem}.cr .lcard .meta{color:var(--muted);font-size:.8rem;margin-top:2px}
.cr .llegend{display:flex;flex-wrap:wrap;gap:8px 18px;margin-top:14px;font-size:.82rem;color:var(--muted)}.cr .llegend span{display:inline-flex;align-items:center;gap:6px}.cr .llegend i{width:11px;height:11px;border-radius:50%;display:inline-block}
.cr .gbar{display:flex;gap:2px;height:9px;border-radius:9px;overflow:hidden;margin-top:12px}.cr .gbar span{display:block;height:100%}.cr .gbar-l{font-size:.78rem;color:var(--muted);margin-top:6px}
.cr .lcard .nums{display:flex;gap:22px;margin-top:12px}.cr .lcard .nums .n{font-family:var(--disp);font-weight:700;font-size:1.9rem;line-height:1}.cr .lcard .nums .l{color:var(--muted);font-size:.78rem;margin-top:4px}
.cr .gstats.four{grid-template-columns:repeat(4,1fr)}@media(max-width:900px){.cr .gstats.four{grid-template-columns:repeat(2,1fr)}}
.cr .gstat .n{font-family:var(--disp);font-weight:700;font-size:2.4rem;line-height:1}
.cr .gstat .l{color:var(--muted);font-size:.86rem;margin-top:6px}
.cr .cr-chg{display:inline-block;margin-top:8px;font-size:.78rem;font-weight:600;border-radius:99px;padding:2px 9px;background:var(--surface-2);color:var(--muted)}
.cr .cr-chg.up{background:#e3f5ea;color:#17804a}.cr .cr-chg.down{background:#fbe9e9;color:#a1262b}
.cr .cr-chart{margin:22px 0 0}.cr .cr-chart svg{width:100%;height:190px;display:block}
.cr .cr-chart figcaption{display:flex;flex-wrap:wrap;gap:16px;margin-top:8px;color:var(--muted);font-size:.8rem}
.cr .cr-chart figcaption span{display:flex;align-items:center;gap:6px}
.cr .cr-chart figcaption i{display:inline-block;width:20px;height:4px;border-radius:2px}
.cr .cr-chart figcaption i.dash{height:0;border-top:2px dashed #9a968f}
.cr .cr-shots{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:26px}
.cr .cr-shots.one{grid-template-columns:1fr;max-width:840px;margin-left:auto;margin-right:auto}
@media(max-width:720px){.cr .cr-shots{grid-template-columns:1fr}}
.cr .cr-shots figure{margin:0;background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px}
.cr .cr-shots img{display:block;width:100%;height:auto;border-radius:6px}
.cr .cr-shots figcaption{text-align:center;color:var(--muted);font-size:.84rem;margin-top:8px}
.cr .cr-shots a.zoom{display:block;position:relative;cursor:zoom-in}
.cr .cr-shots .zoom-hint{position:absolute;right:8px;bottom:8px;background:rgba(20,20,20,.78);color:#fff;font-size:.74rem;font-weight:600;padding:4px 9px;border-radius:999px;opacity:0;transition:opacity .2s}
.cr .cr-shots a.zoom:hover .zoom-hint,.cr .cr-shots a.zoom:focus-visible .zoom-hint{opacity:1}
@media(hover:none){.cr .cr-shots .zoom-hint{opacity:1}}
.cr .shot-lb{display:none;position:fixed;inset:0;z-index:100;background:rgba(12,12,12,.96);overflow:auto;padding:56px 16px 24px}
.cr .shot-lb:target{display:block}
.cr .shot-lb .shot-lb-bg{position:fixed;inset:0;cursor:zoom-out}
.cr .shot-lb figure{position:relative;margin:0 auto;max-width:1400px;pointer-events:none}
.cr .shot-lb img{display:block;width:auto;max-width:100%;height:auto;margin:0 auto;border-radius:8px;background:#fff;pointer-events:auto}
.cr .shot-lb figcaption{text-align:center;color:#ddd;font-size:.9rem;margin-top:10px}
.cr .shot-lb .shot-lb-x{position:fixed;top:12px;right:16px;z-index:2;color:#fff;background:rgba(255,255,255,.14);padding:7px 14px;border-radius:999px;text-decoration:none;font-weight:600;font-size:.9rem}
.cr .shot-lb .shot-lb-x:hover{background:rgba(255,255,255,.26)}
@media print{.cr .shot-lb,.cr .zoom-hint{display:none!important}}
.cr .prcard{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:12px;padding:22px;margin-top:22px;display:flex;flex-direction:column;gap:13px}
.cr .prtitle{font-size:1.15rem;font-weight:600;line-height:1.35}
.cr .prlink{align-self:flex-start;font-family:var(--disp);text-transform:uppercase;letter-spacing:.05em;font-weight:600;font-size:.9rem;color:#fff;background:var(--accent);padding:10px 18px;border-radius:8px;text-decoration:none}
.cr .opp{background:var(--surface-2);border:1px solid var(--line);border-radius:16px;padding:clamp(22px,4vw,34px)}
.cr .opp .flag{display:inline-flex;align-items:center;gap:8px;background:var(--surface);border:1px solid var(--line);border-radius:99px;padding:6px 14px;font-size:.8rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ink)}
.cr .opp h3{font-size:clamp(1.5rem,3.6vw,2.1rem);font-weight:700;margin-top:16px;text-transform:none;letter-spacing:0}
.cr .opp .box{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:18px;margin-top:20px}
.cr footer{border-top:1px solid var(--line)}
.cr footer .wrap{padding-top:30px;padding-bottom:40px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:14px;color:var(--muted);font-size:.88rem}
.cr footer b{color:var(--fg);font-weight:600}
.cr .preview{background:#fbbf24;color:#451a03;text-align:center;font-weight:600;font-size:.9rem;padding:8px 16px}
@media(prefers-reduced-motion:reduce){.cr .card,.cr .kpi,.cr .u{transition:none}}
@media print{.cr .card:hover,.cr .kpi:hover{transform:none;box-shadow:none}.cr .preview{display:none}}
`;

export function ClientReport({ snap, preview = false }: { snap: ClientSnapshot; preview?: boolean }) {
  const c = palette(snap);
  const ai = snap.ai;
  const g = snap.gsc;
  const b = snap.gbp;
  const local = snap.local ?? [];
  const ads = snap.ads ?? null;
  const adMain = ads ? mainResult(ads.month) : null;
  const media = snap.media ?? [];
  const wins = lines(snap.headline);
  const next = lines(snap.next);
  const quotes = snap.quotes ?? [];
  const cited = snap.cited ?? [];
  const top = (ai?.top ?? []).filter((t) => t.visibility > 0);
  const platformTotals = ai?.platforms ?? {};
  const engines = PLATFORMS.filter(([k]) => (platformTotals[k] ?? 0) > 0).map(([k]) => k);
  const notYet = TRACKED_PLATFORMS.filter((k) => !engines.includes(k));
  const title = snap.title ?? (ai && ai.visibility >= 50 ? `When AI gets asked, *it names ${snap.client}.*` : `${snap.client}: *${shortMonth(snap.month)} results.*`);

  const kpis: { n: string; l: string }[] = [];
  if (ai) {
    kpis.push({ n: `${ai.visibility}%`, l: "AI visibility across the searches we track" });
    kpis.push({ n: n(ai.appearances), l: `Times ${snap.client} appeared in live AI answers` });
    if (engines.length) kpis.push({ n: String(engines.length), l: `AI engines featuring ${snap.client}` });
  }
  // Then the best of whatever else this month has (only good news), up to 4 boxes.
  const add = (k: { n: string; l: string }) => kpis.length < 4 && kpis.push(k);
  if (ads && adMain) {
    add({ n: n(adMain.n), l: `${adMain.label} from Facebook and Instagram ads` });
    add({ n: money(ads.month.spend / adMain.n, ads.currency, true), l: `Cost per ${adMain.one}` });
  }
  const topLocal = [...(snap.local ?? [])].sort((x, y) => y.solv - x.solv)[0];
  if (topLocal) {
    const gain = topLocal.previous ? Math.round(topLocal.solv - topLocal.previous.solv) : 0;
    add({ n: `${Math.round(topLocal.solv)}%`, l: `Top-3 share on Google Maps for \u201c${topLocal.keyword}\u201d` });
    if (gain > 0) add({ n: `+${gain} pts`, l: "More of the map in the top 3 than last month" });
    else if (topLocal.buckets) {
      const t = topLocal.buckets.top3 + topLocal.buckets.mid + topLocal.buckets.low + topLocal.buckets.none;
      if (t) add({ n: `${topLocal.buckets.top3} of ${t}`, l: "Map search spots where you're in the top 3" });
    }
  }
  if (g) add({ n: n(g.month.clicks), l: "Clicks from Google Search" });
  if (b && b.month.calls > 0) add({ n: n(b.month.calls), l: "Calls from Google Maps" });
  if (snap.actions.length) add({ n: String(snap.actions.length), l: "Search growth actions delivered" });
  const tasks = snap.delivered.reduce((a, d) => a + d.items.length, 0);
  if (tasks) add({ n: String(tasks), l: "Ongoing tasks completed this month" });
  if (cited.length) add({ n: String(cited.length), l: `Pages of ${snap.client}'s site cited by AI` });
  if ((snap.pr ?? []).length) add({ n: String((snap.pr ?? []).length), l: `Press release${(snap.pr ?? []).length === 1 ? "" : "s"} published` });
  if (snap.leads !== null && snap.leads !== undefined) add({ n: n(snap.leads), l: "Leads from search" });

  // Deliverables grouped by type, with links.
  const byType = new Map<string, ClientSnapshot["actions"]>();
  for (const a of snap.actions) byType.set(a.type ?? "Delivered", [...(byType.get(a.type ?? "Delivered") ?? []), a]);

  const style = { "--accent": c.accent, "--on-dark": c.onDark, "--ink": c.ink, "--soft": c.soft } as React.CSSProperties;
  return (
    <div className={`cr ${reportBody.variable} ${reportDisplay.variable}`} style={style}>
      <style>{CSS}</style>
      {preview && <div className="preview">Preview: this is what the client will see once you publish.</div>}

      <header className="hero">
        <div className="wrap">
          <div className="brandrow">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {snap.logo && <img className="logo" src={snap.logo} alt={`${snap.client} logo`} />}
            <span className="brandname">{snap.client}</span>
          </div>
          <p className="eyebrow">AI Search Optimization · {monthName(snap.month)}</p>
          <h1>
            <Highlight text={title} mark="hl" />
          </h1>
          {snap.note && <p className="lede">{snap.note}</p>}
          <div className="meta">
            <span>
              Report period: <b>{monthName(snap.month)}</b>
            </span>
            {snap.city && (
              <span>
                Market: <b>{snap.city}</b>
              </span>
            )}
          </div>
          {kpis.length > 0 && (
            <div className={`kpis c${Math.min(kpis.length, 4)}`}>
              {kpis.slice(0, 4).map((k) => (
                <div key={k.l} className="kpi">
                  <div className="n tnum">{k.n}</div>
                  <div className="l">{k.l}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </header>

      {wins.length > 0 && (
        <section className="band">
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">This Month&apos;s Wins</span>
            </div>
            <h2 className="big">What changed for {snap.client}.</h2>
            <div className="wins">
              {wins.map((w, i) => (
                <div key={i} className="win">
                  <i>✓</i>
                  <span>{w}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {ai && (top.length > 0 || quotes.length > 0 || media.some((m) => m.kind === "ai")) && (
        <section className={`band ${wins.length ? "alt" : ""}`}>
          <div className="wrap">
            {top.length > 0 && (
              <>
                <div className="sec-head">
                  <span className="eyebrow">The Headline Win</span>
                </div>
                <h2 className="big">AI is recommending {snap.client}.</h2>
                <p className="sec-sub">
                  For {top.length === 1 ? "this search" : `these ${top.length} searches`}, {snap.client} shows up in <b>{top[top.length - 1].visibility}% or more</b> of the AI
                  results we track. These are the questions customers ask when they&apos;re ready to hire.
                </p>
                <div className="grid2">
                  {top.map((t) => {
                    const rows = Object.entries(t.counts)
                      .filter(([, v]) => v > 0)
                      .sort((a, b) => b[1] - a[1]);
                    const max = Math.max(1, ...rows.map(([, v]) => v));
                    return (
                      <div key={t.prompt} className="card rcard">
                        <div className="q">&ldquo;{t.prompt}&rdquo;</div>
                        <div className="vis">
                          <span className="pct tnum">{t.visibility}%</span>
                          <span className="vl">
                            AI
                            <br />
                            Visibility
                          </span>
                        </div>
                        {rows.length > 0 && (
                          <div className="pf">
                            {rows.map(([k, v]) => (
                              <div key={k} className="row">
                                <span className="pn">{platformLabel(k)}</span>
                                <span className="track">
                                  <span className="fill" style={{ width: `${(v / max) * 100}%` }} />
                                </span>
                                <span className="pc tnum">{v}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="appd">
                          <b className="tnum">{t.appearances}</b>
                          <span>total appearances in AI answers</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {engines.length > 0 && (
                  <p className="platline">
                    Appearing on{" "}
                    {engines.map((k, i) => (
                      <span key={k}>
                        {i > 0 && (i === engines.length - 1 ? (engines.length > 2 ? ", and " : " and ") : ", ")}
                        <b>{platformLabel(k)}</b>
                      </span>
                    ))}
                    .{notYet.length > 0 && ` Next we'll grow into ${notYet.map(platformLabel).join(", ").replace(/, ([^,]*)$/, " and $1")}.`}
                  </p>
                )}
              </>
            )}

            {quotes.length > 0 && (
              <div style={{ marginTop: top.length ? 56 : 0 }}>
                <div className="sec-head">
                  <span className="eyebrow">Straight From The Source</span>
                </div>
                <h2 className="big">Here&apos;s what AI is telling your customers.</h2>
                <p className="sec-sub">Real answers the AI engines gave when asked about your services.</p>
                <div className="grid2">
                  {quotes.map((q, i) => (
                    <div key={i} className="card quote">
                      <span className="ptag">
                        <i />
                        {platformLabel(q.platform)}
                      </span>
                      <blockquote>
                        &ldquo;
                        <QuoteText quote={q.quote} client={snap.client} />
                        &rdquo;
                      </blockquote>
                      {(q.note || q.prompt) && <span className="by">{q.note ?? `Asked: "${q.prompt}"`}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cited.length > 0 && (
              <div className="cite">
                <p className="eyebrow">The Proof It&apos;s Working</p>
                <h3>AI is citing {snap.client}&apos;s pages by name.</h3>
                <p className="cp">When AI recommends a business, it links to the sources it trusts. These are pages on your site that AI pointed customers to.</p>
                <div className="urls">
                  {cited.map((u) => (
                    <a key={u.url} className="u" href={u.url} target="_blank" rel="noreferrer">
                      <span className="ck">✓</span>
                      <span className="url">{path(u.url)}</span>
                      <span className={`tag ${u.built ? "built" : ""}`}>
                        {u.work === "new" ? "New this month · " : u.built ? "Updated this month · " : ""}cited by {u.platforms.map(platformLabel).join(", ")}
                      </span>
                    </a>
                  ))}
                </div>
              </div>
            )}

            <Shots items={media.filter((m) => m.kind === "ai")} />
          </div>
        </section>
      )}

      {ai?.trend && ai.trend.length >= 4 && (
        <section className="band" data-ai-trend>
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">AI Visibility Over Time</span>
            </div>
            <h2 className="big">
              {ai.trend[ai.trend.length - 1].visibility > ai.trend[0].visibility ? `AI names ${snap.client} more and more.` : `How often AI names ${snap.client}.`}
            </h2>
            <p className="sec-sub">
              The share of tracked AI searches that name {snap.client}, week by week: <b>{ai.trend[0].visibility}%</b> at the start of this view,{" "}
              <b>{ai.trend[ai.trend.length - 1].visibility}%</b> now.
            </p>
            <AiTrendChart points={ai.trend} color={c.accent} />
          </div>
        </section>
      )}

      {g && (
        <section className="band">
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Google Search</span>
            </div>
            <h2 className="big">{g.previous && (g.month.clicks > g.previous.clicks || g.month.impressions > g.previous.impressions) ? "More people are finding you on Google." : "How people found you on Google."}</h2>
            {g.partial_days && <p className="sec-sub">Month in progress: compared with the same {g.partial_days} days of last month.</p>}
            <div className="gstats">
              <div className="card gstat">
                <div className="n tnum">{n(g.month.clicks)}</div>
                <div className="l">Clicks from Google</div>
                <Change now={g.month.clicks} before={g.previous?.clicks} />
              </div>
              <div className="card gstat">
                <div className="n tnum">{n(g.month.impressions)}</div>
                <div className="l">Times seen in Google</div>
                <Change now={g.month.impressions} before={g.previous?.impressions} />
              </div>
              {g.month.position > 0 && (
                <div className="card gstat">
                  <div className="n tnum">{g.month.position.toFixed(1)}</div>
                  <div className="l">Average position (lower is better)</div>
                  <Change now={g.month.position} before={g.previous?.position} lowerIsBetter />
                </div>
              )}
            </div>
            <ClicksChart snap={snap} color={c.accent} />
            <Shots items={media.filter((m) => m.kind === "gsc")} />
          </div>
        </section>
      )}

      {b && (
        <section className="band" data-gbp>
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Google Maps &amp; Business Profile</span>
            </div>
            <h2 className="big">
              {b.previous && b.month.calls + b.month.website_clicks + b.month.directions > b.previous.calls + b.previous.website_clicks + b.previous.directions
                ? "More customers are reaching out from Google Maps."
                : "How customers found you on Google Maps."}
            </h2>
            <p className="sec-sub">
              {b.partial_days ? `Month in progress: compared with the same ${b.partial_days} days of last month. ` : ""}
              {b.rating ? `${b.rating.toFixed(1)} stars from ${n(b.reviews)} Google reviews${b.new_reviews ? `, ${n(b.new_reviews)} new this month` : ""}.` : ""}
            </p>
            <div className="gstats four">
              {(
                [
                  ["calls", "Calls from your profile"],
                  ["website_clicks", "Website visits from your profile"],
                  ["directions", "Direction requests"],
                  ["views", "Times your profile was viewed"],
                ] as const
              ).map(([k, label]) => (
                <div key={k} className="card gstat">
                  <div className="n tnum">{n(b.month[k])}</div>
                  <div className="l">{label}</div>
                  <Change now={b.month[k]} before={b.previous?.[k]} />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {ads && (
        <section className="band" data-ads>
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Facebook &amp; Instagram Ads</span>
            </div>
            <h2 className="big">{adMain ? `${n(adMain.n)} ${adMain.label.toLowerCase()} from your ads this month.` : "Your ads this month."}</h2>
            <p className="sec-sub">
              {ads.partial_days ? `Month in progress: compared with the same ${ads.partial_days} days of last month. ` : "Compared with last month. "}
              {ads.month.reach ? `Your ads reached ${n(ads.month.reach)} people.` : ""}
            </p>
            <div className="gstats four">
              <div className="card gstat">
                <div className="n tnum">{money(ads.month.spend, ads.currency)}</div>
                <div className="l">Invested in ads</div>
              </div>
              {RESULT_KINDS.filter(([k]) => ads.month[k] > 0).map(([k, label]) => (
                <div key={k} className="card gstat">
                  <div className="n tnum">{n(ads.month[k])}</div>
                  <div className="l">{label}</div>
                  <Change now={ads.month[k]} before={ads.previous?.[k]} />
                </div>
              ))}
              {adMain && (
                <div className="card gstat">
                  <div className="n tnum">{money(ads.month.spend / adMain.n, ads.currency, true)}</div>
                  <div className="l">Cost per {adMain.one}</div>
                  {ads.previous &&
                    ads.previous[adMain.k] > 0 &&
                    (() => {
                      const d = ads.month.spend / adMain.n - ads.previous.spend / ads.previous[adMain.k];
                      if (Math.abs(d) < 0.005) return <span className="cr-chg">steady</span>;
                      return (
                        <span className={`cr-chg ${d < 0 ? "up" : "down"}`}>
                          {d > 0 ? "▲" : "▼"} {money(Math.abs(d), ads.currency, true)} vs last month
                        </span>
                      );
                    })()}
                </div>
              )}
              <div className="card gstat">
                <div className="n tnum">{n(ads.month.link_clicks)}</div>
                <div className="l">Clicks to your website or offer</div>
                <Change now={ads.month.link_clicks} before={ads.previous?.link_clicks} />
              </div>
              {ads.month.impressions > 0 && (
                <div className="card gstat">
                  <div className="n tnum">{((ads.month.link_clicks / ads.month.impressions) * 100).toFixed(2)}%</div>
                  <div className="l">Of people who saw an ad clicked</div>
                </div>
              )}
            </div>
            {ads.campaigns.length > 0 && (
              <div className="card adcamps">
                <table>
                  <thead>
                    <tr>
                      <th>Campaign</th>
                      <th>Invested</th>
                      <th>Clicks</th>
                      <th>Results</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ads.campaigns.map((c) => (
                      <tr key={c.name}>
                        <td>{c.name}</td>
                        <td className="tnum">{money(c.spend, ads.currency)}</td>
                        <td className="tnum">{n(c.link_clicks)}</td>
                        <td className="tnum">{n(c.results)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {local.length > 0 && (
        <section className="band alt" data-local>
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Local Map Rankings</span>
            </div>
            <h2 className="big">
              {local.some((l) => l.previous && l.solv > l.previous.solv) ? `${snap.client} is showing up across more of the map.` : `Where ${snap.client} shows up on the map.`}
            </h2>
            <p className="sec-sub">
              Each map is the same Google Maps search made from spots all around the business, like customers searching from different parts of town. The number on each circle is
              where {snap.client} ranked from that spot. <b>Share of local voice</b> is the percent of spots where it&apos;s in the top 3, the businesses Google shows first.
            </p>
            <div className="llegend">
              {BUCKETS.map((b) => (
                <span key={b.key}>
                  <i style={{ background: b.color }} />
                  {b.label}
                </span>
              ))}
            </div>
            <div className={`lgrid ${local.length === 3 ? "three" : ""}`}>
              {local.map((l) => (
                <div key={`${l.platform}-${l.keyword}`} className="card lcard">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {(l.image || l.heatmap) && <img src={(l.image || l.heatmap)!} alt={`Map of rankings for "${l.keyword}"`} loading="lazy" referrerPolicy="no-referrer" />}
                  <div className="lb">
                    <div className="kw">&ldquo;{l.keyword}&rdquo;</div>
                    <div className="meta">
                      {l.platform === "google" ? "Google Maps" : l.platform === "apple" ? "Apple Maps" : l.platform}
                      {l.grid ? ` · ${l.grid} grid` : ""} · scanned {new Date(`${l.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
                    </div>
                    {l.buckets && <GridBar b={l.buckets} />}
                    <div className="nums">
                      <div>
                        <div className="n tnum">{Math.round(l.solv)}%</div>
                        <div className="l">Share of local voice</div>
                        {l.previous && Math.round(l.solv - l.previous.solv) !== 0 && (
                          <span className={`cr-chg ${l.solv > l.previous.solv ? "up" : "down"}`}>
                            {l.solv > l.previous.solv ? "▲" : "▼"} {Math.abs(Math.round(l.solv - l.previous.solv))} pts vs last month
                          </span>
                        )}
                      </div>
                      {l.atrp !== null && (
                        <div>
                          <div className="n tnum">{l.atrp.toFixed(1)}</div>
                          <div className="l">Average rank (lower is better)</div>
                          {l.previous && l.previous.atrp !== null && <Change now={l.atrp} before={l.previous.atrp} lowerIsBetter />}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {snap.delivered.length > 0 && (
        <section className="band alt">
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">What We Built</span>
            </div>
            <h2 className="big">The work behind the results.</h2>
            <p className="sec-sub">AI engines recommend businesses they can clearly identify, verify and trust. This month&apos;s work, by area:</p>
            <div className="grid2">
              {snap.delivered.map((d, i) => (
                <div key={d.section} className="card pill">
                  <div className="pt">
                    <span className="num">{i + 1}</span>
                    <h3>{d.section}</h3>
                  </div>
                  <ul className="diam">
                    {d.items.map((it) => (
                      <li key={it.name}>
                        {it.name}
                        {it.count ? ` (${it.count})` : ""}
                        {it.note && <span className="inote">{it.note}</span>}
                        {(it.links ?? []).map((l) => (
                          <a key={l} className="ilink" href={l} target="_blank" rel="noreferrer">
                            {path(l)}
                          </a>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {snap.actions.length > 0 && (
        <section className="band">
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Everything We Shipped</span>
            </div>
            <h2 className="big">The complete deliverables.</h2>
            {/* One full-width card per type, items flowing into columns, so a long list never leaves short cards half empty. */}
            <div className="dlist">
              {[...byType.entries()].map(([type, list]) => (
                <div key={type} className="card dcard">
                  <h3>
                    {type} <span className="dn">{list.length}</span>
                  </h3>
                  <ul className={`chk dcols n${Math.min(list.length, 3)}`}>
                    {list.map((a, i) => (
                      <li key={i}>
                        {a.title}
                        {a.url && (
                          <a className="lk" href={a.url} target="_blank" rel="noreferrer">
                            {path(a.url)}
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {((snap.pr ?? []).length > 0 || media.some((m) => m.kind === "pr")) && (
        <section className="band alt">
          <div className="wrap">
            <div className="sec-head">
              <span className="eyebrow">Off-Site Authority</span>
            </div>
            <h2 className="big">Published and syndicated.</h2>
            <p className="sec-sub">More trusted places that mention {snap.client} means more sources for AI and search to pull from.</p>
            {(snap.pr ?? []).map((p, i) => (
              <div key={i} className="prcard">
                <div className="prtitle">{p.title}</div>
                {p.url && (
                  <a className="prlink" href={p.url} target="_blank" rel="noreferrer">
                    Read the published release →
                  </a>
                )}
              </div>
            ))}
            <Shots items={media.filter((m) => m.kind === "pr")} />
          </div>
        </section>
      )}

      {media.some((m) => m.kind === "other") && (
        <section className="band">
          <div className="wrap">
            <Shots items={media.filter((m) => m.kind === "other")} />
          </div>
        </section>
      )}

      {next.length > 0 && (
        <section className="band">
          <div className="wrap">
            <div className="opp">
              <span className="flag">● &nbsp;Next Month</span>
              <h3>Where we&apos;re going next.</h3>
              <div className="box">
                <ul className="arr">
                  {next.map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>
      )}

      <footer>
        <div className="wrap">
          <div>
            <b>{snap.client}</b> · AI Search Optimization · {monthName(snap.month)}
            {snap.brand === "yroc" && <div>Prepared by Yroc Consulting</div>}
          </div>
          {snap.site && <div>{host(snap.site)}</div>}
        </div>
      </footer>
    </div>
  );
}
