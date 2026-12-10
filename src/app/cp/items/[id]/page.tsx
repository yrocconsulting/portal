import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getClientSession } from "@/lib/client-portal/auth";
import { cpBase } from "@/lib/client-portal/base";
import { getItem, previewUrl } from "@/lib/client-portal/data";
import { googleDownloads, KIND_LABEL } from "@/lib/client-portal/links";
import { ResponseForm } from "./respond";

export const metadata: Metadata = { title: "Review" };

const when = (d: string) => new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" });

/** One item: open or download it, see the conversation, add notes and choose Needs review or Approved. */
export default async function ClientItemPage({ params }: PageProps<"/cp/items/[id]">) {
  const [s, base] = await Promise.all([getClientSession(), cpBase()]);
  if (!s) redirect(`${base}/login`);
  const { id } = await params;
  const got = await getItem(s, id);
  if (!got) notFound();
  const { item, comments, fileUrl } = got;
  const preview = await previewUrl(s, item);
  const downloads = googleDownloads(item.url);
  const isImage = /^image\//.test(item.file_type ?? "");

  return (
    <div className="space-y-6">
      <a href={`${base}/`} className="text-sm text-muted hover:text-ink">
        ← All items
      </a>
      <div>
        <p className="text-xs font-semibold tracking-wide text-muted uppercase">{KIND_LABEL[item.kind] ?? "Document"}</p>
        <h1 className="text-2xl font-bold">{item.title}</h1>
        {item.status !== "pending" && (
          <p className={`mt-1 text-sm font-semibold ${item.status === "approved" ? "text-green-d" : "text-amber-700"}`}>
            {item.status === "approved" ? "Approved" : "Needs review"}
            {item.decided_by ? ` by ${item.decided_by}` : ""}
            {item.decided_at ? ` on ${when(item.decided_at)}` : ""}
          </p>
        )}
      </div>

      {item.note && (
        <div className="card border-l-4 border-l-green-d p-4 text-sm">
          <p className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">Note from our team</p>
          <p className="whitespace-pre-wrap">{item.note}</p>
        </div>
      )}

      <section className="card space-y-3 p-4" data-open>
        <div className="flex flex-wrap gap-2">
          {item.url && (
            <a href={item.url} target="_blank" rel="noopener noreferrer" className="btn-primary">
              Open {item.url.includes("docs.google.com") ? "the Google Doc" : "the link"} ↗
            </a>
          )}
          {fileUrl && (
            <a href={fileUrl} className="btn-primary">
              Download {item.file_name ?? "file"}
            </a>
          )}
          {(downloads ?? []).map((d) => (
            <a key={d.href} href={d.href} target="_blank" rel="noopener noreferrer" className="btn-ghost">
              {d.label}
            </a>
          ))}
        </div>
        {downloads && <p className="text-xs text-muted">Downloads come straight from Google and work when the document is shared with &quot;Anyone with the link&quot;.</p>}
        {preview && isImage && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={item.title} className="max-h-[70vh] w-auto rounded-lg border border-line" />
        )}
        {preview && !isImage && <iframe src={preview} title={item.title} className="h-[70vh] w-full rounded-lg border border-line" />}
      </section>

      {comments.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">Notes</h2>
          <ul className="space-y-2">
            {comments.map((c) => (
              <li key={c.id} className={`card p-3 text-sm ${c.author_kind === "staff" ? "bg-green/5" : ""}`}>
                <p className="text-xs text-muted">
                  <b className="text-ink">{c.author_kind === "staff" ? `${c.author_name ?? "Our team"} (Yroc Consulting)` : c.author_name ?? "You"}</b> · {when(c.created_at)}
                  {c.decision && (
                    <span className={`ml-2 rounded-full px-2 py-0.5 font-semibold ${c.decision === "approved" ? "bg-green/20 text-green-d" : "bg-amber-100 text-amber-800"}`}>
                      {c.decision === "approved" ? "Approved" : "Needs review"}
                    </span>
                  )}
                </p>
                {c.body && <p className="mt-1 whitespace-pre-wrap">{c.body}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <ResponseForm itemId={item.id} status={item.status} />
    </div>
  );
}
