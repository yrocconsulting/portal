"use client";

import { useActionState, useState, useTransition } from "react";
import { connectMeta, disconnectMeta, hideUnmatchedAdAccounts, setAdAccountClient, setAdAccountHidden, syncMetaNow } from "./actions";

export function ConnectForm({ connected }: { connected: boolean }) {
  const [state, action, pending] = useActionState(connectMeta, {});
  return (
    <form action={action} className="flex w-full flex-wrap items-start gap-2">
      <input
        name="token"
        type="password"
        autoComplete="off"
        placeholder={connected ? "Paste a new token to replace the current one" : "Paste the system user access token"}
        className="field min-w-0 flex-1 font-mono text-xs"
        aria-label="Meta access token"
      />
      <button className={connected ? "btn-ghost" : "btn-green"} disabled={pending}>
        {pending ? "Checking..." : connected ? "Replace token" : "Connect"}
      </button>
      {state.error && <p className="w-full text-sm text-red-700">{state.error}</p>}
      {state.ok && <p className="w-full text-sm text-green-d">Connected. The first sync runs now and can take a few minutes; refresh to see ad accounts.</p>}
    </form>
  );
}

export function SyncButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ message?: string; error?: string } | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button className="btn-primary" disabled={pending} onClick={() => start(async () => setMsg(await syncMetaNow()))}>
        {pending ? "Syncing..." : "Sync now"}
      </button>
      {msg && <span className={`max-w-md text-right text-xs ${msg.error ? "text-red-700" : "text-green-d"}`}>{msg.error ?? msg.message}</span>}
    </span>
  );
}

export function DisconnectButton() {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn-ghost text-xs text-red-700"
      disabled={pending}
      onClick={() => {
        if (confirm("Disconnect Meta? Synced numbers stay; nothing new comes in until you connect again.")) start(() => disconnectMeta());
      }}
    >
      Disconnect
    </button>
  );
}

export function ClientPicker({ id, clientId, clients }: { id: string; clientId: string | null; clients: { id: string; name: string }[] }) {
  const [pending, start] = useTransition();
  return (
    <select defaultValue={clientId ?? ""} disabled={pending} onChange={(e) => start(() => setAdAccountClient(id, e.target.value || null))} className="field py-1 text-sm" aria-label="Client for this ad account">
      <option value="">Not a client</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function HideUnmatchedButton({ count }: { count: number }) {
  const [pending, start] = useTransition();
  return (
    <button
      className="btn-ghost py-1 text-xs"
      disabled={pending}
      onClick={() => {
        if (confirm(`Remove all ${count} ad account${count === 1 ? "" : "s"} not matched to a client? They stay in Meta; the portal stops showing and syncing them. You can restore any of them from Hidden.`))
          start(() => hideUnmatchedAdAccounts());
      }}
    >
      {pending ? "Removing..." : `Remove all ${count} not matched to a client`}
    </button>
  );
}

export function HideButton({ id, name, hidden }: { id: string; name: string; hidden: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button
      className={`text-xs ${hidden ? "text-green-d hover:underline" : "text-muted hover:text-red-700"}`}
      disabled={pending}
      aria-label={`${hidden ? "Restore" : "Remove"} ${name}`}
      onClick={() => {
        if (hidden || confirm(`Remove ${name} from this list? It stays in Meta; the portal just stops showing and syncing it. You can restore it from Hidden.`))
          start(() => setAdAccountHidden(id, !hidden));
      }}
    >
      {pending ? "..." : hidden ? "Restore" : "Remove"}
    </button>
  );
}
