// Several people on a ticket: helpers ("also working on it") see it in My tickets, get the emails, and can be removed. Run after tests/e2e.cjs with tests/mock-graph.cjs.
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

const GRAPH = "http://127.0.0.1:4010";
const sentTo = async (email) => (await fetch(`${GRAPH}/__test/state`).then((r) => r.json())).sent.filter((m) => (m.toRecipients ?? []).some((t) => t.emailAddress.address === email));
const waitFor = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
};

(async () => {
  sql("update notifications set sent_at = now() where sent_at is null");
  const browser = await chromium.launch();
  const a = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await signIn(a, "admin@yroc.test");
  const admin = sql("select id from staff where email='admin@yroc.test'");
  const member = sql("select id from staff where email='member@yroc.test'");
  const memberName = sql("select coalesce(nullif(trim(full_name), ''), split_part(email, '@', 1)) from staff where email='member@yroc.test'");

  // 1. New ticket: assignee plus a helper picked on the form.
  await a.goto(BASE + "/tickets/new");
  await a.fill("#title", "Holiday landing page");
  await a.selectOption("#assignee_id", admin);
  await a.check(`input[name=helper_ids][value='${member}']`);
  ok(!(await a.isVisible(`input[name=helper_ids][value='${admin}']`)), "the assignee isn't offered as a helper");
  await a.click("button:has-text('Create ticket')");
  await a.waitForURL(/\/tickets\/\d+$/);
  const n = a.url().split("/").pop();
  const tid = sql(`select id from tickets where number=${n}`);
  ok(sql(`select count(*) from ticket_helpers where ticket_id='${tid}' and staff_id='${member}'`) === "1", "helper saved");
  ok(await a.isVisible(`[data-helper='${memberName}']`), "sidebar lists the helper");
  ok(await a.isVisible(`text=added ${memberName} to this ticket`), "history shows it");
  const mail = await waitFor(async () => (await sentTo("member@yroc.test")).find((m) => m.subject === `New ticket for you: #${n} Holiday landing page`));
  ok(mail && mail.body.content.includes("added you to a ticket"), "helper gets an email: added you to a ticket");

  // 2. The helper sees it under My tickets and on the dashboard; the list shows both names.
  const m = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await signIn(m, "member@yroc.test");
  await m.goto(BASE + "/tickets");
  ok(await m.isVisible("text=Holiday landing page"), "in the helper's My tickets");
  const row = await m.textContent(`tr:has-text('Holiday landing page')`);
  ok(row.includes(memberName.split(" ")[0]), "list shows the helper's name next to the assignee");
  await m.goto(BASE + "/");
  ok(await m.isVisible("text=Holiday landing page"), "on the helper's dashboard");

  // 3. A client reply emails the helper too.
  await a.check("input[name=from_client]");
  await a.fill("input[name=client_name]", "Pat Example");
  await a.fill("textarea[name=body]", "Can we add a gift card section?");
  await a.click("button:has-text('Comment'):not(:has-text('mark'))");
  const reply = await waitFor(async () => (await sentTo("member@yroc.test")).find((x) => x.subject === `Client reply on #${n}: Holiday landing page`));
  ok(reply && reply.body.content.includes("gift card"), "helper gets the client reply email");

  // 4. Remove the helper: gone from their list.
  await a.reload();
  await a.click(`button[aria-label='Remove ${memberName}']`);
  await waitFor(async () => sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "0");
  ok(sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "0", "removed");
  await m.goto(BASE + "/tickets");
  ok(!(await m.isVisible("text=Holiday landing page")), "no longer in their My tickets");

  // 5. Add from the sidebar, then make them the assignee: they move from helper to assignee.
  await a.reload();
  await a.selectOption("[data-helpers] select", member);
  await waitFor(async () => sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "1");
  ok(sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "1", "added from the sidebar");
  sql(`update tickets set assignee_id='${member}' where id='${tid}'`);
  ok(sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "0", "new assignee is no longer listed as a helper");

  // 6. Deleting the ticket cleans up.
  sql(`delete from tickets where id='${tid}'`);
  ok(sql(`select count(*) from ticket_helpers where ticket_id='${tid}'`) === "0", "ticket delete removes helpers");

  await browser.close();
  console.log("HELPERS E2E PASSED");
})().catch((e) => {
  console.error("FAIL", e.message);
  process.exit(1);
});
