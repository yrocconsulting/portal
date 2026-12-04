import Link from "next/link";
import type { Metadata } from "next";
import { WhiteLabelBadge } from "@/components/badges";
import { requireStaff, staffName } from "@/lib/auth";
import { daysAgoISO, timeAgo } from "@/lib/format";
import { addTotals, money, zeroTotals, type AdTotals } from "@/lib/meta/format";
import { createClient } from "@/lib/supabase/server";
import { ClientPicker, ConnectForm, DisconnectButton, HideButton, HideUnmatchedButton, SyncButton } from "./parts";

export const metadata: Metadata = { title: "Facebook Ads" };
export const maxDuration = 300;

type Conn = { name: string | null; connected_at: string; connected_by: string | null; last_sync?: string; last_error?: string | null };

/** Meta ad accounts the connected system user can read, which client each belongs to, and the last 30 days. */
export default async function AdsPage() {
  const me = await requireStaff();
  const isAdmin = me.role === "admin";
  const db = await createClient();
  const [{ data: setting }, { data: accounts }, { data: clients }, { data: staff }, { data: days }] = await Promise.all([
    isAdmin ? db.from("app_settings").select("value").eq("key", "meta_ads").maybeSingle() : Promise.resolve({ data: null }),
    db.from("meta_accounts").select("id, name, currency, status, business_name, client_id, matched_by, hidden, last_synced_at, last_error, client:clients(id, name, white_label)").order("name"),
    db.from("clients").select("id, name").neq("status", "former").order("name"),
    db.from("staff").select("id, full_name, email"),
    db.from("meta_daily").select("account, spend, impressions, clicks, link_clicks, leads, messages, purchases, purchase_value, calls").gte("date", daysAgoISO(30)).limit(20000),
  ]);
  const conn = (setting?.value as Conn | undefined) ?? null;
  const totals = new Map<string, AdTotals>();
  for (const d of days ?? []) totals.set(d.account, addTotals(totals.get(d.account) ?? zeroTotals(), d));
  const shown = (accounts ?? []).filter((a) => !a.hidden);
  const hidden = (accounts ?? []).filter((a) => a.hidden);
  const unmatched = shown.filter((a) => !a.client_id).length;
  const who = (id: string | null) => staffName((staff ?? []).find((s) => s.id === id));

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Facebook Ads</h1>
        <p className="max-w-3xl text-sm text-muted">
          Facebook and Instagram ad results for clients, from Meta. Read only: the portal never changes ads or budgets. Synced daily.
        </p>
      </div>

      {isAdmin && (
        <section className="card space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-4 text-sm">
            <div>
              {conn ? (
                <>
                  <p className="font-semibold">
                    <span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${conn.last_error ? "bg-amber-500" : "bg-green-d"}`} />
                    Connected{conn.name ? ` as ${conn.name}` : ""}
                  </p>
                  <p className="text-muted">
                    Connected {timeAgo(conn.connected_at)}
                    {conn.connected_by ? ` by ${who(conn.connected_by)}` : ""}
                    {conn.last_sync ? ` · last synced ${timeAgo(conn.last_sync)}` : ""}
                  </p>
                  {conn.last_error && <p className="mt-1 text-red-700">{conn.last_error}</p>}
                </>
              ) : (
                <>
                  <p className="font-semibold">
                    <span className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle" />
                    Not connected
                  </p>
                  <p className="max-w-2xl text-muted">
                    In Meta Business Settings, create a system user, give it the ad accounts (view performance), generate a token with the ads_read permission and paste it here. It&apos;s
                    stored encrypted.
                  </p>
                </>
              )}
            </div>
            {conn && (
              <div className="flex items-start gap-3">
                <DisconnectButton />
                <SyncButton />
              </div>
            )}
          </div>
          <ConnectForm connected={!!conn} />
        </section>
      )}

      <section className="card overflow-x-auto">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-semibold">Ad accounts ({shown.length})</h2>
          {unmatched > 0 && (
            <span className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-amber-700">{unmatched} not matched to a client</span>
              {isAdmin && <HideUnmatchedButton count={unmatched} />}
            </span>
          )}
        </header>
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Ad account</th>
              <th className="px-4 py-2 font-medium">Client</th>
              <th className="px-4 py-2 text-right font-medium" title="Last 30 days">Spend</th>
              <th className="px-4 py-2 text-right font-medium" title="Last 30 days">Link clicks</th>
              <th className="px-4 py-2 text-right font-medium" title="Last 30 days: leads, messages, purchases and calls">Results</th>
              <th className="px-4 py-2 font-medium">Synced</th>
              {isAdmin && <th className="px-4 py-2" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {shown.map((a) => {
              const c = a.client as unknown as { id: string; name: string; white_label: boolean } | null;
              const t = totals.get(a.id) ?? zeroTotals();
              const res = t.leads + t.messages + t.purchases + t.calls;
              return (
                <tr key={a.id}>
                  <td className="px-4 py-2">
                    <p className="font-medium">{a.name}</p>
                    <p className="text-xs text-muted">
                      {a.id.replace(/^act_/, "")}
                      {a.business_name ? ` · ${a.business_name}` : ""}
                      {a.status && a.status !== 1 ? " · not active" : ""}
                    </p>
                  </td>
                  <td className="px-4 py-2">
                    {isAdmin ? (
                      <ClientPicker id={a.id} clientId={a.client_id} clients={clients ?? []} />
                    ) : c ? (
                      <Link href={`/clients/${c.id}`} className="hover:text-green-d">
                        {c.name}
                      </Link>
                    ) : (
                      <span className="text-muted/60">Not a client</span>
                    )}
                    {c?.white_label && (
                      <span className="ml-2 align-middle">
                        <WhiteLabelBadge />
                      </span>
                    )}
                    {a.client_id && <p className="mt-0.5 text-[11px] text-muted">{a.matched_by === "admin" ? "Chosen by an admin" : "Matched by name"}</p>}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(t.spend, a.currency)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{t.link_clicks.toLocaleString("en-US")}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{res.toLocaleString("en-US")}</td>
                  <td className="px-4 py-2 text-xs text-muted">
                    {a.last_synced_at ? timeAgo(a.last_synced_at) : "not yet"}
                    {a.last_error && <span className="block text-red-700">{a.last_error}</span>}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-2 text-right">
                      <HideButton id={a.id} name={a.name} hidden={false} />
                    </td>
                  )}
                </tr>
              );
            })}
            {!shown.length && (
              <tr>
                <td colSpan={isAdmin ? 7 : 6} className="px-4 py-8 text-center text-muted">
                  No ad accounts yet. {isAdmin ? "Connect the Meta token above." : "An admin needs to connect Meta."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {hidden.length > 0 && (
          <details className="border-t border-line" data-hidden-accounts>
            <summary className="cursor-pointer px-4 py-3 text-sm text-muted hover:text-ink">Hidden ({hidden.length})</summary>
            <ul className="divide-y divide-line border-t border-line">
              {hidden.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                  <span>{a.name}</span>
                  {isAdmin && <HideButton id={a.id} name={a.name} hidden />}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}
