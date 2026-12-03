import { daysAgoISO } from "@/lib/format";
import { addTotals, mainResult, money, RESULT_KINDS, zeroTotals, type AdTotals } from "@/lib/meta/format";
import { createClient } from "@/lib/supabase/server";

/** Facebook / Instagram ads for one client: last 30 days vs the 30 before, results and cost per result, this month's campaigns. */

function Delta({ now, before, lowerIsBetter }: { now: number; before: number; lowerIsBetter?: boolean }) {
  if (!before) return null;
  const pct = Math.round(((now - before) / before) * 100);
  if (!pct) return <span className="text-xs text-muted">steady</span>;
  const good = lowerIsBetter ? pct < 0 : pct > 0;
  return <span className={`text-xs font-semibold ${good ? "text-green-d" : "text-red-700"}`}>{pct > 0 ? `▲ ${pct}%` : `▼ ${-pct}%`}</span>;
}

export async function AdsCard({ clientId }: { clientId: string }) {
  const db = await createClient();
  const { data: accounts } = await db.from("meta_accounts").select("id, name, currency").eq("client_id", clientId).eq("hidden", false);
  if (!accounts?.length) return null; // most clients don't run ads; match accounts on the Facebook Ads page
  const ids = accounts.map((a) => a.id);
  const currency = accounts[0].currency;
  const month = `${new Date().toISOString().slice(0, 7)}-01`;
  const [{ data: days }, { data: camps }] = await Promise.all([
    db.from("meta_daily").select("date, spend, impressions, clicks, link_clicks, leads, messages, purchases, purchase_value, calls").in("account", ids).gte("date", daysAgoISO(60)).limit(5000),
    db.from("meta_campaign_months").select("campaign_name, spend, link_clicks, leads, messages, purchases, calls").in("account", ids).eq("month", month).order("spend", { ascending: false }).limit(6),
  ]);
  const cut = daysAgoISO(30);
  let cur: AdTotals = zeroTotals();
  let prev: AdTotals = zeroTotals();
  for (const d of days ?? []) {
    if (d.date > cut) cur = addTotals(cur, d);
    else prev = addTotals(prev, d);
  }
  const main = mainResult(cur, prev);
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  const ctr = (t: AdTotals) => (t.impressions ? (t.link_clicks / t.impressions) * 100 : 0);
  const cpc = (t: AdTotals) => (t.link_clicks ? t.spend / t.link_clicks : 0);

  const tiles: { label: string; value: string; delta: React.ReactNode }[] = [
    { label: "Spend", value: money(cur.spend, currency), delta: <Delta now={cur.spend} before={prev.spend} /> },
    ...RESULT_KINDS.filter(([k]) => cur[k] + prev[k] > 0).map(([k, label]) => ({ label, value: n(cur[k]), delta: <Delta now={cur[k]} before={prev[k]} /> })),
    ...(main && cur[main.k] ? [{ label: `Cost per ${main.one}`, value: money(cur.spend / cur[main.k], currency, true), delta: <Delta now={cur.spend / cur[main.k]} before={prev[main.k] ? prev.spend / prev[main.k] : 0} lowerIsBetter /> }] : []),
    { label: "Link clicks", value: n(cur.link_clicks), delta: <Delta now={cur.link_clicks} before={prev.link_clicks} /> },
    { label: "Click rate", value: `${ctr(cur).toFixed(2)}%`, delta: <Delta now={ctr(cur)} before={ctr(prev)} /> },
    { label: "Cost per click", value: money(cpc(cur), currency, true), delta: <Delta now={cpc(cur)} before={cpc(prev)} lowerIsBetter /> },
  ];

  return (
    <section className="card" id="facebook-ads">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="font-semibold">Facebook Ads</h2>
        <span className="text-xs text-muted">Last 30 days vs the 30 before · {accounts.length === 1 ? accounts[0].name : `${accounts.length} ad accounts`}</span>
      </header>
      <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3 xl:grid-cols-4">
        {tiles.slice(0, 8).map((t) => (
          <div key={t.label} className="rounded-lg bg-bg p-3">
            <p className="text-xs text-muted">{t.label}</p>
            <p className="font-display text-2xl font-bold">{t.value}</p>
            {t.delta}
          </div>
        ))}
      </div>
      {camps?.length ? (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold tracking-wide text-muted uppercase">
                <th className="px-4 py-2">Campaigns this month</th>
                <th className="px-4 py-2 text-right">Spend</th>
                <th className="px-4 py-2 text-right">Link clicks</th>
                <th className="px-4 py-2 text-right">Results</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {camps.map((c) => (
                <tr key={c.campaign_name}>
                  <td className="px-4 py-2">{c.campaign_name}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{money(Number(c.spend), currency)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{n(c.link_clicks)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{n(c.leads + c.messages + c.purchases + c.calls)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="border-t border-line px-4 py-3 text-sm text-muted">No campaign spend yet this month.</p>
      )}
    </section>
  );
}
