"use client";

import { useState, useTransition } from "react";
import { setLocationClient, setLocationHidden, syncLocalFalconNow } from "./actions";

export function SyncButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ message?: string; error?: string } | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button className="btn-primary" disabled={pending} onClick={() => start(async () => setMsg(await syncLocalFalconNow()))}>
        {pending ? "Syncing..." : "Sync now"}
      </button>
      {msg && <span className={`max-w-md text-right text-xs ${msg.error ? "text-red-700" : "text-green-d"}`}>{msg.error ?? msg.message}</span>}
    </span>
  );
}

export function HideButton({ placeId, name, hidden }: { placeId: string; name: string; hidden: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button
      className={`text-xs ${hidden ? "text-green-d hover:underline" : "text-muted hover:text-red-700"}`}
      disabled={pending}
      aria-label={`${hidden ? "Restore" : "Remove"} ${name}`}
      onClick={() => {
        if (hidden || confirm(`Remove ${name} from this list? It stays in Local Falcon; the portal just stops showing it and its scans. You can restore it from Hidden at the bottom.`))
          start(() => setLocationHidden(placeId, !hidden));
      }}
    >
      {pending ? "..." : hidden ? "Restore" : "Remove"}
    </button>
  );
}

export function ClientPicker({ placeId, clientId, clients }: { placeId: string; clientId: string | null; clients: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <select
      defaultValue={clientId ?? ""}
      disabled={pending}
      onChange={(e) => start(() => setLocationClient(placeId, e.target.value || null))}
      className="field py-1 text-sm"
      aria-label="Client for this location"
    >
      <option value="">Not a client</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
