"use client";

import { useState, useTransition } from "react";
import { setLocationClient, syncLocalFalconNow } from "./actions";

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
