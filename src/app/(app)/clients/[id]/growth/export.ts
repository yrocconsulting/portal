import { fmtWeek, layout, type Series } from "./charts";

/**
 * Draws a branded marketing image (PNG) of one chart on a canvas, using the page's own Inter fonts.
 * Light surface, Yroc logo, headline, the chart with direct labels, and a source line.
 */
export type ImageOptions = {
  series: Series[];
  headline: string;
  subtitle: string;
  source: string;
  yFormat: (n: number) => string;
  baseline?: number;
  hideNumbers: boolean;
  size: "wide" | "square";
};

const INK = "#0B1220";
const MUTED = "#5B6B7F";
const GRID = "#E3E8EF";

function fontFamilies() {
  const root = getComputedStyle(document.documentElement);
  const body = getComputedStyle(document.body).fontFamily || "sans-serif";
  const display = root.getPropertyValue("--font-inter-tight").trim();
  return { body, display: display ? `${display}, ${body}` : body };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderImage(o: ImageOptions): Promise<Blob> {
  const W = 1200;
  const H = o.size === "wide" ? 675 : 1200;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  const f = fontFamilies();
  await Promise.all([document.fonts.load(`700 48px ${f.display}`), document.fonts.load(`500 16px ${f.body}`), document.fonts.load(`700 16px ${f.body}`)]).catch(() => undefined);

  // Background and card.
  ctx.fillStyle = "#F5F7FA";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#7ED957";
  ctx.fillRect(0, 0, W, 8);

  const M = 64;
  let top = 64;
  ctx.fillStyle = INK;
  ctx.font = `700 ${o.size === "wide" ? 44 : 56}px ${f.display}`;
  ctx.textBaseline = "top";
  const lh = o.size === "wide" ? 52 : 66;
  for (const l of wrap(ctx, o.headline, W - M * 2).slice(0, 3)) {
    ctx.fillText(l, M, top);
    top += lh;
  }
  if (o.subtitle) {
    top += 6;
    ctx.fillStyle = MUTED;
    ctx.font = `500 ${o.size === "wide" ? 20 : 24}px ${f.body}`;
    for (const l of wrap(ctx, o.subtitle, W - M * 2).slice(0, 2)) {
      ctx.fillText(l, M, top);
      top += o.size === "wide" ? 28 : 32;
    }
  }
  top += 24;

  const footerH = 72;
  const multi = o.series.length > 1;
  const box = { l: M + (o.hideNumbers ? 0 : 56), r: W - M - (multi ? 170 : 0), t: top + 10, b: H - footerH - 44 };
  const { weeks, y0, y1, ticks } = layout(o.series, { zero: true });
  const x = (w: string) => box.l + (weeks.length < 2 ? (box.r - box.l) / 2 : (weeks.indexOf(w) / (weeks.length - 1)) * (box.r - box.l));
  const y = (v: number) => box.b - ((v - y0) / (y1 - y0)) * (box.b - box.t);

  // Grid and y labels.
  ctx.font = `500 16px ${f.body}`;
  ctx.textBaseline = "middle";
  for (const t of ticks) {
    ctx.strokeStyle = t === o.baseline ? "#9AA6B5" : GRID;
    ctx.lineWidth = t === o.baseline ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(box.l, y(t));
    ctx.lineTo(box.r, y(t));
    ctx.stroke();
    if (!o.hideNumbers) {
      ctx.fillStyle = MUTED;
      ctx.textAlign = "right";
      ctx.fillText(o.yFormat(t), box.l - 12, y(t));
    }
  }
  // Month labels.
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = MUTED;
  const months = weeks.filter((w, i) => i === 0 || w.slice(5, 7) !== weeks[i - 1].slice(5, 7));
  const every = Math.max(1, Math.ceil((months.length * 64) / (box.r - box.l)));
  months.forEach((w, i) => {
    if (i % every === 0) ctx.fillText(new Date(`${w}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }), x(w), box.b + 12);
  });

  // Lines.
  const ends: { s: Series; yy: number; v: number }[] = [];
  for (const s of o.series) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash(s.dash ? [10, 8] : []);
    ctx.beginPath();
    let pen = false;
    let last: number | null = null;
    for (const p of s.points) {
      if (p.y === null || !Number.isFinite(p.y)) {
        pen = false;
        continue;
      }
      if (pen) ctx.lineTo(x(p.week), y(p.y));
      else ctx.moveTo(x(p.week), y(p.y));
      pen = true;
      last = p.y;
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (last !== null) {
      const lp = [...s.points].reverse().find((p) => p.y !== null)!;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(x(lp.week), y(last), 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ends.push({ s, yy: y(last), v: last });
    }
  }
  // Direct labels (and the latest value) at the line ends.
  ends.sort((a, b) => a.yy - b.yy);
  for (let i = 1; i < ends.length; i++) if (ends[i].yy - ends[i - 1].yy < 44) ends[i].yy = ends[i - 1].yy + 44;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const e of ends) {
    const lx = box.r + 16;
    if (multi) {
      ctx.fillStyle = INK;
      ctx.font = `700 17px ${f.body}`;
      ctx.fillText(e.s.label, lx, e.yy - 10);
      ctx.fillStyle = e.s.color;
      ctx.font = `700 20px ${f.display}`;
      ctx.fillText(o.yFormat(e.v), lx, e.yy + 12);
    } else {
      ctx.fillStyle = INK;
      ctx.font = `700 22px ${f.display}`;
      ctx.textAlign = "right";
      ctx.fillText(o.yFormat(e.v), x(weeks[weeks.length - 1]) - 14, e.yy - 22);
      ctx.textAlign = "left";
    }
  }

  // Footer: source and logo.
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(M, H - footerH);
  ctx.lineTo(W - M, H - footerH);
  ctx.stroke();
  ctx.fillStyle = MUTED;
  ctx.font = `500 15px ${f.body}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const range = weeks.length ? `Weeks of ${fmtWeek(weeks[0], true)} to ${fmtWeek(weeks[weeks.length - 1], true)}. ` : "";
  ctx.fillText(`${range}${o.source}`, M, H - footerH / 2, W - M * 2 - 260);
  const logo = await loadImage("/logo.png");
  if (logo) {
    const lhgt = 34;
    const lw = (logo.width / logo.height) * lhgt;
    ctx.drawImage(logo, W - M - lw, H - footerH / 2 - lhgt / 2, lw, lhgt);
  } else {
    ctx.fillStyle = INK;
    ctx.font = `700 18px ${f.display}`;
    ctx.textAlign = "right";
    ctx.fillText("Yroc Consulting", W - M, H - footerH / 2);
  }

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the image."))), "image/png"));
}
