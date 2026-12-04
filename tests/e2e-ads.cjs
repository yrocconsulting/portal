// Facebook Ads (Meta): connect with a system user token (checked and stored encrypted), sync accounts, daily
// numbers, monthly reach and campaigns (paged), match to clients by name, remove accounts, token refresh,
// the client page card, monthly results and the client report section. Read only.
// Run after tests/e2e.cjs (FrigiServe exists) with tests/mock-meta.cjs.
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const BASE = "http://127.0.0.1:3000";
const MAIL = "http://127.0.0.1:54324";
const META = "http://127.0.0.1:4060";
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const ok = (c, m) => {
  if (!c) throw new Error("ASSERT: " + m);
  console.log("• ok:", m);
};
const sql = (q) => execSync(`psql ${DB} -qtAc "${q.replace(/"/g, '\\"')}"`).toString().trim();
const waitFor = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
};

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

// Same daily formula as the stand-in, to check leads are counted once.
const dayNum = (s) => Math.floor(Date.parse(s + "T12:00:00Z") / 86400000);
const expectedLeads = (date) => {
  const d = dayNum(date);
  const g = 1 + (d - 20300) / 700;
  return Math.round(2 * g + (d % 3 === 0 ? 1 : 0));
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const frigi = sql("select id from clients where name='FrigiServe Cold Storage'");
  sql(`update clients set package_id=coalesce(package_id, (select id from packages where name='Search Growth')) where id='${frigi}'`);

  // 1. Members see the page, not the connect form.
  await signIn(page, "member@yroc.test");
  await page.goto(BASE + "/ads");
  ok(await page.isVisible("h1:has-text('Facebook Ads')"), "Facebook Ads page for staff");
  ok((await page.locator("input[name=token]").count()) === 0, "only admins can connect");

  // 2. Admin connects: a bad token is refused with Meta's reason; the right one is stored encrypted and syncs.
  await signIn(page, "admin@yroc.test");
  await page.goto(BASE + "/ads");
  ok(await page.isVisible("text=Not connected"), "starts not connected");
  await page.fill("input[name=token]", "wrong-token");
  await page.click("button:has-text('Connect')");
  await page.waitForSelector("text=/token expired or was revoked/");
  ok(sql("select count(*) from app_settings where key='meta_ads'") === "0", "a bad token isn't saved");
  await page.fill("input[name=token]", "tok-1");
  await page.click("button:has-text('Connect')");
  await page.waitForSelector("text=Connected. The first sync runs now");
  ok(await waitFor(() => Number(sql("select count(*) from meta_daily")) > 300), "first sync pulls about 13 months of daily numbers (several pages)");
  const setting = sql("select value::text from app_settings where key='meta_ads'");
  ok(!setting.includes("tok-1") && setting.includes("token_enc"), "token stored encrypted, never in plain text");
  ok(sql("select client_id from meta_accounts where id='act_111'") === frigi && sql("select matched_by from meta_accounts where id='act_111'") === "name", "FrigiServe's ad account matched by name");
  ok(sql("select count(*) from meta_accounts where client_id is null") === "2", "other accounts unmatched");
  ok(Number(sql("select count(*) from meta_months where account='act_111'")) >= 12, "monthly reach stored");
  ok(Number(sql("select count(*) from meta_campaign_months where account='act_111'")) >= 24, "monthly campaign totals stored");
  const someDay = sql("select date from meta_daily where account='act_111' order by date desc offset 5 limit 1");
  ok(Number(sql(`select leads from meta_daily where account='act_111' and date='${someDay}'`)) === expectedLeads(someDay), "leads counted once (not added to pixel leads)");
  ok(Number(sql("select sum(purchase_value) from meta_daily where account='act_111'")) > 0, "purchase value stored");
  const st = await fetch(`${META}/__test/state`).then((r) => r.json());
  ok(st.paths.every((p) => p.startsWith("GET ")), "only reads from Meta, never changes anything");
  await page.reload();
  ok(await page.isVisible("text=Connected as Yroc Portal Reader"), "shows which system user is connected");

  // 3. Remove an old account; sync keeps it hidden and skips it.
  page.once("dialog", (d) => d.accept());
  await page.locator("tr", { hasText: "Old Pizza Promo 2023" }).locator("button:has-text('Remove')").click();
  await page.waitForSelector("summary:has-text('Hidden (1)')");
  ok(sql("select hidden::text from meta_accounts where id='act_333'") === "true", "removed account hidden");

  // 3b. Bulk: remove every account not matched to a client, then restore one.
  page.once("dialog", (d) => d.accept());
  await page.click("button:has-text('Remove all 1 not matched to a client')");
  await page.waitForSelector("summary:has-text('Hidden (2)')");
  ok(sql("select count(*) from meta_accounts where hidden") === "2" && sql("select hidden::text from meta_accounts where id='act_111'") === "false", "bulk remove hides only unmatched accounts");
  await page.click("summary:has-text('Hidden (2)')");
  await page.locator("[data-hidden-accounts] li", { hasText: "Yroc Internal Testing" }).locator("button:has-text('Restore')").click();
  await page.waitForSelector("summary:has-text('Hidden (1)')");
  ok(sql("select hidden::text from meta_accounts where id='act_222'") === "false", "restore one");

  // 4. Daily cron: weekly token refresh (60-day tokens), recent days only.
  sql("update app_settings set value = jsonb_set(value, '{refreshed_at}', '\"2026-01-01T00:00:00Z\"') where key='meta_ads'");
  const before = sql("select value->>'token_enc' from app_settings where key='meta_ads'");
  const cron = await fetch(`${BASE}/api/cron/daily`, { headers: { authorization: "Bearer test-cron-secret" } }).then((r) => r.json());
  ok(cron.metaAds?.connected && !cron.metaAds.errors.length && cron.metaAds.days < 2 * 40, "cron syncs recent days only: " + JSON.stringify(cron.metaAds));
  ok((await fetch(`${META}/__test/state`).then((r) => r.json())).refreshed === 1 && sql("select value->>'token_enc' from app_settings where key='meta_ads'") !== before, "token refreshed and re-saved");
  ok(sql("select hidden::text from meta_accounts where id='act_333'") === "true", "sync keeps removed accounts hidden");

  // 5. Client page card; clients without ads get no card.
  await page.goto(`${BASE}/clients/${frigi}`);
  const card = await page.locator("#facebook-ads").innerText();
  ok(card.includes("Spend") && card.includes("Leads") && card.includes("Cost per lead") && card.includes("Click rate"), "client card with spend, leads, cost per lead and click rate");
  ok(card.includes("Cold Storage Leads - Fort Worth"), "this month's campaigns");
  const other = sql("select id from clients where id <> '" + frigi + "' limit 1");
  await page.goto(`${BASE}/clients/${other}`);
  ok((await page.locator("#facebook-ads").count()) === 0, "no ads card for clients without an ad account");

  // 6. Monthly report: results, design setting, client report section, top stat row.
  await page.goto(BASE + "/reports?month=2026-11");
  const row = page.locator("tr", { hasText: "FrigiServe Cold Storage" });
  if (await row.locator("button:has-text('Start')").count()) {
    await row.locator("button:has-text('Start')").click();
    await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  } else await page.goto(BASE + "/reports/" + sql(`select id from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
  await page.click("button:has-text('Refresh results')");
  let results = {};
  for (let i = 0; i < 30 && !results.ads; i++) {
    results = JSON.parse(sql(`select coalesce(results, '{}')::text from monthly_reports where client_id='${frigi}' and month='2026-11-01'`));
    if (!results.ads) await new Promise((r) => setTimeout(r, 500));
  }
  ok(results.ads && results.ads.month.spend > 0 && results.ads.month.leads > 0 && results.ads.month.reach > 0 && results.ads.previous && results.ads.campaigns.length === 2, "results: month totals, reach, last month and campaigns");
  await page.reload();
  ok(await page.isVisible("text=Ad spend") && (await page.isVisible("text=Cost per result")), "results card shows ad tiles");
  await page.click("[data-design] > summary");
  ok((await page.locator("#ads_display + p").innerText()).includes("Showing"), "design setting: Facebook Ads (auto, showing because there was spend)");
  await page.click("button:has-text('Publish and get link'), button:has-text('Update published report')");
  await page.waitForSelector("input[readonly][value*='/r/']");
  await page.waitForTimeout(800);
  const link = await page.inputValue("input[readonly][value*='/r/']");
  const anon = await browser.newPage();
  await anon.goto(link);
  const sec = await anon.locator("[data-ads]").innerText();
  ok(sec.includes("Invested in ads") && sec.includes("Leads") && sec.includes("Cost per lead") && sec.includes("Clicks to your website or offer"), "client report has the ads section");
  ok(sec.includes("Cold Storage Leads - Fort Worth") && /reached [\d,]+ people/.test(sec), "with campaigns and reach");
  ok((await anon.locator(".kpis").innerText()).includes("Leads from Facebook and Instagram ads"), "ads results in the top stat row");
  await page.selectOption("#ads_display", "hide");
  await page.click("button:has-text('Save headline and settings')");
  await page.waitForSelector("[data-design] >> text=Saved.");
  await page.click("button:has-text('Update published report')");
  let gone = false;
  for (let i = 0; i < 20 && !gone; i++) {
    await anon.reload();
    gone = (await anon.locator("[data-ads]").count()) === 0;
    if (!gone) await new Promise((r) => setTimeout(r, 500));
  }
  ok(gone, "hidden when the team says so");

  // 6b. A token without business_management (e.g. from Graph API Explorer) still syncs; only the business label is skipped.
  await fetch(`${META}/__test/no-business-management`, { method: "POST" });
  await page.goto(BASE + "/ads");
  await page.click("button:has-text('Sync now')");
  await page.waitForSelector("text=/Synced 3 ad accounts/");
  ok(!(await page.textContent("main")).includes("business_management"), "token without business_management still syncs");

  // 7. Revoked token: a clear message on the page.
  await fetch(`${META}/__test/expire`, { method: "POST" });
  await page.goto(BASE + "/ads");
  await page.click("button:has-text('Sync now')");
  await page.waitForSelector("text=/token expired or was revoked/");
  ok(true, "expired or revoked token explained");

  ok(!errors.length, "no browser errors: " + errors.join(" | "));
  await browser.close();
  console.log("\nFacebook Ads e2e passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
