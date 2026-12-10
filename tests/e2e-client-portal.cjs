// Client review portal: staff share items, set the password and email the client (only on click);
// the client signs in at /cp (clients.yrocconsulting.com in production), sees only their items, adds notes and decides.
// Run after tests/e2e.cjs with tests/mock-graph.cjs.
const { chromium } = require("playwright");
const { execSync } = require("child_process");
const BASE = "http://127.0.0.1:3000";
const MAIL = "http://127.0.0.1:54324";
const GRAPH = "http://127.0.0.1:4010";
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const ok = (c, m) => {
  if (!c) throw new Error("ASSERT: " + m);
  console.log("• ok:", m);
};
const sql = (q) => execSync(`psql ${DB} -qtAc "${q.replace(/"/g, '\\"')}"`).toString().trim();
const sent = async () => (await fetch(`${GRAPH}/__test/state`).then((r) => r.json())).sent;
const waitFor = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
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

async function clientLogin(page, email, password) {
  await page.goto(BASE + "/cp/login");
  await page.fill("input[name=email]", email);
  await page.fill("input[name=password]", password);
  await page.press("input[name=password]", "Enter");
  await page.waitForTimeout(600);
  await page.waitForLoadState("networkidle");
}

(async () => {
  // Two clients, so we can check one never sees the other's items.
  sql("delete from client_portal_attempts");
  sql("update notifications set sent_at = now() where sent_at is null"); // earlier tests may leave mail queued, which would be bundled
  const admin = sql("select id from staff where email='admin@yroc.test'");
  const member = sql("select id from staff where email='member@yroc.test'");
  sql("delete from clients where name in ('Review Co','Other Review Co')");
  const cid = sql(`insert into clients (name, domain, account_manager_id, lead_id) values ('Review Co', 'reviewco.test', '${member}', '${admin}') returning id`).split("\n")[0];
  const oid = sql("insert into clients (name, domain) values ('Other Review Co', 'otherreview.test') returning id").split("\n")[0];
  sql(`insert into contacts (client_id, name, email, is_primary) values ('${cid}', 'Pat Owner', 'pat@reviewco.test', true), ('${cid}', 'Sam Helper', 'sam@reviewco.test', false), ('${oid}', 'Olive Other', 'olive@otherreview.test', true)`);
  sql(`insert into client_portal_access (client_id, password_hash) values ('${oid}', 's1:00:00')`);
  sql(`insert into review_items (client_id, title, kind, url) values ('${oid}', 'Secret other doc', 'article', 'https://example.com/x')`);

  const browser = await chromium.launch();
  const s = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await signIn(s, "admin@yroc.test");

  // 1. Staff page: link from the client page, set a password (shown once).
  await s.goto(`${BASE}/clients/${cid}`);
  await s.click("a:has-text('Client review')");
  await s.waitForURL(/\/reviews$/);
  ok(await s.isVisible("text=No password yet"), "starts with no password");
  await s.click("button:has-text('Set password')");
  await s.waitForSelector("[data-new-password]");
  const pw1 = (await s.textContent("[data-new-password] code")).trim();
  ok(/^[\w]{4}(-[\w]{4}){3}$/.test(pw1), "generated a readable password");
  ok(sql(`select password_hash like 's1:%' and position('${pw1}' in password_hash) = 0 from client_portal_access where client_id='${cid}'`) === "t", "only a hash is stored");

  // 2. Add a Google Doc and an uploaded file. Nothing is emailed by adding.
  const before = (await sent()).length;
  await s.fill("input[aria-label=Title]", "December press release");
  await s.selectOption("select[aria-label=Type]", "press_release");
  await s.fill("input[aria-label=Link]", "https://docs.google.com/document/d/abc123DEF/edit");
  await s.fill("textarea[aria-label='Note for the client']", "Please check the quote.");
  await s.click("button:has-text('Add item')");
  await s.waitForSelector("[data-item='December press release']");
  await s.setInputFiles("input[aria-label=File]", { name: "banner.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await s.click("button:has-text('Add item')");
  await s.waitForSelector("[data-item='banner']");
  ok(sql(`select count(*) from review_items where client_id='${cid}' and file_path like '${cid}/%'`) === "1", "file uploaded under the client's folder");
  await s.waitForTimeout(1500);
  ok((await sent()).length === before, "adding items sends no email");

  // 3. Client login: wrong password, then right password; sees only their own items.
  const c = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await clientLogin(c, "pat@reviewco.test", "wrong-password-1");
  ok(await c.isVisible("text=/don.t match/i"), "wrong password refused");
  await clientLogin(c, "olive@otherreview.test", pw1);
  ok(c.url().includes("/cp/login"), "another client's contact can't use this password");
  await clientLogin(c, "PAT@reviewco.test ", pw1);
  ok(!c.url().includes("/login"), "contact signs in with email (any case) and the password");
  ok(await c.isVisible("text=December press release") && (await c.isVisible("text=banner")), "sees their items");
  ok(!(await c.isVisible("text=Secret other doc")), "never sees another client's items");
  const otherId = sql(`select id from review_items where client_id='${oid}'`);
  await c.goto(`${BASE}/cp/items/${otherId}`);
  ok(!(await c.isVisible("text=Secret other doc")), "another client's item URL shows nothing");

  // 4. Item page: Google download links and the signed file link.
  const docId = sql(`select id from review_items where client_id='${cid}' and title='December press release'`);
  await c.goto(`${BASE}/cp/items/${docId}`);
  ok(await c.isVisible("text=Please check the quote."), "shows our note");
  const hrefs = await c.$$eval("a", (as) => as.map((a) => a.href));
  ok(hrefs.some((h) => h.includes("/document/d/abc123DEF/export?format=pdf")) && hrefs.some((h) => h.includes("format=docx")), "PDF and Word downloads for a Google Doc");
  const fileId = sql(`select id from review_items where client_id='${cid}' and file_path is not null`);
  await c.goto(`${BASE}/cp/items/${fileId}`);
  const dl = await c.$$eval("a", (as) => as.map((a) => a.href).filter((h) => h.includes("/storage/v1/object/sign/review-files/")));
  ok(dl.length >= 1 && dl[0].includes("token="), "file download is a signed link");
  ok((await fetch(dl[0])).status === 200, "signed link works");

  // 5. Client asks for changes with a note: account manager gets an email.
  await c.goto(`${BASE}/cp/items/${docId}`);
  await c.fill("textarea", "Change the second paragraph please.");
  await c.click("button:has-text('Needs review')");
  await c.waitForSelector("text=Change the second paragraph please.");
  ok(sql(`select status from review_items where id='${docId}'`) === "needs_review", "status is Needs review");
  const amMail = await waitFor(async () => (await sent()).find((m) => m.toRecipients.some((t) => t.emailAddress.address === "member@yroc.test") && m.subject.includes("Needs review") && m.subject.includes("December press release")));
  ok(amMail && amMail.body.content.includes("Change the second paragraph") && amMail.body.content.includes(`/clients/${cid}/reviews`), "account manager emailed with the note and a link");
  const tk = sql(`select t.number || '|' || t.title || '|' || coalesce(s.email,'') || '|' || t.source || '|' || coalesce(c.email,'') from review_items r join tickets t on t.id = r.ticket_id left join staff s on s.id = t.assignee_id left join contacts c on c.id = t.contact_id where r.id='${docId}'`).split("|");
  ok(tk[1] === "Changes requested: December press release" && tk[2] === "admin@yroc.test" && tk[3] === "client_review" && tk[4] === "pat@reviewco.test", "ticket opened for the lead, linked to the contact");
  ok(sql(`select description like '%Change the second paragraph%' from tickets where number=${tk[0]}`) === "t", "ticket has the client's notes");
  const leadMail = await waitFor(async () => (await sent()).find((m) => m.toRecipients.some((t) => t.emailAddress.address === "admin@yroc.test") && m.subject === `New ticket for you: #${tk[0]} Changes requested: December press release`));
  ok(leadMail, "lead gets the new ticket email");
  ok(!(await sent()).some((m) => m.toRecipients.some((t) => t.emailAddress.address === "admin@yroc.test") && m.subject.startsWith("Review Co: Needs review")), "lead isn't emailed twice");

  // 6. Staff sees it, replies, and marks it ready again; client approves.
  await s.reload();
  ok((await s.textContent("[data-item='December press release'] [data-status]")).includes("Needs review"), "staff sees Needs review");
  ok(await s.isVisible("text=Change the second paragraph please."), "staff sees the client's note");
  await s.fill("[data-item='December press release'] textarea", "Done, updated the paragraph.");
  await s.click("[data-item='December press release'] button:has-text('Reply')");
  await s.click("[data-item='December press release'] button:has-text('Ready for review again')");
  await waitFor(async () => sql(`select status from review_items where id='${docId}'`) === "pending");
  ok(sql(`select status from review_items where id='${docId}'`) === "pending", "back to waiting on the client");
  ok(sql(`select t.status from review_items r join tickets t on t.id = r.ticket_id where r.id='${docId}'`) === "waiting", "ticket waits on the client");
  await c.goto(`${BASE}/cp/items/${docId}`);
  ok(await c.isVisible("text=Done, updated the paragraph."), "client sees our reply");
  await c.click("button:has-text('Approved')");
  await waitFor(async () => sql(`select status from review_items where id='${docId}'`) === "approved");
  ok(sql(`select status from review_items where id='${docId}'`) === "approved", "client approves");
  ok(sql(`select count(*) from review_items r join tickets t on t.id = r.ticket_id where r.client_id='${cid}'`) === "1", "approval goes on the same open ticket");
  await waitFor(async () => sql(`select count(*) from ticket_comments where ticket_id = (select ticket_id from review_items where id='${docId}') and body like '%marked this Approved%'`) === "1");
  ok(sql(`select count(*) from ticket_comments where ticket_id = (select ticket_id from review_items where id='${docId}') and body like '%marked this Approved%'`) === "1", "approval added as a ticket comment");
  await s.reload();
  ok(await s.isVisible(`[data-item='December press release'] [data-ticket]`), "review page links the ticket");

  // 7. Email client: only on click, chosen contacts (primary pre-checked), reply-to the account manager.
  await s.goto(`${BASE}/clients/${cid}/reviews`);
  ok(await s.isDisabled("[data-email-open]"), "email button needs items picked");
  await s.check("input[aria-label='Include banner']");
  await s.check("input[aria-label='Include December press release']");
  await s.click("[data-email-open]");
  ok(await s.isChecked("input[aria-label='Pat Owner']") && !(await s.isChecked("input[aria-label='Sam Helper']")), "primary contact pre-checked");
  await s.check("input[aria-label='Sam Helper']");
  await s.fill("textarea[aria-label=Message]", "Two things ready for you.");
  await s.click("button:has-text('Send email')");
  const cmail = await waitFor(async () => (await sent()).find((m) => m.toRecipients.some((t) => t.emailAddress.address === "pat@reviewco.test")));
  ok(cmail, "client email sent");
  ok(cmail.from === "noreply@yroc.test", "from no-reply");
  ok(cmail.toRecipients.length === 2 && cmail.toRecipients.some((t) => t.emailAddress.address === "sam@reviewco.test"), "to both chosen contacts");
  ok(cmail.replyTo?.[0]?.emailAddress.address === "member@yroc.test", "replies go to the account manager");
  ok(cmail.subject === "Review Co: 2 items are ready for your review", "subject");
  const body = cmail.body.content;
  ok(body.startsWith("Hi Pat and Sam,") && body.includes("Two things ready for you.") && body.includes("- December press release") && body.includes("/cp") === false && body.includes("clients.yrocconsulting.com"), "body: greeting, message, items, portal link");
  ok(!body.includes(pw1), "password never in the email");
  ok(!/\u2014/.test(body + cmail.subject), "no em dashes");
  await s.waitForSelector("[data-email]");
  ok(sql(`select count(*) from review_items where client_id='${cid}' and emailed_at is not null`) === "2", "items marked emailed");
  ok(!(await sent()).some((m) => m.toRecipients.some((t) => t.emailAddress.address === "olive@otherreview.test")), "other client never emailed");

  // 8. New password signs the client out; turning off blocks sign-in.
  await s.click("button:has-text('Set new password')");
  await s.waitForFunction((old) => document.querySelector("[data-new-password] code")?.textContent?.trim() !== old, pw1);
  const pw2 = (await s.textContent("[data-new-password] code")).trim();
  await c.goto(`${BASE}/cp`);
  ok(c.url().includes("/cp/login"), "old session ends after a password change");
  await clientLogin(c, "pat@reviewco.test", pw1);
  ok(c.url().includes("/login"), "old password no longer works");
  await clientLogin(c, "pat@reviewco.test", pw2);
  ok(!c.url().includes("/login"), "new password works");
  s.once("dialog", (d) => d.accept());
  await s.click("button:has-text('Turn off')");
  await s.waitForSelector("[data-access=off]");
  await c.goto(`${BASE}/cp`);
  ok(c.url().includes("/cp/login"), "turned off: signed out");

  // 9. Archive hides it from the client.
  sql(`update client_portal_access set enabled = true, version = version + 1 where client_id='${cid}'`);
  await s.reload();
  await s.click("[data-item='banner'] button:has-text('Archive')");
  await waitFor(async () => sql(`select archived from review_items where client_id='${cid}' and file_path is not null`) === "t");
  await clientLogin(c, "pat@reviewco.test", pw2);
  ok(!(await c.isVisible("text=banner")), "archived item hidden from the client");

  // 10. Rate limit: after 8 failures for an email, even the right password is refused for a while.
  await c.context().clearCookies();
  for (let i = 0; i < 8; i++) await clientLogin(c, "sam@reviewco.test", "nope-nope-" + i);
  await clientLogin(c, "sam@reviewco.test", pw2);
  ok(c.url().includes("/login") && (await c.isVisible("text=/too many/i")), "rate limited after repeated failures");

  // 11. Staff pages stay private: a signed-out visitor to /clients goes to /login, and the client cookie doesn't help.
  await c.goto(`${BASE}/clients/${cid}/reviews`);
  ok(/\/login(\?|$)/.test(c.url()) && !c.url().includes("/cp/"), "client cookie gives no staff access: " + c.url());

  await browser.close();
  console.log("CLIENT PORTAL E2E PASSED");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
