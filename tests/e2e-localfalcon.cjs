// Local Falcon: sync locations and scans (paged), match to clients, the Local rankings page, the client
// card with heat maps, the Growth chart, monthly report results and the client report section, and that
// the portal never runs scans. Run after tests/e2e.cjs (FrigiServe exists) with tests/mock-localfalcon.cjs.
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const BASE = "http://127.0.0.1:3000";
const MAIL = "http://127.0.0.1:54324";
const LF = "http://127.0.0.1:4050";
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const ok = (c, m) => {
  if (!c) throw new Error("ASSERT: " + m);
  console.log("• ok:", m);
};
const sql = (q) => execSync(`psql ${DB} -qtAc "${q.replace(/"/g, '\\"')}"`).toString().trim();

async function signIn(page, email) {
  await fetch(`${MAIL}/api/v1/messages`, { method: "DELETE" });
  await page.goto(BASE + "/login");
  await page.fill("input[name=email]", email);
  await page.click("text=Email me a sign in link");
  await page.waitForSelector("text=Check your inbox");
  for (let i = 0; i < 30; i++) {
    const r = await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent("to:" + email)}&limit=1`).then((r) => r.json());
    if (r.messages?.[0]) {
      const m = await fetch(`${MAIL}/api/v1/message/${r.messages[0].ID}`).then((r) => r.json());
      const href = m.HTML.match(/href="([^"]+verify[^"]+)"/)?.[1];
      if (href) {
        await page.goto(href.replace(/&amp;/g, "&"));
        await page.waitForLoadState("networkidle");
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("no sign in email");
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const frigi = sql("select id from clients where name='FrigiServe Cold Storage'");
  sql(`update clients set package_id=coalesce(package_id, (select id from packages where name='Search Growth')) where id='${frigi}'`);

  // 1. Members see the page, not the sync button.
  await signIn(page, "member@yroc.test");
  await page.goto(BASE + "/local-rankings");
  ok(await page.isVisible("h1:has-text('Local rankings')"), "Local rankings page for staff");
  ok((await page.locator("button:has-text('Sync now')").count()) === 0, "only admins can sync");

  // 2. Admin syncs: locations and every scan (several pages).
  await signIn(page, "admin@yroc.test");
  await page.goto(BASE + "/local-rankings");
  ok(await page.isVisible("text=Local Falcon connected"), "shows connected when the key is set");
  await page.click("button:has-text('Sync now')");
  await page.waitForSelector("text=/Synced 2 locations and \\d+ scans/", { timeout: 60000 }); // the daily cron in earlier tests may have synced already
  ok(sql("select count(*) from lf_scans") === "91", "all scans stored (paged through next_token)");
  const calls = (await fetch(`${LF}/__test/state`).then((r) => r.json())).calls;
  ok(calls.some((c) => c.path === "/v1/reports/" && c.next_token), "followed next_token");
  ok(calls.every((c) => /^\/v1\/(locations|reports)\/([A-Za-z0-9]+\/)?$/.test(c.path)), "only read endpoints called (never runs scans)");
  ok(Number(sql("select count(*) from lf_scans where details_at is not null")) >= 80, "full reports fetched for the newest scans (a batch per sync)");
  const comp = JSON.parse(sql("select competitors::text from lf_scans where keyword='cold storage fort worth' order by scanned_at desc limit 1"));
  ok(comp.length === 12 && comp.some((c) => c.self), "competitor summary stored, client flagged");
  ok(sql("select client_id from lf_locations where place_id='ChIJfrigi'") === frigi && sql("select matched_by from lf_locations where place_id='ChIJfrigi'") === "domain", "FrigiServe matched by website");
  ok(sql("select coalesce(client_id::text,'none') from lf_locations where place_id='ChIJbakery'") === "none", "unknown business stays unmatched");
  await page.reload();
  ok((await page.locator("tr", { hasText: "100 Ice Rd" }).innerText()).includes("90"), "locations table shows scan counts");

  // 3. Admin picks a client for the unmatched one; sync keeps it.
  await page.locator("tr", { hasText: "Corner Bakery Test" }).locator("select").selectOption(frigi);
  await page.waitForTimeout(800);
  ok(sql("select matched_by from lf_locations where place_id='ChIJbakery'") === "admin", "admin choice saved");

  // 3b. Remove a location the account uses for other things: hidden, unmatched, scans no longer pulled; restore brings it back.
  page.once("dialog", (d) => d.accept());
  await page.locator("tr", { hasText: "Corner Bakery Test" }).locator("button:has-text('Remove')").click();
  await page.waitForSelector("summary:has-text('Hidden (1)')");
  ok((await page.locator("tbody tr", { hasText: "Corner Bakery Test" }).count()) === 0, "removed location leaves the list");
  ok(sql("select hidden::text || coalesce(client_id::text,'none') from lf_locations where place_id='ChIJbakery'") === "truenone", "hidden and unmatched");
  await page.click("button:has-text('Sync now')");
  await page.waitForSelector("text=/Synced 2 locations/");
  ok(sql("select hidden::text from lf_locations where place_id='ChIJbakery'") === "true", "sync keeps it hidden");
  await page.click("summary:has-text('Hidden (1)')");
  await page.click("[data-hidden-locations] button:has-text('Restore')");
  await page.waitForSelector("tbody tr:has-text('Corner Bakery Test')");
  ok(sql("select hidden::text from lf_locations where place_id='ChIJbakery'") === "false", "restore brings it back");
  await page.locator("tr", { hasText: "Corner Bakery Test" }).locator("select").selectOption(frigi);
  await page.waitForTimeout(800);

  // 4. Daily cron: only recent scans again, and picks up a new one.
  await fetch(`${LF}/__test/scan`, { method: "POST", body: JSON.stringify({ keyword: "cold storage fort worth", solv: 92 }) });
  await fetch(`${LF}/__test/scan`, { method: "POST", body: JSON.stringify({ keyword: "pallet storage", solv: 10, processing: true }) });
  const cron = await fetch(`${BASE}/api/cron/daily`, { headers: { authorization: "Bearer test-cron-secret" } }).then((r) => r.json());
  ok(cron.localFalcon?.newScans === 2 && cron.localFalcon.scans < 20 && !cron.localFalcon.errors.length, "cron fetches recent scans only and finds the new one: " + JSON.stringify(cron.localFalcon));
  ok(sql("select matched_by from lf_locations where place_id='ChIJbakery'") === "admin", "sync keeps the admin's choice");
  ok(sql("select count(*) from lf_scans where keyword='pallet storage' and details_at is null") === "1", "a scan Local Falcon is still processing waits for the next sync");
  await page.locator("tr", { hasText: "Corner Bakery Test" }).locator("select").selectOption("");
  await page.waitForTimeout(800);

  // 5. Client page: latest scan per keyword with heat map and change.
  await page.goto(`${BASE}/clients/${frigi}`);
  const cards = page.locator("#local-rankings [data-scan]");
  ok((await cards.count()) === 4, "one card per keyword");
  const first = await cards.filter({ hasText: "cold storage fort worth" }).innerText();
  ok(first.includes("cold storage fort worth") && first.includes("92%") && first.includes("▲"), "latest scan with SoLV and change: " + first.replace(/\s+/g, " ").slice(0, 120));
  ok(await page.evaluate(() => { const i = document.querySelector("#local-rankings img"); return !!i && i.complete && i.naturalWidth > 0; }), "heat map image loads");

  // 5b. Scan details: the map, history, grid breakdown, competitors, explanation.
  await cards.filter({ hasText: "cold storage fort worth" }).locator("a:has-text('Details')").click();
  await page.waitForURL(/\/local\/rk[0-9a-f]+$/);
  ok(await page.evaluate(() => { const i = document.querySelector("main img"); return !!i && i.complete && i.naturalWidth > 0; }), "scan page shows the map");
  ok((await page.locator("nav[aria-label='Scans of this keyword'] li").count()) === 31, "timeline of every scan of this keyword");
  const detail = await page.textContent("main");
  ok(/Top 3\s*\d+/.test(detail) && detail.includes("Not in top 20") && detail.includes("Coverage"), "grid points by rank and coverage");
  ok((await page.locator("tr:has-text('Client')").count()) === 1 && detail.includes("Frost Warehouse"), "who shows up, with the client highlighted");
  ok(detail.includes("What am I looking at?"), "plain-English explanation");
  ok(/▲ [\d.]+ pts vs last scan/.test(detail), "change vs the previous scan");
  await page.locator("nav[aria-label='Scans of this keyword'] li a").last().click();
  await page.waitForURL(/\/local\/rk[0-9a-f]+$/);
  ok((await page.locator("nav[aria-label='Scans of this keyword'] [aria-current=page]").innerText()).length > 0, "timeline opens an older scan");

  // 6. Growth page: map visibility chart with a keyword picker.
  await page.goto(`${BASE}/clients/${frigi}/growth`);
  await page.waitForLoadState("networkidle");
  ok((await page.locator("[data-chart=local] svg").count()) === 1, "growth page has the local rankings chart");
  const opts = await page.locator("[data-chart=local] select option").allInnerTexts();
  ok(opts.length === 4 && opts.some((o) => o.includes("blast freezing")), "keyword picker");
  await page.locator("[data-chart=local] select").selectOption({ label: opts.find((o) => o.includes("food warehouse")) });
  ok((await page.locator("[data-chart=local] svg path").count()) >= 1, "switching keywords redraws");
  ok((await page.textContent("main")).includes("MAP VISIBILITY") || (await page.textContent("main")).includes("Map visibility"), "map visibility tile");
  ok((await page.locator("#img_chart option").allInnerTexts()).some((o) => o.startsWith("Map visibility")), "map chart available as a marketing image");

  // 7. Monthly report: results tiles, design setting, client report section with heat maps.
  await page.goto(BASE + "/reports?month=2026-11");
  const row = page.locator("tr", { hasText: "FrigiServe Cold Storage" });
  if (await row.locator("button:has-text('Start')").count()) {
    await row.locator("button:has-text('Start')").click();
    await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  } else await page.goto(BASE + "/reports/" + sql(`select id from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
  await page.click("button:has-text('Refresh results')");
  await page.waitForSelector("text=/Map SoLV/");
  // Wait for the refresh itself (an earlier test may already have shown Local Falcon tiles).
  let results = {};
  for (let i = 0; i < 30 && results.local?.length !== 4; i++) {
    results = JSON.parse(sql(`select results::text from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
    if (results.local?.length !== 4) await new Promise((r) => setTimeout(r, 500));
  }
  ok(results.local?.length === 4 && results.local.filter((l) => l.previous).length === 3, "results: each keyword's month scan vs the scan before the month");
  // Monthly scans on the 1st: November's report uses the Dec 1 scan (the month just finished) vs Nov 1.
  sql(`insert into lf_scans (report_key, place_id, keyword, scanned_at, platform, solv, atrp, arp) values
    ('mo-oct', 'ChIJfrigi', 'roof repair monthly', '2026-10-01T15:00:00Z', 'google', 30, 9, 4),
    ('mo-nov', 'ChIJfrigi', 'roof repair monthly', '2026-11-01T15:00:00Z', 'google', 47.3, 4.5, 3),
    ('mo-dec', 'ChIJfrigi', 'roof repair monthly', '2026-12-01T15:00:00Z', 'google', 86.39, 2.41, 2.41)`);
  await page.click("button:has-text('Refresh results')");
  let monthly = null;
  for (let i = 0; i < 30 && !monthly; i++) {
    const res = JSON.parse(sql(`select results::text from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
    monthly = (res.local ?? []).find((l) => l.keyword === "roof repair monthly");
    if (!monthly) await new Promise((r) => setTimeout(r, 500));
  }
  ok(monthly && monthly.date === "2026-12-01" && monthly.previous?.date === "2026-11-01" && monthly.solv === 86.39, "November uses the Dec 1 scan vs Nov 1: " + JSON.stringify(monthly && { date: monthly.date, prev: monthly.previous?.date }));
  sql("delete from lf_scans where report_key like 'mo-%'");
  await page.click("button:has-text('Refresh results')");
  for (let i = 0; i < 30; i++) {
    const res = JSON.parse(sql(`select results::text from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
    if (!(res.local ?? []).some((l) => l.keyword === "roof repair monthly")) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await page.reload();

  await page.click("[data-design] > summary");
  ok((await page.isVisible("#lf_display")) && (await page.locator("#lf_display + p").innerText()).includes("Showing"), "design setting: map rankings (auto, showing)");
  await page.click("button:has-text('Publish and get link'), button:has-text('Update published report')");
  await page.waitForSelector("input[readonly][value*='/r/']");
  await page.waitForTimeout(800);
  const link = await page.inputValue("input[readonly][value*='/r/']");
  const anon = await browser.newPage();
  await anon.goto(link);
  const sec = await anon.locator("[data-local]").innerText();
  ok(sec.includes("Share of local voice") && sec.includes("cold storage fort worth") && /pts vs last month/.test(sec), "client report shows map rankings: " + sec.replace(/\s+/g, " ").slice(0, 400));
  ok((await anon.locator("[data-local] img").count()) >= 3, "with a map per keyword");
  ok(sec.includes("Not in top 20") && /Top 3 in \d+ of 49 spots/.test(sec), "color key and grid breakdown on the client report");
  await page.selectOption("#lf_display", "hide");
  await page.click("button:has-text('Save headline and settings')");
  await page.waitForSelector("[data-design] >> text=Saved.");
  await page.click("button:has-text('Update published report')");
  await page.waitForSelector("text=/^Updated\\. The same link/");
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) {
    await anon.reload();
    gone = (await anon.locator("[data-local]").count()) === 0;
    if (!gone) await new Promise((r) => setTimeout(r, 500));
  }
  ok(gone, "hidden when the team says so");

  ok(!errors.length, "no browser errors: " + errors.join(" | "));
  await browser.close();
  console.log("\nLocal Falcon e2e passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
