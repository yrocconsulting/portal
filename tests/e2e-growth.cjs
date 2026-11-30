// Growth charts: the client Growth page (AI, Google Search, Google Maps week by week), hover tooltips,
// prompt trends, the marketing image download, white-label rules, phone layout, and the AI trend on the
// client report. Run after tests/e2e.cjs, tests/e2e-gsc.cjs and tests/e2e-gbp.cjs (FrigiServe has Search
// Console and Business Profile data); this test adds 22 weeks of AI results.
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const BASE = "http://127.0.0.1:3000";
const MAIL = "http://127.0.0.1:54324";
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
  const frigi = sql("select id from clients where name='FrigiServe Cold Storage'");
  sql("update clients set industry='Cold storage' where id='" + frigi + "'");
  // 22 weekly AI reports ending Nov 30, visibility climbing from 18% to about 81%.
  execSync(`psql ${DB} -q`, {
    input: `
insert into prt_reports (report_date) select d::date from generate_series(date '2026-11-30' - 7*21, date '2026-11-30', interval '7 days') d on conflict do nothing;
delete from prt_site_results where domain='frigiserve.com'; delete from prt_prompt_results where domain='frigiserve.com';
insert into prt_site_results (report_date, domain, visibility, appearances, mentions, links, prompts)
select date '2026-11-30' - 7*(21-i), 'frigiserve.com', least(95, 18 + i*3 + (i%3)*2), 6 + i*2 + (i%4), 4+i, 2+i/2, 12 from generate_series(0,21) i;
insert into prt_prompt_results (report_date, domain, prompt, platforms, appearances, visibility)
select date '2026-11-30' - 7*(21-i), 'frigiserve.com', p.t, '{chatgpt}', 1, least(100, greatest(0, p.b + i*p.g))
from generate_series(0,21) i, (values ('best cold storage in fort worth',10,4),('blast freezing services texas',0,3),('pharmaceutical cold chain fort worth',30,-1)) p(t,b,g);`,
  });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page, "member@yroc.test");
  await page.goto(`${BASE}/clients/${frigi}`);
  await page.click("a:has-text('Growth charts')");
  await page.waitForURL(/\/growth$/);
  await page.waitForLoadState("networkidle");

  const main = await page.textContent("main");
  ok(main.includes("AI VISIBILITY") || main.includes("AI visibility"), "growth page loads");
  ok(/81%/.test(main) && /\+\d+ pts since/.test(main), "AI visibility tile with points gained");
  for (const k of ["overall", "ai", "clicks", "impressions", "maps"]) ok((await page.locator(`[data-chart=${k}] svg`).count()) === 1, `chart: ${k}`);
  const legend = await page.locator("[data-chart=overall] [aria-label=Legend]").innerText();
  ok(legend.includes("AI answers") && legend.includes("Google Search") && legend.includes("Google Maps"), "overall chart combines AI, Google Search and Maps (legend)");

  // Hover: crosshair tooltip with the week and each value.
  const box = await page.locator("[data-chart=overall] svg").boundingBox();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
  const tip = await page.locator("[data-chart=overall] .shadow-lg").innerText();
  ok(/Week of/.test(tip) && tip.includes("AI answers") && /[+-]?\d+%/.test(tip), "hover shows the week's numbers");

  // Table view for every chart.
  await page.click("[data-chart=ai] summary:has-text('Show as a table')");
  ok((await page.locator("[data-chart=ai] table tbody tr").count()) >= 20, "table view lists every week");

  // Ranges.
  await page.click("button[aria-pressed]:has-text('3 months')");
  ok((await page.locator("[data-chart=ai] table tbody tr").count()) <= 13, "3-month range narrows the weeks");
  await page.click("button[aria-pressed]:has-text('6 months')");

  // Prompts over time, biggest gains first.
  const firstPrompt = await page.locator("[data-chart=prompts] tbody tr").first().innerText();
  ok(firstPrompt.includes("best cold storage in fort worth") && firstPrompt.includes("▲"), "prompt trends, biggest gain first");
  ok((await page.locator("[data-chart=prompts] tbody tr").last().innerText()).includes("▼"), "falling prompts shown too");

  // Marketing image: no client name unless chosen, real PNG.
  ok((await page.textContent("[data-image-maker]")).includes("Shown as: A cold storage client"), "image leaves the name off by default (uses the industry)");
  for (const [chart, size] of [["overall", "wide"], ["ai", "square"]]) {
    await page.selectOption("#img_chart", chart);
    await page.selectOption("#img_size", size);
    const [d] = await Promise.all([page.waitForEvent("download"), page.click("button:has-text('Download image')")]);
    const file = await d.path();
    const buf = require("fs").readFileSync(file);
    ok(buf.slice(1, 4).toString() === "PNG" && buf.length > 20000, `downloads a ${size} PNG of ${chart}`);
    ok(!d.suggestedFilename().includes("frigiserve"), "file name has no client name");
  }
  await page.check("text=Show the client's name");
  ok((await page.textContent("[data-image-maker]")).includes("Shown as: FrigiServe Cold Storage"), "name only when chosen");

  // White label: charts yes, marketing image never.
  const wl = sql("insert into clients (name, status, white_label, domain) values ('Hidden Partner Client', 'active', true, 'hidden-partner.example') returning id");
  sql("insert into prt_site_results (report_date, domain, visibility, appearances, prompts) values ('2026-11-30', 'hidden-partner.example', 40, 5, 10), ('2026-11-23', 'hidden-partner.example', 30, 4, 10)");
  await page.goto(`${BASE}/clients/${wl}/growth`);
  ok((await page.locator("[data-chart=ai] svg").count()) === 1, "white-label client has charts");
  ok((await page.textContent("main")).includes("Not available for white-label clients") && (await page.locator("button:has-text('Download image')").count()) === 0, "no marketing image for white label");

  // Phone: fits the screen.
  const m = await browser.newPage({ viewport: { width: 390, height: 900 } });
  await m.context().addCookies(await page.context().cookies());
  await m.goto(`${BASE}/clients/${frigi}/growth`, { waitUntil: "networkidle" });
  await m.waitForTimeout(500);
  ok((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, "no sideways scroll on a phone");

  // Client report: AI visibility over time.
  await signIn(page, "admin@yroc.test");
  const rid = sql(`select id from monthly_reports where client_id='${frigi}' and month='2026-11-01'`);
  await page.goto(`${BASE}/reports/${rid}`);
  await page.click("button:has-text('Refresh results')");
  await page.waitForTimeout(1500);
  await page.click("button:has-text('Publish and get link'), button:has-text('Update published report')");
  await page.waitForSelector("input[readonly][value*='/r/']");
  await page.waitForTimeout(800);
  const anon = await browser.newPage();
  await anon.goto(await page.inputValue("input[readonly][value*='/r/']"));
  const trend = await anon.locator("[data-ai-trend]").innerText();
  ok(/18%/.test(trend) && /81%/.test(trend) && (await anon.locator("[data-ai-trend] svg path").count()) >= 2, "client report shows AI visibility over time");

  ok(!errors.length, "no browser errors: " + errors.join(" | "));
  await browser.close();
  console.log("\nGrowth charts e2e passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
