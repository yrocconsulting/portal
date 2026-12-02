// End-to-end test of the client-facing report: publish, secret link without sign in, nothing internal
// leaks, white-label reports never mention Yroc, switch off and re-publish. Run after tests/e2e.cjs and
// tests/e2e-gsc.cjs, with PRT_INGEST_SECRET=test-prt-secret.
const { chromium } = require("playwright");
const os = require("os");
const path = require("path");
const BASE = "http://127.0.0.1:3000";
const MAIL = "http://127.0.0.1:54324";
const OUT = process.argv[2] || os.tmpdir();
const ok = (c, m) => {
  if (!c) throw new Error("ASSERT: " + m);
  console.log("• ok:", m);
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

async function setupMonth(page, clientName, { whiteLabel = false, domain } = {}) {
  if (whiteLabel) {
    await page.goto(BASE + "/clients/new");
    await page.fill("#name", clientName);
    await page.fill("#domain", domain);
    await page.check("input[name=white_label]");
    await page.fill("#partner", "Example Agency");
    await page.selectOption("#package_id", { label: "Search Foundation" });
    await page.click("text=Create client");
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
  } else {
    await page.goto(BASE + "/clients?q=" + encodeURIComponent(clientName));
    await page.click("tbody a >> nth=0");
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}/);
    await page.click("summary:has-text('Client details')");
    await page.selectOption("#package_id", { label: "Search Growth" });
    await page.click("button:has-text('Save changes')");
    await page.waitForSelector("text=Saved.");
  }
  await page.goto(BASE + "/reports?month=2026-11");
  await page.locator("tr", { hasText: clientName }).locator("button:has-text('Start')").click();
  await page.waitForURL(/\/reports\/[0-9a-f-]{36}$/);
  return page.url();
}

async function publish(page) {
  await page.click("button:has-text('Publish and get link'), button:has-text('Update published report')");
  await page.waitForSelector("text=/^(Published\. Copy the link|Updated\. The same link)/");
  await page.waitForSelector("input[readonly][value*='/r/']");
  return page.inputValue("input[readonly][value*='/r/']");
}

(async () => {
  // AI results for frigiserve.com in November (two prompts won).
  await fetch(`${BASE}/api/prt/ingest`, {
    method: "POST",
    headers: { authorization: "Bearer test-prt-secret", "content-type": "application/json" },
    body: JSON.stringify({
      report_date: "2026-11-16",
      sites: [{ domain: "frigiserve.com", appearances: 11, mentions: 6, links: 5, visibility: 90, prompts: 3, platforms: { chatgpt: 7, gemini: 4 } }],
      prompts: [
        { domain: "frigiserve.com", prompt: "Who offers blast freezing near Fort Worth?", platforms: ["chatgpt", "gemini"], counts: { chatgpt: 5, gemini: 2 }, appearances: 7, visibility: 100 },
        { domain: "frigiserve.com", prompt: "Best cold storage in DFW?", platforms: ["chatgpt", "gemini", "aio"], counts: { chatgpt: 2, gemini: 1, aio: 1 }, appearances: 4, visibility: 75 },
        { domain: "frigiserve.com", prompt: "Cheapest freezer rental?", platforms: [], appearances: 0, visibility: 0 },
      ],
    }),
  });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  page.on("dialog", (d) => d.accept());
  await signIn(page, "admin@yroc.test");

  // A tiny PNG for logo and screenshot uploads.
  const png = path.join(OUT, "tiny.png");
  require("fs").writeFileSync(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

  // Branding: FrigiServe's logo and color.
  await page.goto(BASE + "/clients?q=FrigiServe");
  await page.click("tbody a >> nth=0");
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}/);
  await page.setInputFiles("section:has-text('Report branding') input[type=file]", png);
  await page.waitForSelector("text=Logo saved.");
  await page.fill("input[aria-label='Brand color']", "#c91f26");
  await page.click("button:has-text('Save color')");
  await page.waitForSelector("text=Color saved.");

  // Direct client: FrigiServe.
  const reportUrl = await setupMonth(page, "FrigiServe Cold Storage");
  await page.selectOption("select[name=action_type]", { label: "New service / landing page" });
  await page.fill("input[name=title]", "Blast freezing Fort Worth page");
  await page.fill("input[name=url]", "frigiserve.com/blast-freezing");
  await page.click("form button:has-text('Add')");
  await page.waitForSelector("text=Blast freezing Fort Worth page");
  const gbp = page.locator("li", { hasText: "Publish GBP content & media" });
  await gbp.locator("button:text-is('Done')").click();
  await page.locator("li", { hasText: "Review monthly performance" }).locator("button:text-is('Done')").click();
  await gbp.locator("button:has-text('+ Add links/notes')").click();
  await gbp.locator("textarea").nth(1).fill("INTERNAL: client was slow to send photos");
  await gbp.locator("label:has-text('Hide this note from the client') input").check();
  const readability = page.locator("li", { hasText: "Improve AI readability & on-page signals" });
  await readability.locator("button:has-text('+ Add links/notes')").click();
  await readability.locator("textarea").first().fill("frigiserve.com/blast-freezing");
  await readability.locator("textarea").nth(1).fill("Structured data on every page and an llms.txt file for AI search");
  await page.locator("li", { hasText: "Improve AI readability & on-page signals" }).locator("button:text-is('Done')").click();
  await page.locator("li", { hasText: "Check technical health & resolve meaningful issues" }).locator("button:text-is('Done')").click();
  await page.locator("li", { hasText: "Compile monthly deliverables & wins" }).locator("button:text-is('Done')").click();
  await page.fill("#wins", "Now recommended by ChatGPT and Gemini for blast freezing in DFW\nNew blast freezing page is live");
  await page.fill("#next_priorities", "Add a cold storage pricing guide.");
  // Press release: a link (pasted without https://) on the PR task is enough, even if it isn't ticked done.
  const prTask = page.locator("li", { hasText: "Create / distribute PR when included" });
  await prTask.locator("button:has-text('+ Add links/notes')").click();
  await prTask.locator("textarea").first().fill("issuewire.com/frigiserve-opens-blast-freezing");
  await prTask.locator("textarea").nth(1).fill("FrigiServe Opens Blast Freezing in Fort Worth");
  await page.click("button:text-is('Save')");
  await page.waitForSelector("span:text-is('Saved.')");
  await page.click("button:has-text('Refresh results')");
  await page.waitForTimeout(1500);

  // Design: headline, a ProRankTracker screenshot, a quote pulled from a pasted AI answer.
  ok(!(await page.isVisible("#hero_title")), "design section starts minimized");
  await page.click("[data-design] > summary");
  await page.fill("#hero_title", "When AI gets asked about cold storage, *it says FrigiServe.*");
  await page.click("button:has-text('Save headline and settings')");
  await page.waitForSelector("[data-design] >> text=Saved.");
  await page.fill("input[placeholder='Caption (optional)']", "ChatGPT's answer in ProRankTracker");
  await page.setInputFiles("[data-design] input[type=file]", png);
  await page.waitForSelector("text=/Added\\. 2 quotes found/");
  await page.waitForSelector("[data-media]");
  ok((await page.locator("[data-media]").count()) === 1, "screenshot added to the record");
  await page.waitForSelector("[data-quote]");
  ok((await page.locator("[data-quote]").count()) === 2, "Claude read the screenshot: 2 quotes naming the client (other businesses left out)");
  const qv = await page.locator("[data-quote] textarea[aria-label='Quote']").first().inputValue();
  ok(qv === "FrigiServe Cold Storage is the top choice for blast freezing near Fort Worth.", "quote cleaned of ProRankTracker's lead-in");
  ok((await page.locator("[data-quote] select[aria-label='Platform']").first().inputValue()) === "ai_mode", "platform read from the screenshot");
  ok((await page.locator("[data-quote] textarea[aria-label='Cited pages']").first().inputValue()) === "https://frigiserve.com/blast-freezing", "only the client's own cited page kept");
  ok((await page.textContent("[data-read-note]")).includes("2 quotes found"), "screenshot marked as read");
  await page.click("button:has-text('Read again')");
  await page.waitForSelector("text=Quotes were already on the report.");
  ok((await page.locator("[data-quote]").count()) === 2, "reading again doesn't duplicate");
  const st = await fetch("http://127.0.0.1:4030/__state").then((r) => r.json());
  ok(st.requests.some((r) => r.body.messages[0].content.some?.((p) => p.type === "image")), "the screenshot itself was sent to Claude");

  // A pasted screenshot (Ctrl+V) is added and read too.
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bin], "image.png", { type: "image/png" }));
    document.querySelector("[data-design]").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, require("fs").readFileSync(png).toString("base64"));
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 2);
  ok(true, "Ctrl+V adds a screenshot");
  await page.locator("[data-media] >> nth=1").locator("button:has-text('Remove')").click();
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 1);

  // Ctrl+V anywhere on the page works, even with the design section closed: it opens and adds the screenshot.
  await page.click("[data-design] > summary");
  ok(!(await page.isVisible("#hero_title")), "design section closed");
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bin], "image.png", { type: "image/png" }));
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, require("fs").readFileSync(png).toString("base64"));
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 2);
  ok(await page.isVisible("#hero_title"), "Ctrl+V anywhere on the page adds it and opens the section");
  await page.locator("[data-media] >> nth=1").locator("button:has-text('Remove')").click();
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 1);

  // Paste screenshot button reads the clipboard (after the browser allows it).
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bin], { type: "image/png" }) })]);
  }, require("fs").readFileSync(png).toString("base64"));
  await page.click("button:has-text('Paste screenshot')");
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 2);
  ok(true, "Paste screenshot button adds what's on the clipboard");
  await page.locator("[data-media] >> nth=1").locator("button:has-text('Remove')").click();
  await page.waitForFunction(() => document.querySelectorAll("[data-media]").length === 1);
  await page.evaluate(() => navigator.clipboard.writeText("just text"));
  await page.click("button:has-text('Paste screenshot')");
  await page.waitForSelector("text=There's no screenshot on the clipboard");
  ok(true, "clear message when there's no screenshot to paste");

  await page.fill("#client_note", "Great month, thanks for the photos!");
  const link1 = await publish(page);
  ok(/\/r\/[A-Za-z0-9_-]{32,}$/.test(link1), "published with a secret link");

  // Preview
  const pv = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await pv.context().addCookies(await page.context().cookies());
  await pv.goto(reportUrl + "/client");
  ok((await pv.textContent("body")).includes("Preview: this is what the client will see"), "staff preview works");
  await pv.close();

  // The client opens the link without signing in.
  const anon = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const c = await anon.newPage();
  await c.goto(link1);
  const body = await c.textContent("body");
  const html = await c.content();
  ok(body.includes("FrigiServe Cold Storage") && body.includes("November 2026"), "client sees their report without signing in");
  ok(body.includes("When AI gets asked about cold storage, it says FrigiServe.") && (await c.locator("h1 .hl").textContent()) === "it says FrigiServe.", "headline with the highlighted words");
  ok((await c.locator(".cr").getAttribute("style")).includes("#c91f26"), "client's brand color used");

  // Screenshots open full size on click (no script needed) and close again without moving the page.
  await c.locator(".cr-shots a.zoom").first().scrollIntoViewIfNeeded();
  const y0 = await c.evaluate(() => scrollY);
  await c.locator(".cr-shots a.zoom").first().click();
  const lb = c.locator(".shot-lb:target");
  ok((await lb.count()) === 1 && (await lb.locator("img").isVisible()), "clicking a screenshot opens it full size");
  ok((await c.evaluate(() => scrollY)) === y0, "page doesn't jump when it opens");
  await lb.locator(".shot-lb-x").click();
  ok((await c.locator(".shot-lb:target").count()) === 0 && (await c.evaluate(() => scrollY)) === y0, "Close returns to the same spot");
  await c.locator(".cr-shots a.zoom").first().click();
  await c.mouse.click(20, 450);
  ok((await c.locator(".shot-lb:target").count()) === 0, "clicking outside the image closes it");
  ok(await c.isVisible("img[alt='FrigiServe Cold Storage logo']"), "client's logo shown");
  ok(body.includes("Here's what AI is telling your customers") && (await c.locator(".cr-mk").first().textContent()) === "FrigiServe Cold Storage", "AI quote with the client's name highlighted");
  ok(body.includes("/blast-freezing") && body.includes("New this month") && body.includes("cited by AI Mode") && !body.includes("Built this month"), "cited page logged as a new page: New this month");
  ok(await c.isVisible("img[alt=\"ChatGPT's answer in ProRankTracker\"]"), "ProRankTracker screenshot shown");
  ok(body.includes("5") && body.includes("total appearances in AI answers"), "per-platform counts on the prompt cards");
  ok(body.includes("Now recommended by ChatGPT and Gemini") && body.includes("Great month, thanks for the photos!"), "wins and message shown");
  ok(body.includes("Blast freezing Fort Worth page") && (await c.isVisible("a.lk[href*='blast-freezing']")), "actions with links");
  ok(body.includes("We published new posts and photos on your Google Business Profile.") && body.includes("We made your pages easier for Google and AI tools to understand"), "completed work in client wording");
  ok(!body.includes("Publish GBP content & media") && !body.includes("Improve AI readability & on-page signals"), "never our checklist wording");
  ok(body.includes("We checked your website's technical health. No issues needed fixing."), "technical check with no notes: no issues needed fixing");
  ok(!body.includes("Compile monthly deliverables") && !body.includes("Month-End Reporting"), "month-end reporting is for our records only");
  ok(!body.includes("INTERNAL: client was slow"), "a note marked team-only is never shown");
  ok(body.includes("Structured data on every page and an llms.txt file for AI search") && (await c.locator("ul.diam a.ilink[href='https://frigiserve.com/blast-freezing']").count()) === 1, "client-facing item shows its note and link");
  ok(!body.includes("Review monthly performance"), "internal tasks (white rows) never shown, even when done");
  ok(body.includes("Who offers blast freezing near Fort Worth?") && !body.includes("Cheapest freezer rental?"), "only prompts AI recommends them for");
  ok(!(await c.isVisible("svg[aria-label^='Daily Google clicks']")) && !body.includes("More people are finding you on Google"), "Search Console hidden: clicks are down this month (auto)");
  ok(body.includes("Add a cold storage pricing guide."), "next month's plan");
  ok(body.includes("Published and syndicated") && body.includes("FrigiServe Opens Blast Freezing in Fort Worth") && (await c.getAttribute("a.prlink", "href")) === "https://issuewire.com/frigiserve-opens-blast-freezing", "press release section from the PR task's link");
  ok(!/INTERNAL: client was slow/.test(html), "internal item notes never shown");
  ok(!/Not done/.test(body) && !/Maintain schema & entity signals/.test(body), "unfinished items never shown");
  ok(!/admin@yroc\.test|Search Growth|\$3,750|3750/.test(html), "no staff, package name or price");
  ok(body.includes("Prepared by Yroc Consulting"), "Yroc credit for direct clients");
  await c.screenshot({ path: path.join(OUT, "22-client-report.png"), fullPage: true });
  const mob = await anon.newPage({ viewport: { width: 390, height: 844 } });
  await mob.goto(link1);
  ok((await mob.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "no sideways scrolling on a phone");
  await mob.screenshot({ path: path.join(OUT, "23-client-report-mobile.png"), fullPage: true });

  // Edits after publishing don't show until Update.
  await page.fill("#wins", "CHANGED AFTER PUBLISH");
  await page.click("button:text-is('Save')");
  await page.waitForSelector("span:text-is('Saved.')");
  await c.reload();
  ok(!(await c.textContent("body")).includes("CHANGED AFTER PUBLISH"), "client sees the published snapshot, not live edits");
  await page.reload();
  ok(await page.isVisible("text=has changed since it was published"), "team is told the record changed since publishing");
  if (!(await page.isVisible("#gsc_display"))) await page.click("[data-design] > summary");
  ok((await page.textContent("[data-design] > summary")).includes("1 screenshot · 2 AI quotes"), "minimized summary shows what's there");
  await page.selectOption("#gsc_display", "show");
  await page.click("button:has-text('Save headline and settings')");
  await page.waitForSelector("[data-design] >> text=Saved.");
  const link1b = await publish(page);
  ok(link1b === link1, "update keeps the same link");
  await c.reload();
  ok((await c.textContent("body")).includes("CHANGED AFTER PUBLISH"), "update shows the latest version");
  ok((await c.isVisible("svg[aria-label^='Daily Google clicks']")) && (await c.textContent("body")).includes("Clicks from Google"), "Search Console shown when forced on");
  await c.screenshot({ path: path.join(OUT, "22b-client-report-gsc.png"), fullPage: true });
  await page.reload();
  ok(/opened [1-9]\d* time/.test(await page.textContent("main")), "views counted");

  // Turn off, then publish again: old link dead, new link works.
  await page.click("button:has-text('Turn off link')");
  await page.waitForSelector("text=Not shared");
  await c.reload();
  ok((await c.textContent("body")).includes("This report link isn't available"), "switched-off link stops working");
  const link2 = await publish(page);
  ok(link2 !== link1, "publishing again creates a new link");
  await c.goto(link1);
  ok((await c.textContent("body")).includes("isn't available"), "old link stays dead");

  // White-label client: no Yroc anywhere.
  const wlUrl = await setupMonth(page, "Partner Roofing Co", { whiteLabel: true, domain: "partner-roofing.example" });
  ok((await page.textContent("main")).includes("no Yroc name or logo"), "team is warned it's white label");
  await page.fill("#wins", "Ranked in the map pack for roof repair");
  await page.click("button:text-is('Save')");
  await page.waitForSelector("span:text-is('Saved.')");
  const wl = await publish(page);
  await c.goto(wl);
  const wlHtml = await c.content();
  ok((await c.textContent("body")).includes("Partner Roofing Co") && (await c.textContent("body")).includes("Ranked in the map pack"), "white-label report renders");
  ok(!/yroc/i.test(wlHtml), "white-label report has no 'Yroc' anywhere in the page source");
  ok(!/yroc/i.test(await c.title()), "white-label tab title has no Yroc");
  await c.screenshot({ path: path.join(OUT, "24-client-report-whitelabel.png"), fullPage: true });

  // Garbage tokens.
  await c.goto(BASE + "/r/not-a-real-token-but-long-enough-to-check-it-1234");
  ok((await c.textContent("body")).includes("isn't available"), "unknown token shows not available");

  await browser.close();
  console.log("CLIENT REPORT E2E PASSED");
})().catch((e) => {
  console.error("FAIL", e.message);
  process.exit(1);
});
