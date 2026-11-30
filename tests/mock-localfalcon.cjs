// Stand-in for the Local Falcon API (port 4050). Point the portal at it with
// LOCALFALCON_API_BASE=http://127.0.0.1:4050 LOCALFALCON_API_KEY=test-lf-key.
// Two locations: FrigiServe (frigiserve.com, matched by website) and a bakery that isn't a client.
// FrigiServe has 3 keywords scanned weekly for 30 weeks (SoLV climbing), so listing pages via next_token.
// POST /__test/scan adds a new scan; GET /__test/state shows calls.
const http = require("http");
const state = { calls: [], scans: [] };
const W = 7 * 86400;
const now = Math.floor(Date.now() / 1000);
const LOCS = [
  { id: "1", platform: "google", place_id: "ChIJfrigi", name: "FrigiServe Cold Storage", address: "100 Ice Rd, Fort Worth, TX", url: "https://www.frigiserve.com/", gbp_linked: false, gbp_location_id: false },
  { id: "2", platform: "google", place_id: "ChIJbakery", name: "Corner Bakery Test", address: "5 Main St", url: "https://bakery.example/", gbp_linked: false, gbp_location_id: false },
];
const KW = [["cold storage fort worth", 20, 2.2], ["blast freezing near me", 5, 1.5], ["food warehouse", 40, -0.5]];
let n = 0;
for (let w = 29; w >= 0; w--) {
  for (const [kw, base, slope] of KW) {
    const i = 29 - w;
    const solv = Math.max(0, Math.min(100, base + slope * i));
    state.scans.push(scan("ChIJfrigi", kw, now - w * W - 3600, solv));
  }
}
state.scans.push(scan("ChIJbakery", "bakery near me", now - 2 * W, 60));
function scan(place, kw, ts, solv) {
  const key = `rk${(++n).toString(16).padStart(6, "0")}`;
  const loc = LOCS.find((l) => l.place_id === place);
  return {
    id: key, report_key: key, timestamp: String(ts), date: new Date(ts * 1000).toLocaleString("en-US"), type: "campaign", platform: "google", place_id: place,
    location: { place_id: place, name: loc.name, address: loc.address, url: loc.url }, keyword: kw, lat: "32.75", lng: "-97.33", grid_size: "7", radius: "3", measurement: "mi",
    data_points: "49", found_in: String(Math.round((49 * Math.min(100, solv + 30)) / 100)), arp: (8 - solv / 20).toFixed(2), atrp: (18 - solv / 7).toFixed(2), solv: solv.toFixed(2),
    image: `http://127.0.0.1:4050/img/${key}.svg`, heatmap: `http://127.0.0.1:4050/heatmap/${key}.svg`, pdf: "", public_url: `http://127.0.0.1:4050/scan-report/${key}/`,
  };
}
const send = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
function heatmap(key) {
  const s = state.scans.find((x) => x.report_key === key);
  const solv = s ? Number(s.solv) : 0;
  let cells = "";
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 7; x++) {
      const d = Math.hypot(x - 3, y - 3);
      const good = d * 18 < solv + 10;
      cells += `<circle cx="${30 + x * 40}" cy="${30 + y * 40}" r="15" fill="${good ? "#2fb344" : d * 18 < solv + 40 ? "#f59f00" : "#d63939"}"/>`;
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300"><rect width="300" height="300" fill="#e8eef3"/>${cells}</svg>`;
}
http
  .createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (u.pathname.startsWith("/heatmap/") || u.pathname.startsWith("/img/")) {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end(heatmap(u.pathname.split("/").pop().replace(".svg", "")));
      }
      if (u.pathname === "/__test/state") return send(res, 200, { calls: state.calls, scans: state.scans.length });
      if (u.pathname === "/__test/scan") {
        const r = JSON.parse(body || "{}");
        state.scans.push(scan("ChIJfrigi", r.keyword ?? "cold storage fort worth", now + 60, r.solv ?? 90));
        return send(res, 200, { ok: true });
      }
      const f = new URLSearchParams(body);
      state.calls.push({ path: u.pathname, start_date: f.get("start_date"), next_token: f.get("next_token") });
      if (f.get("api_key") !== "test-lf-key") return send(res, 401, { code: 401, success: false, message: "Invalid API key" });
      if (/run-scan|search|campaigns\/(create|run)/.test(u.pathname)) return send(res, 400, { success: false, message: "the portal must never run scans" });
      const limit = Math.min(40, Number(f.get("limit") || 10)); // smaller pages than asked, so paging is tested
      const off = Number(f.get("next_token") || 0);
      const page = (list, key) => {
        const items = list.slice(off, off + limit);
        const more = off + limit < list.length;
        return send(res, 200, { code: 200, success: true, message: false, data: { count: items.length, next_token: more ? String(off + limit) : "", [key]: items } });
      };
      if (u.pathname === "/v1/locations/") return page(LOCS, "locations");
      if (u.pathname === "/v1/reports/") {
        let list = [...state.scans].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
        const sd = f.get("start_date");
        if (sd) {
          const [m, d, y] = sd.split("/").map(Number);
          const t = Date.UTC(y, m - 1, d) / 1000;
          list = list.filter((s) => Number(s.timestamp) >= t);
        }
        return page(list, "reports");
      }
      send(res, 404, { success: false, message: `mock-localfalcon: no route ${u.pathname}` });
    });
  })
  .listen(4050, "127.0.0.1", () => console.log("mock-localfalcon on 4050"));
