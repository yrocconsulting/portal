"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { KIND_LABEL } from "@/lib/client-portal/links";
import { addReviewItem, disableClientAccess, emailClient, setClientPassword, staffReviewComment, updateReviewItem } from "./actions";

type Comment = { id: string; author_kind: string; author_name: string | null; decision: string | null; body: string | null; created_at: string };
export type StaffItem = {
  id: string;
  title: string;
  kind: string;
  url: string | null;
  file_path: string | null;
  file_name: string | null;
  file_type: string | null;
  note: string | null;
  status: string;
  decided_at: string | null;
  emailed_at: string | null;
  archived: boolean;
  created_at: string;
  ticket: { number: number; status: string } | null;
  fileUrl: string | null;
  comments: Comment[];
};
type Contact = { id: string; name: string; email: string | null; primary: boolean };

const STATUS: Record<string, [string, string]> = {
  pending: ["Waiting on client", "bg-bg text-muted"],
  needs_review: ["Needs review", "bg-amber-100 text-amber-900"],
  approved: ["Approved", "bg-green/20 text-green-d"],
};
const when = (s: string) => new Date(s).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function ReviewBoard({ clientId, access, items, contacts }: { clientId: string; access: { enabled: boolean; updated_at: string } | null; items: StaffItem[]; contacts: Contact[] }) {
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [emailing, setEmailing] = useState(false);
  const live = items.filter((i) => !i.archived);
  const shown = showArchived ? items.filter((i) => i.archived) : live;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  return (
    <>
      <AccessCard clientId={clientId} access={access} />
      <AddItem clientId={clientId} onDone={() => router.refresh()} />
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{showArchived ? "Archived" : "Items"}</h2>
          <div className="flex items-center gap-3">
            <button className="text-xs text-muted hover:text-ink" onClick={() => { setShowArchived(!showArchived); setPicked([]); }}>
              {showArchived ? "Back to items" : `Archived (${items.length - live.length})`}
            </button>
            {!showArchived && (
              <button className="btn-green py-1.5 text-xs" disabled={!picked.length} onClick={() => setEmailing(true)} data-email-open>
                Email client{picked.length ? ` (${picked.length})` : ""}
              </button>
            )}
          </div>
        </div>
        {!showArchived && !!live.length && <p className="border-b border-line px-4 py-2 text-xs text-muted">Tick the items to include, then Email client. Clients see every item here as soon as it is added.</p>}
        {shown.length ? (
          <ul className="divide-y divide-line">
            {shown.map((i) => (
              <ItemRow key={i.id} clientId={clientId} item={i} picked={picked.includes(i.id)} onPick={showArchived ? undefined : () => toggle(i.id)} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-6 text-sm text-muted">{showArchived ? "Nothing archived." : "Nothing shared yet. Add a Google Doc or a file above."}</p>
        )}
      </section>
      {emailing && (
        <EmailDialog
          clientId={clientId}
          items={live.filter((i) => picked.includes(i.id))}
          contacts={contacts}
          hasAccess={!!access?.enabled}
          onClose={(sent) => {
            setEmailing(false);
            if (sent) setPicked([]);
          }}
        />
      )}
    </>
  );
}

function AccessCard({ clientId, access }: { clientId: string; access: { enabled: boolean; updated_at: string } | null }) {
  const [pw, setPw] = useState("");
  const [shownPw, setShownPw] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const on = !!access?.enabled;
  return (
    <section className="card p-4" data-access={on ? "on" : "off"}>
      <h2 className="mb-1 text-sm font-semibold">Client sign-in</h2>
      <p className="mb-3 text-xs text-muted">
        {on
          ? `On. Password last set ${when(access!.updated_at)}. Any contact on this client signs in with their email and this password. Setting a new one signs everyone out.`
          : access
            ? "Off. Set a new password to turn it back on."
            : "No password yet. Set one so the client can sign in. Leave the box empty to generate a strong one."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input value={pw} onChange={(e) => setPw(e.target.value)} placeholder="New password (or leave empty to generate)" className="field w-80 max-w-full py-1.5 text-sm" aria-label="New client password" autoComplete="new-password" />
        <button
          className="btn-primary py-1.5 text-xs"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await setClientPassword(clientId, pw);
              setMsg(r.error ?? null);
              if (r.password) {
                setShownPw(r.password);
                setPw("");
              }
            })
          }
        >
          {on ? "Set new password" : "Set password"}
        </button>
        {on && (
          <button
            className="text-xs text-muted hover:text-red-700"
            disabled={pending}
            onClick={() => {
              if (confirm("Turn off sign-in for this client? Anyone signed in is signed out.")) start(async () => void (await disableClientAccess(clientId)));
            }}
          >
            Turn off
          </button>
        )}
      </div>
      {shownPw && (
        <div className="mt-3 rounded-lg border border-green/50 bg-green/10 p-3 text-sm" data-new-password>
          New password: <code className="select-all rounded bg-white px-1.5 py-0.5 font-mono">{shownPw}</code>{" "}
          <button className="ml-2 text-xs text-green-d hover:underline" onClick={() => navigator.clipboard?.writeText(shownPw)}>
            Copy
          </button>
          <p className="mt-1 text-xs text-muted">This is the only time it is shown. Share it with the client by phone or a separate message, not in the review email.</p>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-red-700">{msg}</p>}
    </section>
  );
}

function AddItem({ clientId, onDone }: { clientId: string; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("article");
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);

  async function add() {
    setBusy(true);
    setMsg(null);
    try {
      let up: { path: string; name: string; type: string } | null = null;
      if (file) {
        if (file.size > 50 * 1024 * 1024) throw new Error("The file is over 50 MB.");
        const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-80);
        const path = `${clientId}/${crypto.randomUUID()}-${safe}`;
        const { error } = await createClient().storage.from("review-files").upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (error) throw new Error(error.message);
        up = { path, name: file.name, type: file.type || "application/octet-stream" };
      }
      const r = await addReviewItem(clientId, { title: title || file?.name.replace(/\.[^.]+$/, "") || "", kind, url, note, file: up });
      if (r.error) throw new Error(r.error);
      setTitle("");
      setUrl("");
      setNote("");
      setFile(null);
      setMsg({ ok: "Added. The client can see it now; email them when you're ready." });
      onDone();
    } catch (e) {
      setMsg({ error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4">
      <h2 className="mb-3 text-sm font-semibold">Add for review</h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_180px]">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title, e.g. December press release" className="field py-1.5 text-sm" aria-label="Title" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="field py-1.5 text-sm" aria-label="Type">
          {Object.entries(KIND_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Google Doc link (set sharing to Anyone with the link so they can download it)" className="field py-1.5 text-sm md:col-span-2" aria-label="Link" />
        <label className="flex items-center gap-2 text-sm md:col-span-2">
          <span className="btn-ghost cursor-pointer py-1.5 text-xs">
            {file ? "Change file" : "Or upload a file"}
            <input type="file" className="hidden" aria-label="File" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </span>
          {file && (
            <span className="text-xs text-muted">
              {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB){" "}
              <button className="ml-1 hover:text-red-700" onClick={() => setFile(null)}>
                Remove
              </button>
            </span>
          )}
        </label>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Note for the client (optional): what to look at, deadlines..." className="field text-sm md:col-span-2" aria-label="Note for the client" />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn-primary py-1.5 text-xs" disabled={busy || (!url.trim() && !file)} onClick={add}>
          {busy ? "Adding..." : "Add item"}
        </button>
        {msg && <span className={`text-xs ${msg.error ? "text-red-700" : "text-green-d"}`}>{msg.error ?? msg.ok}</span>}
      </div>
    </section>
  );
}

function ItemRow({ clientId, item: i, picked, onPick }: { clientId: string; item: StaffItem; picked: boolean; onPick?: () => void }) {
  const [open, setOpen] = useState(i.status === "needs_review");
  const [reply, setReply] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [label, cls] = STATUS[i.status] ?? STATUS.pending;
  const run = (fn: () => Promise<{ error?: string }>) =>
    start(async () => {
      const r = await fn();
      setErr(r.error ?? null);
      if (!r.error) setReply("");
    });
  const notes = i.comments.filter((c) => c.body || c.decision);

  return (
    <li id={`item-${i.id}`} className="px-4 py-3" data-item={i.title}>
      <div className="flex flex-wrap items-start gap-3">
        {onPick && <input type="checkbox" checked={picked} onChange={onPick} className="mt-1 h-4 w-4" aria-label={`Include ${i.title}`} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{i.title}</span>
            <span className="text-xs text-muted">{KIND_LABEL[i.kind] ?? "Other"}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`} data-status={i.status}>
              {label}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {i.url && (
              <a href={i.url} target="_blank" rel="noreferrer" className="text-green-d hover:underline">
                Open link
              </a>
            )}
            {i.fileUrl && (
              <a href={i.fileUrl} target="_blank" rel="noreferrer" className="text-green-d hover:underline">
                {i.file_name ?? "File"}
              </a>
            )}
            <span>Added {when(i.created_at)}</span>
            <span>{i.emailed_at ? `Emailed ${when(i.emailed_at)}` : "Not emailed yet"}</span>
            {i.decided_at && <span>Decided {when(i.decided_at)}</span>}
            {i.ticket && (
              <a href={`/tickets/${i.ticket.number}`} className="text-green-d hover:underline" data-ticket>
                Ticket #{i.ticket.number}
                {["done", "closed"].includes(i.ticket.status) ? " (done)" : ""}
              </a>
            )}
            <button className="hover:text-ink" onClick={() => setOpen(!open)}>
              {open ? "Hide notes" : `Notes (${notes.length})`}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {i.status !== "pending" && !i.archived && (
            <button className="btn-ghost py-1 text-xs" disabled={pending} onClick={() => run(() => updateReviewItem(clientId, i.id, { status: "pending" }))} title="After making changes: asks the client to review it again">
              Ready for review again
            </button>
          )}
          <button className="text-muted hover:text-ink" disabled={pending} onClick={() => run(() => updateReviewItem(clientId, i.id, { archived: !i.archived }))}>
            {i.archived ? "Restore" : "Archive"}
          </button>
        </div>
      </div>
      {open && (
        <div className="mt-3 space-y-2 border-l-2 border-line pl-3 text-sm">
          {i.note && <p className="text-muted">Our note: {i.note}</p>}
          {notes.map((c) => (
            <div key={c.id}>
              <span className="font-medium">{c.author_name || (c.author_kind === "client" ? "Client" : "Team")}</span>
              {c.author_kind === "staff" && <span className="text-muted"> (team)</span>}
              <span className="text-xs text-muted"> · {when(c.created_at)}</span>
              {c.decision && <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${STATUS[c.decision]?.[1] ?? ""}`}>{STATUS[c.decision]?.[0]}</span>}
              {c.body && <p className="whitespace-pre-wrap">{c.body}</p>}
            </div>
          ))}
          {!i.archived && (
            <div className="flex flex-wrap items-start gap-2 pt-1">
              <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} placeholder="Reply to the client (shown on the item)" className="field min-w-64 flex-1 text-sm" aria-label="Reply to the client" />
              <button className="btn-primary py-1.5 text-xs" disabled={pending || !reply.trim()} onClick={() => run(() => staffReviewComment(clientId, i.id, reply))}>
                Reply
              </button>
            </div>
          )}
        </div>
      )}
      {err && <p className="mt-1 text-xs text-red-700">{err}</p>}
    </li>
  );
}

function EmailDialog({ clientId, items, contacts, hasAccess, onClose }: { clientId: string; items: StaffItem[]; contacts: Contact[]; hasAccess: boolean; onClose: (sent: boolean) => void }) {
  const withEmail = contacts.filter((c) => c.email);
  const [to, setTo] = useState<string[]>(() => {
    const prim = withEmail.filter((c) => c.primary).map((c) => c.id);
    return prim.length ? prim : withEmail.slice(0, 1).map((c) => c.id);
  });
  const [message, setMessage] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4" role="dialog" aria-label="Email client">
      <div className="card max-h-[90vh] w-full max-w-lg overflow-y-auto p-5">
        <h2 className="text-lg font-semibold">Email client</h2>
        <p className="mt-1 text-xs text-muted">Sent from our no-reply address. Replies go to the account manager.</p>
        <p className="mt-3 text-sm font-medium">Items</p>
        <ul className="mt-1 list-disc pl-5 text-sm">
          {items.map((i) => (
            <li key={i.id}>{i.title}</li>
          ))}
        </ul>
        <p className="mt-3 text-sm font-medium">Send to</p>
        {withEmail.length ? (
          <div className="mt-1 space-y-1">
            {withEmail.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={to.includes(c.id)} onChange={() => setTo((t) => (t.includes(c.id) ? t.filter((x) => x !== c.id) : [...t, c.id]))} aria-label={c.name} />
                {c.name} <span className="text-muted">{c.email}</span>
                {c.primary && <span className="text-xs text-green-d">primary</span>}
              </label>
            ))}
          </div>
        ) : (
          <p className="mt-1 text-sm text-red-700">No contacts with an email address. Add one on the client page.</p>
        )}
        <p className="mt-3 text-sm font-medium">Message (optional)</p>
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} placeholder="Replaces the opening line. The item list, sign-in link and instructions are always included." className="field mt-1 w-full text-sm" aria-label="Message" />
        {!hasAccess && <p className="mt-2 text-xs text-red-700">Set a client password first, so they can sign in.</p>}
        {err && <p className="mt-2 text-xs text-red-700">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost py-1.5 text-xs" onClick={() => onClose(false)}>
            Cancel
          </button>
          <button
            className="btn-green py-1.5 text-xs"
            disabled={pending || !to.length || !hasAccess}
            onClick={() =>
              start(async () => {
                const r = await emailClient(clientId, items.map((i) => i.id), to, message);
                if (r.error) setErr(r.error);
                else onClose(true);
              })
            }
          >
            {pending ? "Sending..." : "Send email"}
          </button>
        </div>
      </div>
    </div>
  );
}
