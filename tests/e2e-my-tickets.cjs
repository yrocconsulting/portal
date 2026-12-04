// Tickets page opens on the signed-in person's tickets; Everyone shows the team's; filtered links
// (status, client, search) still show everyone's. Run after tests/e2e.cjs.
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
  const member = sql("select id from staff where email='member@yroc.test'");
  const admin = sql("select id from staff where email='admin@yroc.test'");
  sql(`insert into tickets (title, assignee_id) values ('Member task alpha', '${member}'), ('Admin task beta', '${admin}'), ('Nobody task gamma', null)`);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await signIn(page, "member@yroc.test");
  await page.goto(BASE + "/tickets");
  let body = await page.textContent("main");
  ok(body.includes("Member task alpha") && !body.includes("Admin task beta") && !body.includes("Nobody task gamma"), "Tickets opens on my tickets");
  ok((await page.getAttribute("nav[aria-label='Whose tickets'] a:has-text('My tickets')", "aria-current")) === "page", "My tickets selected");
  await page.click("nav[aria-label='Whose tickets'] a:has-text('Everyone')");
  await page.waitForURL(/assignee=all/);
  body = await page.textContent("main");
  ok(body.includes("Member task alpha") && body.includes("Admin task beta") && body.includes("Nobody task gamma"), "Everyone shows the whole team's");
  await page.goto(BASE + "/tickets?status=new");
  body = await page.textContent("main");
  ok(body.includes("Admin task beta"), "a filtered link (status) still shows everyone's");
  await page.goto(BASE + "/tickets?q=beta");
  ok((await page.textContent("main")).includes("Admin task beta"), "search shows everyone's");
  sql(`update tickets set assignee_id='${admin}' where title='Member task alpha'`);
  await signIn(page, "member@yroc.test");
  await page.goto(BASE + "/tickets");
  ok((await page.textContent("main")).includes("Congratulations, you're all caught up!"), "all caught up message, still on my tickets");
  await browser.close();
  console.log("\nMy tickets e2e passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
