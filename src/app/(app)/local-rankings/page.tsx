import Link from "next/link";
import type { Metadata } from "next";
import { WhiteLabelBadge } from "@/components/badges";
import { requireStaff } from "@/lib/auth";
import { fmtDate, timeAgo } from "@/lib/format";
import { lfConfigured } from "@/lib/localfalcon/api";
import { createClient } from "@/lib/supabase/server";
import { ClientPicker, SyncButton } from "./parts";

export const metadata: Metadata = { title: "Local rankings" };
export const maxDuration = 300;

type SyncState = { last_sync?: string; last_error?: string | null };

/** Local Falcon locations (map rank grids), which client each belongs to, and their latest scans. */
export default async function LocalRankingsPage() {
  const me = await requireStaff();
  const isAdmin = me.role === "admin";
  const db = await createClient();
  const [{ data: setting }, { data: locs }, { data: clients }, { data: scans }] = await Promise.all([
    isAdmin ? db.from("app_settings").select("value").eq("key", "lf_sync").maybeSingle() : Promise.resolve({ data: null }),
    db.from("lf_locations").select("place_id, name, address, website, client_id, matched_by, client:clients(id, name, white_label)").order("name"),
    db.from("clients").select("id, name").neq("status", "former").order("name"),
    db.from("lf_scans").select("place_id, keyword, scanned_at, solv").order("scanned_at", { ascending: false }).limit(5000),
  ]);
  const sync = (setting?.value as SyncState | undefined) ?? null;
  const configured = lfConfigured();
  const per = new Map<string, { scans: number; keywords: Set<string>; latest: string | null }>();
  for (const s of scans ?? []) {
    const p = per.get(s.place_id) ?? { scans: 0, keywords: new Set<string>(), latest: null };
    p.scans++;
    p.keywords.add(s.keyword.toLowerCase());
    p.latest ??= s.scanned_at;
    per.set(s.place_id, p);
  }
  const unmatched = (locs ?? []).filter((l) => !l.client_id).length;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Local rankings</h1>
        <p className="max-w-3xl text-sm text-muted">
          Map rank grids from Local Falcon: where each client shows up in Google Maps around their location, scan by scan. The portal only reads scans; it never runs one, so no
          credits are used. Synced daily.
        </p>
      </div>

      {isAdmin && (
        <section className="card flex flex-wrap items-start justify-between gap-4 p-4">
          <div className="text-sm">
            {!configured ? (
              <>
                <p className="font-semibold">
                  <span className="mr-2 inline-block h-2 w-2 rounded-full bg-amber-500 align-middle" />
                  Local Falcon isn&apos;t set up
                </p>
                <p className="text-muted">Add LOCALFALCON_API_KEY in Vercel (Local Falcon: API Credentials), then redeploy.</p>
              </>
            ) : (
              <>
                <p className="font-semibold">
                  <span className={`mr-2 inline-block h-2 w-2 rounded-full align-middle ${sync?.last_error ? "bg-amber-500" : "bg-green-d"}`} />
                  Local Falcon connected
                </p>
                <p className="text-muted">{sync?.last_sync ? `Last synced ${timeAgo(sync.last_sync)}` : "Not synced yet. Click Sync now."}</p>
                {sync?.last_error && <p className="mt-1 text-red-700">{sync.last_error}</p>}
              </>
            )}
          </div>
          {configured && <SyncButton />}
        </section>
      )}

      <section className="card overflow-x-auto">
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-semibold">Locations ({(locs ?? []).length})</h2>
          {unmatched > 0 && <span className="text-xs text-amber-700">{unmatched} not matched to a client</span>}
        </header>
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">Location</th>
              <th className="px-4 py-2 font-medium">Client</th>
              <th className="px-4 py-2 text-right font-medium">Keywords</th>
              <th className="px-4 py-2 text-right font-medium">Scans</th>
              <th className="px-4 py-2 font-medium">Latest scan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(locs ?? []).map((l) => {
              const c = l.client as unknown as { id: string; name: string; white_label: boolean } | null;
              const p = per.get(l.place_id);
              return (
                <tr key={l.place_id}>
                  <td className="px-4 py-2">
                    <p className="font-medium">{l.name}</p>
                    <p className="text-xs text-muted">{l.address ?? l.website ?? ""}</p>
                  </td>
                  <td className="px-4 py-2">
                    {isAdmin ? (
                      <ClientPicker placeId={l.place_id} clientId={l.client_id} clients={clients ?? []} />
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
                    {l.client_id && (
                      <p className="mt-0.5 text-[11px] text-muted">{l.matched_by === "admin" ? "Chosen by an admin" : l.matched_by === "gbp" ? "Matched by Business Profile" : "Matched by website"}</p>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">{p?.keywords.size ?? 0}</td>
                  <td className="px-4 py-2 text-right">{p?.scans ?? 0}</td>
                  <td className="px-4 py-2 text-xs text-muted">{p?.latest ? fmtDate(p.latest) : "none yet"}</td>
                </tr>
              );
            })}
            {!locs?.length && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted">
                  No locations yet. {isAdmin ? (configured ? "Click Sync now." : "Add the API key first.") : "An admin needs to sync Local Falcon."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
