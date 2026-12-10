import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { WhiteLabelBadge } from "@/components/badges";
import { requireStaff } from "@/lib/auth";
import { clientPortalUrl } from "@/lib/client-portal/base";
import { createClient } from "@/lib/supabase/server";
import { ReviewBoard, type StaffItem } from "./board";

export async function generateMetadata({ params }: PageProps<"/clients/[id]/reviews">): Promise<Metadata> {
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase.from("clients").select("name").eq("id", id).maybeSingle();
  return { title: data ? `${data.name}: client review` : "Client review" };
}

/** Documents shared with the client for review on clients.yrocconsulting.com, their decisions, and the (manual) email. */
export default async function ClientReviewsPage({ params }: PageProps<"/clients/[id]/reviews">) {
  await requireStaff();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = await createClient();
  const { data: c } = await db.from("clients").select("id, name, white_label").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: access }, { data: items }, { data: contacts }, { data: emails }] = await Promise.all([
    db.from("client_portal_access").select("enabled, updated_at").eq("client_id", id).maybeSingle(),
    db.from("review_items").select("id, title, kind, url, file_path, file_name, file_type, note, status, decided_at, emailed_at, archived, created_at, ticket:tickets(number, status), review_comments(id, author_kind, author_name, decision, body, created_at)").eq("client_id", id).order("created_at", { ascending: false }),
    db.from("contacts").select("id, name, email, is_primary").eq("client_id", id).order("is_primary", { ascending: false }).order("name"),
    db.from("review_emails").select("id, recipients, item_ids, sent_at, error, staff:sent_by(full_name)").eq("client_id", id).order("sent_at", { ascending: false }).limit(10),
  ]);
  const files = (items ?? []).filter((i) => i.file_path).map((i) => i.file_path as string);
  const signed = files.length ? (await db.storage.from("review-files").createSignedUrls(files, 3600)).data ?? [] : [];
  const urlFor = new Map(signed.map((s) => [s.path, s.signedUrl]));
  const list: StaffItem[] = (items ?? []).map((i) => ({
    ...i,
    ticket: (i.ticket as unknown as { number: number; status: string } | null) ?? null,
    fileUrl: i.file_path ? (urlFor.get(i.file_path) ?? null) : null,
    comments: [...(i.review_comments ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  }));
  const title = (ids: string[]) => ids.map((x) => list.find((i) => i.id === x)?.title).filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/clients/${c.id}`} className="text-sm text-muted hover:text-ink">
          ← {c.name}
        </Link>
        <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold">
          Client review {c.white_label && <WhiteLabelBadge />}
        </h1>
        <p className="mt-1 text-sm text-muted">
          Share Google Docs and files for approval at{" "}
          <a href={clientPortalUrl()} target="_blank" rel="noreferrer" className="text-green-d hover:underline">
            {clientPortalUrl().replace(/^https?:\/\//, "")}
          </a>
          . The client signs in with their email and this client&apos;s password, adds notes, and picks Needs review or Approved. Nothing is emailed until you click Email client.
          {c.white_label ? " White label: send this to the agency partner, who can download each document for their client." : ""}
        </p>
      </div>
      <ReviewBoard
        clientId={c.id}
        access={access ? { enabled: access.enabled, updated_at: access.updated_at } : null}
        items={list}
        contacts={(contacts ?? []).map((p) => ({ id: p.id, name: p.name, email: p.email, primary: !!p.is_primary }))}
      />
      {!!emails?.length && (
        <section className="card">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Emails sent</h2>
          <ul className="divide-y divide-line text-sm">
            {emails.map((e) => (
              <li key={e.id} className="px-4 py-2" data-email>
                <span className="text-muted">{new Date(e.sent_at).toLocaleString("en-US", { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" })}</span>
                {" · "}
                {(e.staff as unknown as { full_name: string } | null)?.full_name ?? "Someone"} to {e.recipients.join(", ")}: {title(e.item_ids) || "items since removed"}
                {e.error && <span className="ml-2 text-red-700">Failed: {e.error}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
