"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { clientRespond } from "../../actions";

/** Notes plus the two buttons. A note alone can also be sent. */
export function ResponseForm({ itemId, status }: { itemId: string; status: string }) {
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const send = (decision: "needs_review" | "approved" | null) =>
    start(async () => {
      setMsg(null);
      const r = await clientRespond(itemId, decision, note);
      if (r.error) return setMsg({ error: r.error });
      setNote("");
      setMsg({ ok: decision === "approved" ? "Thank you. Marked as approved." : decision === "needs_review" ? "Thanks. We'll make your changes and let you know." : "Note sent." });
      router.refresh();
    });
  return (
    <section className="card space-y-3 p-4" data-respond>
      <h2 className="font-semibold">{status === "pending" ? "Your review" : "Add a note or change your answer"}</h2>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={5}
        placeholder="Notes or changes you'd like (optional for Approved)"
        className="field"
        aria-label="Notes"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn rounded-lg bg-amber-500 text-white hover:bg-amber-600" disabled={pending} onClick={() => send("needs_review")}>
          Needs review
        </button>
        <button className="btn-green" disabled={pending} onClick={() => send("approved")}>
          Approved
        </button>
        <button className="btn-ghost text-xs" disabled={pending || !note.trim()} onClick={() => send(null)}>
          Send note only
        </button>
        {msg && <span className={`text-sm ${msg.error ? "text-red-700" : "text-green-d"}`}>{msg.error ?? msg.ok}</span>}
      </div>
      <p className="text-xs text-muted">Needs review: we&apos;ll make the changes in your notes and send it back. Approved: it&apos;s good to go.</p>
    </section>
  );
}
