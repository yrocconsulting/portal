// Stand-in for the Meta Graph / Marketing API (port 4060). Point the portal at it with
// META_GRAPH_BASE=http://127.0.0.1:4060 (plus META_APP_ID=test-app, META_APP_SECRET=test-secret).
// Tokens: "tok-1" (pasted), "tok-2" (after a refresh). Three ad accounts: FrigiServe (matched by name),
// an internal account and an old one. Daily numbers grow over time; lead rows also carry the pixel lead
// type so double counting would show. GET /__test/state, POST /__test/expire (token stops working).
const http = require("http");
const crypto = require("crypto");
const state = { calls: [], expired: false, refreshed: 0 };
const ACCOUNTS = [
  { id: "act_111", account_id: "111", name: "FrigiServe Cold Storage - Ads", currency: "USD", account_status: 1, business: { name: "Yroc Consulting" } },
  { id: "act_222", account_id: "222", name: "Yroc Internal Testing", currency: "USD", account_status: 1, business: { name: "Yroc Consulting" } },
  { id: "act_333", account_id: "333", name: "Old Pizza Promo 2023", currency: "USD", account_status: 2 },
];
const day = 86400000;
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const dayNum = (s) => Math.floor(Date.parse(s + "T12:00:00Z") / day);
// Per-day numbers for an account (0 for the internal/old ones). Grows about 1% a week.
function daily(acc, d) {
  if (acc !== "act_111") return null;
  const g = 1 + (d - 20300) / 700;
  const spend = +(40 * g).toFixed(2);
  const impressions = Math.round(3000 * g);
  const link = Math.round(60 * g);
  const leads = Math.round(2 * g + (d % 3 === 0 ? 1 : 0));
  return { spend, impressions, clicks: link + 20, link, leads, messages: d % 4 === 0 ? 1 : 0, purchases: d % 10 === 0 ? 1 : 0, value: d % 10 === 0 ? 120 : 0 };
}
const row = (acc, from, to, extra = {}) => {
  let s = 0, imp = 0, cl = 0, lk = 0, ld = 0, ms = 0, pu = 0, val = 0;
  for (let d = dayNum(from); d <= dayNum(to); d++) {
    const x = daily(acc, d);
    if (!x) continue;
    s += x.spend; imp += x.impressions; cl += x.clicks; lk += x.link; ld += x.leads; ms += x.messages; pu += x.purchases; val += x.value;
  }
  if (!imp) return null;
  return {
    date_start: from, date_stop: to, spend: s.toFixed(2), impressions: String(imp), clicks: String(cl), inline_link_clicks: String(lk),
    actions: [
      { action_type: "link_click", value: String(lk) },
      { action_type: "lead", value: String(ld) },
      { action_type: "offsite_conversion.fb_pixel_lead", value: String(ld) },
      ...(ms ? [{ action_type: "onsite_conversion.messaging_conversation_started_7d", value: String(ms) }] : []),
      ...(pu ? [{ action_type: "omni_purchase", value: String(pu) }, { action_type: "offsite_conversion.fb_pixel_purchase", value: String(pu) }] : []),
    ],
    action_values: pu ? [{ action_type: "omni_purchase", value: String(val) }] : [],
    ...extra,
  };
};
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const page = (res, u, list) => {
  const limit = Math.min(Number(u.searchParams.get("limit") || 25), 50); // smaller pages than asked, so paging is tested
  const off = Number(u.searchParams.get("after") || 0);
  const next = off + limit < list.length ? (() => { const n = new URL(u); n.searchParams.set("after", String(off + limit)); return "http://127.0.0.1:4060" + n.pathname + n.search; })() : undefined;
  send(res, 200, { data: list.slice(off, off + limit), paging: next ? { next } : {} });
};
http.createServer((req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:4060");
  if (u.pathname === "/__test/state") return send(res, 200, { ...state, calls: state.calls.length, paths: [...new Set(state.calls)] });
  if (u.pathname === "/__test/expire") { state.expired = true; return send(res, 200, { ok: true }); }
  if (u.pathname === "/__test/no-business-management") { state.noBusinessMgmt = true; return send(res, 200, { ok: true }); }
  const m = u.pathname.match(/^\/v[\d.]+(\/.*)$/);
  if (!m) return send(res, 404, { error: { message: "no version in path" } });
  const path = m[1];
  state.calls.push(req.method + " " + path.replace(/act_\d+/, "act_X"));
  if (req.method !== "GET") return send(res, 400, { error: { message: "the portal must only read" } });
  const token = u.searchParams.get("access_token");
  if (path === "/oauth/access_token") {
    if (u.searchParams.get("client_secret") !== "test-secret") return send(res, 400, { error: { message: "bad secret", code: 1 } });
    state.refreshed++;
    return send(res, 200, { access_token: "tok-2", token_type: "bearer", expires_in: 5184000 });
  }
  if (state.expired || !["tok-1", "tok-2"].includes(token)) return send(res, 400, { error: { message: "Error validating access token", type: "OAuthException", code: 190 } });
  const pr = u.searchParams.get("appsecret_proof");
  if (pr && pr !== crypto.createHmac("sha256", "test-secret").update(token).digest("hex")) return send(res, 400, { error: { message: "Invalid appsecret_proof", code: 100 } });
  if (path === "/me") return send(res, 200, { id: "sysuser-1", name: "Yroc Portal Reader" });
  if (path === "/me/adaccounts") {
    // Tokens without business_management can't read the business field (like a token from Graph API Explorer).
    if (state.noBusinessMgmt && /business/.test(u.searchParams.get("fields") || "")) return send(res, 400, { error: { message: "(#100) Requires business_management permission to access the field", code: 100 } });
    return page(res, u, state.noBusinessMgmt ? ACCOUNTS.map(({ business, ...a }) => a) : ACCOUNTS);
  }
  const ins = path.match(/^\/(act_\d+)\/insights$/);
  if (ins) {
    const acc = ins[1];
    const tr = JSON.parse(u.searchParams.get("time_range") || "{}");
    if (!tr.since || !tr.until) return send(res, 400, { error: { message: "time_range required", code: 100 } });
    const inc = u.searchParams.get("time_increment");
    const level = u.searchParams.get("level");
    const out = [];
    if (inc === "1") {
      for (let d = dayNum(tr.since); d <= dayNum(tr.until); d++) { const r = row(acc, ymd(d * day), ymd(d * day)); if (r) out.push(r); }
    } else if (inc === "monthly") {
      let cur = tr.since.slice(0, 7) + "-01";
      while (cur <= tr.until) {
        const next = new Date(Date.UTC(+cur.slice(0, 4), +cur.slice(5, 7), 1)).toISOString().slice(0, 10);
        const from = cur < tr.since ? tr.since : cur;
        const to = ymd(Date.parse(next + "T12:00:00Z") - day) > tr.until ? tr.until : ymd(Date.parse(next + "T12:00:00Z") - day);
        if (level === "campaign") {
          const base = row(acc, from, to);
          if (base) {
            const split = (r, f, id, name) => ({ ...r, campaign_id: id, campaign_name: name, spend: (Number(r.spend) * f).toFixed(2), impressions: String(Math.round(Number(r.impressions) * f)), inline_link_clicks: String(Math.round(Number(r.inline_link_clicks) * f)), actions: r.actions.map((a) => ({ ...a, value: String(Math.round(Number(a.value) * f)) })) });
            out.push(split(base, 0.7, "c1", "Cold Storage Leads - Fort Worth"), split(base, 0.3, "c2", "Retargeting - Site Visitors"));
          }
        } else {
          const base = row(acc, from, to);
          if (base) out.push({ date_start: from, date_stop: to, reach: String(Math.round(Number(base.impressions) / 2.4)), frequency: "2.4" });
        }
        cur = next;
      }
    }
    return page(res, u, out);
  }
  send(res, 404, { error: { message: "mock-meta: no route " + path } });
}).listen(4060, "127.0.0.1", () => console.log("mock-meta on 4060"));
