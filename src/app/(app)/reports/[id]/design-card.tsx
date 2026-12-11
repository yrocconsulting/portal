"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createClient } from "@/lib/supabase/client";
import { PLATFORMS } from "@/lib/visibility";
import { addMedia, quoteFromAnswer, readShot, removeMedia, removeQuote, saveDesign, saveQuote, updateMedia } from "./design-actions";

export type DesignMedia = { id: string; kind: string; caption: string | null; url: string; read_at: string | null; read_note: string | null };
export type DesignQuote = { id: string; platform: string; prompt: string | null; quote: string; note: string | null; cited_urls: string[] };

const KIND_LABEL: Record<string, string> = {
  ai: "AI results (ProRankTracker)",
  gsc: "Search Console",
  pr: "Press release / distribution",
  other: "Other",
};

function Msg({ m }: { m: { ok?: string; error?: string } | null }) {
  if (!m) return null;
  return <p className={`text-xs ${m.error ? "text-red-700" : "text-green-d"}`}>{m.error ?? m.ok}</p>;
}

function QuoteRow({ reportId, q, readOnly }: { reportId: string; q: DesignQuote; readOnly: boolean }) {
  const [f, setF] = useState({ platform: q.platform, prompt: q.prompt ?? "", quote: q.quote, note: q.note ?? "", cited_urls: q.cited_urls.join("\n") });
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const set = (p: Partial<typeof f>) => {
    setF({ ...f, ...p });
    setDirty(true);
    setMsg(null);
  };
  return (
    <li className="space-y-2 rounded-lg border border-line p-3" data-quote>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr]">
        <select value={f.platform} disabled={readOnly} onChange={(e) => set({ platform: e.target.value })} className="field py-1.5 text-sm" aria-label="Platform">
          {f.platform === "unknown" && <option value="unknown">Platform not shown</option>}
          {PLATFORMS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <input value={f.prompt} readOnly={readOnly} onChange={(e) => set({ prompt: e.target.value })} placeholder="The prompt it answered (optional)" className="field py-1.5 text-sm" />
      </div>
      <textarea value={f.quote} readOnly={readOnly} onChange={(e) => set({ quote: e.target.value })} rows={3} className="field text-sm" aria-label="Quote" />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <input value={f.note} readOnly={readOnly} onChange={(e) => set({ note: e.target.value })} placeholder="Line under the quote (optional)" className="field py-1.5 text-sm" />
        <textarea
          value={f.cited_urls}
          readOnly={readOnly}
          onChange={(e) => set({ cited_urls: e.target.value })}
          rows={1}
          placeholder="Client pages it cited, one per line"
          className="field py-1.5 font-mono text-xs"
          aria-label="Cited pages"
        />
      </div>
      {!readOnly && (
        <div className="flex items-center justify-end gap-3">
          <Msg m={msg} />
          <button className="text-xs text-muted hover:text-red-700" disabled={pending} onClick={() => start(async () => void (await removeQuote(reportId, q.id)))}>
            Remove
          </button>
          <button
            className="btn-primary py-1 text-xs"
            disabled={!dirty || pending}
            onClick={() =>
              start(async () => {
                const r = await saveQuote(reportId, q.id, f);
                setMsg(r.error ? { error: r.error } : { ok: "Saved." });
                if (!r.error) setDirty(false);
              })
            }
          >
            Save quote
          </button>
        </div>
      )}
    </li>
  );
}

export function DesignCard({
  reportId,
  readOnly,
  heroTitle,
  defaultTitle,
  gscDisplay,
  gscAuto,
  hasGsc,
  gbpDisplay,
  gbpAuto,
  hasGbp,
  lfDisplay,
  lfAuto,
  hasLf,
  adsDisplay,
  adsAuto,
  hasAds,
  media,
  quotes,
  clientName,
}: {
  reportId: string;
  readOnly: boolean;
  heroTitle: string;
  defaultTitle: string;
  gscDisplay: string;
  gscAuto: boolean;
  hasGsc: boolean;
  gbpDisplay: string;
  gbpAuto: boolean;
  hasGbp: boolean;
  lfDisplay: string;
  lfAuto: boolean;
  hasLf: boolean;
  adsDisplay: string;
  adsAuto: boolean;
  hasAds: boolean;
  media: DesignMedia[];
  quotes: DesignQuote[];
  clientName: string;
}) {
  const [title, setTitle] = useState(heroTitle);
  const [gsc, setGsc] = useState(gscDisplay);
  const [gbp, setGbp] = useState(gbpDisplay);
  const [lf, setLf] = useState(lfDisplay);
  const [ads, setAds] = useState(adsDisplay);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);

  const [kind, setKind] = useState("ai");
  const [caption, setCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [upMsg, setUpMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const designRef = useRef<HTMLDetailsElement>(null);
  const shotsRef = useRef<HTMLDetailsElement>(null);
  const onImages = useRef<(files: File[]) => void>(() => {});

  const [platform, setPlatform] = useState("chatgpt");
  const [prompt, setPrompt] = useState("");
  const [answer, setAnswer] = useState("");
  const [qMsg, setQMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pulling, startPull] = useTransition();

  const showing = gsc === "show" || (gsc === "auto" && gscAuto);
  const showingGbp = gbp === "show" || (gbp === "auto" && gbpAuto);
  const showingLf = lf === "show" || (lf === "auto" && lfAuto);
  const showingAds = ads === "show" || (ads === "auto" && adsAuto);

  async function upload(list: FileList | File[] | null) {
    if (!list?.length) return;
    setUploading(true);
    setUpMsg(null);
    const supabase = createClient();
    let found = 0;
    const notes: string[] = [];
    try {
      for (const f of Array.from(list)) {
        if (!f.type.startsWith("image/")) throw new Error(`${f.name} isn't an image.`);
        if (f.size > 8 * 1024 * 1024) throw new Error(`${f.name} is over 8 MB.`);
        const ext = (f.name.includes(".") ? f.name.split(".").pop()! : f.type.split("/")[1] ?? "png").toLowerCase().replace(/[^a-z0-9]/g, "") || "png";
        const path = `reports/${reportId}/${crypto.randomUUID()}.${ext}`;
        const { error } = await supabase.storage.from("report-media").upload(path, f, { contentType: f.type });
        if (error) throw new Error(error.message);
        const r = await addMedia(reportId, path, kind, caption);
        if (r.error) throw new Error(r.error);
        if (kind === "ai" && r.id) {
          setUpMsg({ ok: "Added. Claude is reading the screenshot..." });
          const q = await readShot(reportId, r.id);
          found += q.added ?? 0;
          if (q.error) notes.push(q.error);
        }
      }
      setCaption("");
      setUpMsg(
        notes.length
          ? { error: `Added, but: ${notes.join(" ")}` }
          : { ok: kind === "ai" ? `Added. ${found ? `${found} quote${found === 1 ? "" : "s"} found: check them below.` : "No new quotes in it."}` : "Added." },
      );
    } catch (x) {
      setUpMsg({ error: (x as Error).message });
    } finally {
      setUploading(false);
      if (file.current) file.current.value = "";
    }
  }

  // Pasted screenshots: Ctrl+V anywhere on the report page adds them (no need to save a file or click here first).
  useEffect(() => {
    onImages.current = (files) => {
      if (readOnly || uploading) return;
      if (designRef.current) designRef.current.open = true;
      if (shotsRef.current) shotsRef.current.open = true;
      upload(files);
    };
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.type.startsWith("image/"))
        .map((i) => i.getAsFile())
        .filter((f): f is File => !!f);
      if (files.length) {
        e.preventDefault();
        onImages.current(files);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  async function pasteFromClipboard() {
    try {
      if (!navigator.clipboard?.read) throw new Error("unsupported");
      const files: File[] = [];
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) files.push(new File([await item.getType(type)], `pasted-${Date.now()}.${type.split("/")[1] || "png"}`, { type }));
      }
      if (!files.length) return setUpMsg({ error: "There's no screenshot on the clipboard. Take a snip first, then paste." });
      onImages.current(files);
    } catch (e) {
      setUpMsg({ error: (e as Error).message === "unsupported" ? "This browser can't paste from a button. Press Ctrl+V (Cmd+V on a Mac) instead." : "The browser blocked reading the clipboard. Press Ctrl+V (Cmd+V on a Mac) instead." });
    }
  }

  return (
    <details ref={designRef} className="card group/design" data-design>
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 group-open/design:border-b group-open/design:border-line">
        <span>
          <span className="font-semibold">Client report design</span>
          <span className="ml-2 text-xs text-muted">
            {heroTitle ? "Headline set" : "Default headline"} · {media.length} screenshot{media.length === 1 ? "" : "s"} · {quotes.length} AI quote{quotes.length === 1 ? "" : "s"}
          </span>
        </span>
        <span className="text-sm text-green-d">
          <span className="group-open/design:hidden">Show</span>
          <span className="hidden group-open/design:inline">Hide</span>
        </span>
      </summary>
      <div className="space-y-6 p-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[1fr_200px_200px_200px_200px]">
          <div>
            <label className="label" htmlFor="hero_title">
              Headline
            </label>
            <input
              id="hero_title"
              value={title}
              readOnly={readOnly}
              onChange={(e) => {
                setTitle(e.target.value);
                setMsg(null);
              }}
              placeholder={defaultTitle}
              className="field"
            />
            <p className="mt-1 text-xs text-muted">
              Put *asterisks* around the words to show in the client&apos;s color, e.g. When AI gets asked who to call, *it says {clientName}.* Leave empty for the default.
            </p>
          </div>
          <div>
            <label className="label" htmlFor="gsc_display">
              Search Console section
            </label>
            <select id="gsc_display" value={gsc} disabled={readOnly || !hasGsc} onChange={(e) => setGsc(e.target.value)} className="field">
              <option value="auto">Automatic (only when it&apos;s up)</option>
              <option value="show">Always show</option>
              <option value="hide">Hide</option>
            </select>
            <p className="mt-1 text-xs text-muted">
              {!hasGsc ? "No Search Console data for this month." : showing ? "Showing on the report." : "Hidden: clicks and impressions aren't up this month."}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="gbp_display">
              Google Business Profile section
            </label>
            <select id="gbp_display" value={gbp} disabled={readOnly || !hasGbp} onChange={(e) => setGbp(e.target.value)} className="field">
              <option value="auto">Automatic (only when it&apos;s up)</option>
              <option value="show">Always show</option>
              <option value="hide">Hide</option>
            </select>
            <p className="mt-1 text-xs text-muted">
              {!hasGbp ? "No Business Profile data for this month." : showingGbp ? "Showing on the report." : "Hidden: calls, clicks, directions and views aren't up this month."}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="lf_display">
              Map rankings (Local Falcon)
            </label>
            <select id="lf_display" value={lf} disabled={readOnly || !hasLf} onChange={(e) => setLf(e.target.value)} className="field">
              <option value="auto">Automatic (only when it&apos;s up)</option>
              <option value="show">Always show</option>
              <option value="hide">Hide</option>
            </select>
            <p className="mt-1 text-xs text-muted">
              {!hasLf ? "No Local Falcon scans this month." : showingLf ? "Showing on the report." : "Hidden: share of local voice isn't up this month."}
            </p>
          </div>
          <div>
            <label className="label" htmlFor="ads_display">
              Facebook Ads
            </label>
            <select id="ads_display" value={ads} disabled={readOnly || !hasAds} onChange={(e) => setAds(e.target.value)} className="field">
              <option value="auto">Automatic (when there was spend)</option>
              <option value="show">Always show</option>
              <option value="hide">Hide</option>
            </select>
            <p className="mt-1 text-xs text-muted">{!hasAds ? "No ad data for this month." : showingAds ? "Showing on the report." : "Hidden: no ad spend this month."}</p>
          </div>
        </div>
        {!readOnly && (
          <div className="flex items-center justify-end gap-3">
            <Msg m={msg} />
            <button
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await saveDesign(reportId, { hero_title: title, gsc_display: gsc, gbp_display: gbp, lf_display: lf, ads_display: ads });
                  setMsg(r.error ? { error: r.error } : { ok: "Saved." });
                })
              }
            >
              Save headline and settings
            </button>
          </div>
        )}

        <details ref={shotsRef} className="group/shots space-y-3 border-t border-line pt-5" open={media.length < 4}>
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
            <span>
              Screenshots <span className="font-normal text-muted">({media.length})</span>
            </span>
            <span className="text-xs font-normal text-green-d">
              <span className="group-open/shots:hidden">Show</span>
              <span className="hidden group-open/shots:inline">Hide</span>
            </span>
          </summary>
          {media.length > 0 && (
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {media.map((m) => (
                <li key={m.id} className="overflow-hidden rounded-lg border border-line" data-media>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.url} alt={m.caption ?? "Screenshot"} className="h-36 w-full bg-bg object-contain" />
                  <div className="space-y-1 p-2 text-xs">
                    <select
                      defaultValue={m.kind}
                      disabled={readOnly}
                      onChange={(e) => start(async () => void (await updateMedia(reportId, m.id, e.target.value, m.caption ?? "")))}
                      className="field py-1 text-xs"
                      aria-label="Section"
                    >
                      {Object.entries(KIND_LABEL).map(([k, l]) => (
                        <option key={k} value={k}>
                          {l}
                        </option>
                      ))}
                    </select>
                    {m.kind === "ai" && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-muted" data-read-note>
                          {m.read_at ? m.read_note : "Not read yet"}
                        </span>
                        {!readOnly && (
                          <button
                            className="shrink-0 text-green-d hover:underline"
                            onClick={() =>
                              start(async () => {
                                const q = await readShot(reportId, m.id, !!m.read_at);
                                setUpMsg(q.error ? { error: q.error } : { ok: q.note ?? "Read." });
                              })
                            }
                          >
                            {m.read_at ? "Read again" : "Read quotes"}
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-muted">{m.caption ?? "No caption"}</span>
                      {!readOnly && (
                        <button className="shrink-0 text-muted hover:text-red-700" onClick={() => start(async () => void (await removeMedia(reportId, m.id)))}>
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {!readOnly && (
            <div className="grid gap-2 rounded-lg bg-bg p-3 sm:grid-cols-[220px_1fr_auto_auto]">
              <select value={kind} onChange={(e) => setKind(e.target.value)} className="field" aria-label="Screenshot section">
                {Object.entries(KIND_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <input value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Caption (optional)" className="field" />
              <button type="button" className="btn-primary" disabled={uploading} onClick={pasteFromClipboard} title="Pastes the screenshot you just copied">
                {uploading ? "Uploading..." : "Paste screenshot"}
              </button>
              <label className={`btn-ghost cursor-pointer ${uploading ? "opacity-50" : ""}`}>
                {uploading ? "Uploading..." : "Choose files"}
                <input ref={file} type="file" accept="image/*" multiple className="hidden" disabled={uploading} onChange={(e) => upload(e.target.files)} />
              </label>
              <div className="sm:col-span-4">
                <Msg m={upMsg} />
              </div>
            </div>
          )}
          <p className="text-xs text-muted">
            Take a snip (Windows: Win+Shift+S, Mac: Cmd+Ctrl+Shift+4), pick the section above, then press Ctrl+V anywhere on this page or click Paste screenshot. No need to save a file. Screenshots added under &ldquo;AI results&rdquo; are read by Claude, and
            the AI&apos;s words about the client become quotes below. Search Console screenshots only show when the Search Console section does.
          </p>
        </details>

        <details className="group/quotes space-y-3 border-t border-line pt-5" open={quotes.length < 3}>
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold">
            <span>
              What AI said about {clientName} <span className="font-normal text-muted">({quotes.length})</span>
            </span>
            <span className="text-xs font-normal text-green-d">
              <span className="group-open/quotes:hidden">Show</span>
              <span className="hidden group-open/quotes:inline">Hide</span>
            </span>
          </summary>
          {quotes.length > 0 && (
            <ul className="space-y-3">
              {quotes.map((q) => (
                <QuoteRow key={q.id} reportId={reportId} q={q} readOnly={readOnly} />
              ))}
            </ul>
          )}
          {quotes.length === 0 && <p className="text-xs text-muted">Add an AI results screenshot above and Claude fills this in.</p>}
          {!readOnly && (
            <details className="space-y-2 rounded-lg bg-bg p-3">
              <summary className="cursor-pointer text-xs font-semibold text-muted">Other ways to add quotes</summary>
              <p className="text-xs text-muted">
                Use the{" "}
                <a href="/capture" target="_blank" className="font-semibold text-green-d hover:underline">
                  ProRankTracker button
                </a>{" "}
                on a result pop-up. Or open a result in ProRankTracker, copy the AI&apos;s answer and paste it here. The exact words naming {clientName} become a quote, and any of the
                client&apos;s pages it cited are listed as proof. Check it before publishing.
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr]">
                <select value={platform} onChange={(e) => setPlatform(e.target.value)} className="field" aria-label="Answer platform">
                  {PLATFORMS.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
                <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="The prompt (optional)" className="field" aria-label="Answer prompt" />
              </div>
              <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={5} placeholder="Paste the AI answer from ProRankTracker" className="field text-sm" aria-label="AI answer" />
              <div className="flex flex-wrap items-center justify-end gap-3">
                <Msg m={qMsg} />
                <button
                  className="btn-ghost text-xs"
                  onClick={() => start(async () => void (await saveQuote(reportId, null, { platform, prompt, quote: "Type the quote here", note: "", cited_urls: "" })))}
                >
                  Add a quote by hand
                </button>
                <button
                  className="btn-green"
                  disabled={pulling || answer.trim().length < 20}
                  onClick={() =>
                    startPull(async () => {
                      const r = await quoteFromAnswer(reportId, platform, prompt, answer);
                      if (r.error) setQMsg({ error: r.error });
                      else {
                        setQMsg({ ok: r.by === "claude" ? "Quote added (picked by Claude). Check it below." : "Quote added. Check it below." });
                        setAnswer("");
                        setPrompt("");
                      }
                    })
                  }
                >
                  {pulling ? "Reading..." : "Pull the quote"}
                </button>
              </div>
            </details>
          )}
        </details>
      </div>
    </details>
  );
}
