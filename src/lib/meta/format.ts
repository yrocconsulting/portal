/** Formatting shared by the portal pages and the client report (no server-only imports). */
export const money = (n: number, currency: string | null | undefined, cents = false) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD", maximumFractionDigits: cents ? 2 : 0, minimumFractionDigits: cents ? 2 : 0 }).format(n || 0);

export type AdTotals = { spend: number; impressions: number; clicks: number; link_clicks: number; leads: number; messages: number; purchases: number; purchase_value: number; calls: number };
export const zeroTotals = (): AdTotals => ({ spend: 0, impressions: 0, clicks: 0, link_clicks: 0, leads: 0, messages: 0, purchases: 0, purchase_value: 0, calls: 0 });
export function addTotals(a: AdTotals, d: Partial<AdTotals>): AdTotals {
  return {
    spend: a.spend + Number(d.spend ?? 0),
    impressions: a.impressions + Number(d.impressions ?? 0),
    clicks: a.clicks + Number(d.clicks ?? 0),
    link_clicks: a.link_clicks + Number(d.link_clicks ?? 0),
    leads: a.leads + Number(d.leads ?? 0),
    messages: a.messages + Number(d.messages ?? 0),
    purchases: a.purchases + Number(d.purchases ?? 0),
    purchase_value: a.purchase_value + Number(d.purchase_value ?? 0),
    calls: a.calls + Number(d.calls ?? 0),
  };
}

/** The results this account produces (only kinds with any results), most first. */
export const RESULT_KINDS = [
  ["leads", "Leads", "lead"],
  ["messages", "Messages started", "message"],
  ["purchases", "Purchases", "purchase"],
  ["calls", "Calls", "call"],
] as const;
export function mainResult(t: AdTotals, also?: AdTotals | null) {
  const ranked = RESULT_KINDS.map(([k, label, one]) => ({ k, label, one, n: t[k] + (also?.[k] ?? 0) })).filter((r) => r.n > 0);
  return ranked.sort((a, b) => b.n - a.n)[0] ?? null;
}
