import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getClientSession } from "@/lib/client-portal/auth";
import { cpBase } from "@/lib/client-portal/base";
import { listItems, type ClientItem } from "@/lib/client-portal/data";
import { KIND_LABEL } from "@/lib/client-portal/links";

export const metadata: Metadata = { title: "Your items" };

const day = (d: string) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" });

function ItemCard({ it, base }: { it: ClientItem; base: string }) {
  const chip =
    it.status === "approved"
      ? "bg-green/20 text-green-d"
      : it.status === "needs_review"
        ? "bg-amber-100 text-amber-800"
        : "bg-ink text-white";
  return (
    <a href={`${base}/items/${it.id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 transition hover:border-steel/50" data-item>
      <span className="min-w-0">
        <span className="block text-xs font-semibold tracking-wide text-muted uppercase">{KIND_LABEL[it.kind] ?? "Document"}</span>
        <span className="block font-semibold text-ink">{it.title}</span>
        <span className="block text-xs text-muted">Added {day(it.created_at)}</span>
      </span>
      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${chip}`}>
        {it.status === "approved" ? "Approved" : it.status === "needs_review" ? "Needs review" : "Ready for you"}
      </span>
    </a>
  );
}

/** The client's items: waiting for them first, then ones they flagged, then approved. */
export default async function ClientHome() {
  const [s, base] = await Promise.all([getClientSession(), cpBase()]);
  if (!s) redirect(`${base}/login`);
  const items = await listItems(s);
  const groups: [string, string, ClientItem[]][] = [
    ["Ready for your review", "Open each one, add any notes, then choose Needs review or Approved.", items.filter((i) => i.status === "pending")],
    ["You asked for changes", "We're working on these. We'll let you know when they're ready again.", items.filter((i) => i.status === "needs_review")],
    ["Approved", "Thank you. These are good to go.", items.filter((i) => i.status === "approved")],
  ];
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Hi {s.name.split(" ")[0] || "there"}, here&apos;s what&apos;s ready for {s.clientName}.</h1>
        <p className="mt-1 text-sm text-muted">Everything we&apos;ve shared with you for review, newest first.</p>
      </div>
      {items.length === 0 && <p className="card p-6 text-sm text-muted">Nothing to review right now. We&apos;ll email you when something is ready.</p>}
      {groups
        .filter(([, , list]) => list.length)
        .map(([title, sub, list]) => (
          <section key={title} className="space-y-3">
            <div>
              <h2 className="font-semibold">
                {title} <span className="text-muted">({list.length})</span>
              </h2>
              <p className="text-xs text-muted">{sub}</p>
            </div>
            <div className="grid gap-3">
              {list.map((it) => (
                <ItemCard key={it.id} it={it} base={base} />
              ))}
            </div>
          </section>
        ))}
    </div>
  );
}
