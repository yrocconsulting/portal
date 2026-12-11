@AGENTS.md

# Yroc Portal: working notes

Internal ticketing + client operations for Yroc Consulting (owner: Cory Long). Separate app from the
marketing site (`yrocconsulting/staging`). Users: internal staff (1 to 5 people) and, later, Claude.

## Rules
- Never use em dashes in copy, comments or UI text. Use commas, colons or periods.
- Brand: ink #0B1220, green #7ED957 (dark green #3F8F1C on light), steel #547590. Inter / Inter Tight
  (local font files in `src/fonts`). Tailwind theme tokens in `src/app/globals.css`.
- White-label clients (`clients.white_label`) are served through agency partners. They are never named
  on the website or used as case studies. Keep the badge visible wherever a client is shown.
- No secrets in the repo or in chat. Supabase publishable key + URL are public by design; anything else
  (service role key, Microsoft Graph secret, Anthropic key) goes in Vercel/Supabase/GitHub secrets.
- The portal never emails clients automatically. The one exception is the review portal's Email client button
  (a person picks the items and contacts and clicks Send; from no-reply, reply-to the account manager). All other mail is internal, sent from the no-reply mailbox
  to active staff only: confirmations to whoever forwarded an email, and ticket notifications
  (`src/lib/notify.ts`: assigned to you, client reply on your ticket). Triggers queue them in
  `notifications`; `notifySoon()` sends after each action, the daily cron catches up. Each person picks
  which kinds they get on their profile (`staff.notify_*`, new-ticket emails on by default).
- Claude-assisted work must post drafts to the ticket for a person to approve. Nothing is sent to a
  client or published automatically.

## How it works
- Next.js 16: `src/proxy.ts` (replaces middleware) refreshes the Supabase session and sends signed-out
  users to `/login`. `params`/`searchParams` are Promises. Cache Components are off on purpose: every
  page depends on the signed-in user. Read `node_modules/next/dist/docs/` before using a new API.
- Auth: `src/lib/auth.ts` `requireStaff()` / `requireAdmin()` at the top of every page and server
  action. Access is enforced again in Postgres by RLS (`public.is_staff()`). The secret key client
  (`src/lib/supabase/admin.ts`) is only for machine endpoints with no signed-in user that check their
  own secret: the email intake (`src/lib/email/`, `/api/email/*`), `/api/prt/ingest`, the daily
  `/api/cron/daily`, and the Search Console sync (`src/lib/gsc/`, also run by admins via Sync now).
- Google Search Console: service account JWT auth in `src/lib/gsc/google.ts` (no Google SDK),
  stored per property in `gsc_*` tables and matched to clients via `gsc_site_url ?? domain`.
- Google Business Profile (`src/lib/gbp/`, `/business-profiles`): one OAuth connection to the agency's
  @gmail.com manager account (admin clicks Connect; refresh token encrypted with `CREDENTIALS_KEY` in
  app_settings `gbp_oauth`; env GOOGLE_OAUTH_CLIENT_ID/SECRET). Synced daily by the cron and by Sync now:
  daily numbers, monthly search terms and reviews into `gbp_*`. Profiles match clients by website domain
  unless an admin picks one. New reviews (not on the first import) email the client's account manager and
  lead. Client reports show totals only (`gbp_display`, auto = when it's up), never review text or names.
  Needs Google's API access approval (quota is 0 until then). Tests: `tests/mock-gbp.cjs` (port 4040,
  GBP_API_BASE / GBP_AUTH_URL / GBP_TOKEN_URL) and `tests/e2e-gbp.cjs`.
- Local Falcon (`src/lib/localfalcon/`, `/local-rankings`): map rank grid scans (heat maps). Read only: lists
  locations and scan reports, never runs scans or searches (credits). Key: env LOCALFALCON_API_KEY (form field
  `api_key`). Synced daily by the cron and by Sync now: 18 months the first time, then the last 2 weeks again.
  Locations match clients by linked Business Profile or website domain unless an admin picks one (bulk upserts
  always carry client_id/matched_by so an admin's choice is never wiped). Client page card, Growth chart (SoLV
  per keyword), monthly results (`results.local`) and a client report section (`lf_display`, auto = SoLV up).
  A report month's scan window is the 8th through the 7th of the next month (a scan on Dec 1 is November's result),
  compared with the latest scan up to the 7th.
  The sync also fetches each new scan's full report (up to 80 per run; 202 = still processing, retried later)
  into `lf_scans.grid` (rank per point) and `competitors` (top 12, client flagged). Scan page
  `/clients/[id]/local/[report_key]`: map image (`image`, ranks on a Google map), scan timeline, grid
  breakdown (`src/lib/localfalcon/buckets.ts`, shared with the client report), competitors, explanation.
  Admins can Remove (hide) locations the account uses for other things (`lf_locations.hidden`): kept hidden
  by the sync, never matched, their scans no longer pulled; restorable from Hidden.
  Tests: `tests/mock-localfalcon.cjs` (port 4050, LOCALFALCON_API_BASE) and `tests/e2e-localfalcon.cjs`.
- Facebook Ads (`src/lib/meta/`, `/ads`): Meta Marketing API, read only (GET insights; never changes ads). An admin
  pastes a Business Manager system user token (ads_read); it's checked with `/me`, stored encrypted (CREDENTIALS_KEY)
  in app_settings `meta_ads`, and swapped weekly for a fresh 60-day token when META_APP_ID/META_APP_SECRET are set
  (also used for appsecret_proof). Version pinned by META_GRAPH_VERSION (default v25.0). Daily sync: accounts
  (`/me/adaccounts`), daily account totals into `meta_daily` (13 months first, then the last 28 days again), monthly
  reach (`meta_months`, reach isn't additive) and monthly campaigns. Results use Meta's grouped action types once
  each: lead, onsite_conversion.messaging_conversation_started_7d, omni_purchase (+ value), click_to_call_native_call_placed.
  Accounts match clients by name unless an admin picks one; Remove hides. Client page card (only for clients with an
  ad account), `results.ads`, client report section (`ads_display`, auto = any spend that month).
  Tests: `tests/mock-meta.cjs` (port 4060, META_GRAPH_BASE) and `tests/e2e-ads.cjs`.
- AI visibility: the website repo's Monday `ai-stats` job posts full ProRankTracker results to
  `/api/prt/ingest` (secret `PRT_INGEST_SECRET` here, `PORTAL_INGEST_SECRET` there). Results are stored
  by domain and joined to clients via `tracking_domain ?? domain` at read time.
- Email intake: staff forward client mail to the tasks@ shared mailbox (env HELPDESK_MAILBOX) (clients keep emailing their account
  manager; nobody's personal mailbox is read). `src/lib/email/parse.ts` (pure, unit tested) reads the
  forward; `process.ts` files it. Only active staff senders create tickets; others go to Inbox review.
- Client logins: `client_credentials.password_enc` is encrypted in the app (`src/lib/crypto.ts`,
  key `CREDENTIALS_KEY`). Never select `password_enc` into anything sent to the browser; reveal goes
  through `revealPassword()`, which logs to `credential_views`. The sheet import never reads logins.
- Profiles: people change their own details only through `update_my_profile()` (can't touch role or
  access); admins update `staff` directly. Photos: private `avatars` bucket, folder per person,
  displayed via `avatarUrls()` (signed links).
- Monthly reports: `packages` + `package_items` are templates; `start_monthly_report()` copies the
  items into `report_items`, so editing a package never changes past months. Complete = archived and
  read-only (server actions refuse edits); only admins reopen or delete. `wins` is captured for a
  future client-facing report.
- Client reports: `buildSnapshot()` (`src/lib/client-report.ts`) is the only thing that decides what a
  client sees; keep it client-safe. Public page `/r/[token]` uses the anonymous key and the
  `get_shared_report()` function, never the secret key. White label (`brand: "none"`) must never
  render "Yroc" anywhere, including titles and metadata.
- Client-facing checklist items show `client_text` (or `client_text_no_notes` when the item has no notes) plus the
  item's note and links, unless the note is marked team-only (`report_items.note_private`). The PR item's note
  isn't repeated (it has its own section). Non-client-facing items and their notes never show.
- Report links: `reportLinkBase()` (`src/lib/report-link.ts`). Yroc-branded reports link to
  yrocconsulting.com/reports/<token>, which the website serves by fetching `/r/<token>` (its
  `inc/client-reports.php`; the `report-brand` meta tag tells it white label redirects back here). White label
  always uses the portal's own /r/ link. Old /r/ links keep working.
- Growth charts (`/clients/[id]/growth`, `src/lib/growth.ts`, `growth/charts.tsx`): AI visibility (weekly PRT),
  Google Search and Google Maps by complete Monday-to-Sunday weeks, an indexed "overall visibility" chart (each
  series as % change from its own first 4 weeks; never a dual axis), prompt trends, and a branded PNG for
  marketing (`growth/export.ts`, canvas). The image leaves the client name off unless chosen; white-label
  clients never get one. Series colors are validated for color blindness: AI #3F8F1C, Google #1F6FC5,
  Maps #D4559A. Client reports also show AI visibility over time (`ai.trend`, up to 26 weeks).
- Fees: `clients.monthly_fee` is admin-only in the UI (client form, client details, Revenue page);
  `updateClientRecord` only touches it when an admin's form includes it. Not shown on the clients list. Changes are logged by trigger
  into `client_fee_history`; `snapshot_revenue()` saves the month's expected total in `revenue_months`.
- Content drafts (`/drafts`, `src/lib/drafts/`): Claude (`MODEL` in `claude.ts`, key `ANTHROPIC_API_KEY`) suggests 3 angles from the
  client's tracked prompts, GSC queries and wins, then writes the piece reading only the client's site (web fetch).
  Work runs in `after()` and the page polls. Drafts are posted to a ticket for review; never published or sent.
  Locally: `node tests/mock-anthropic.cjs` and start next with `ANTHROPIC_BASE_URL=http://127.0.0.1:4030` (the
  sandbox sets its own ANTHROPIC_BASE_URL, which .env.local can't override).
- Client review portal (`clients.yrocconsulting.com`, `src/app/cp`, `src/lib/client-portal/`): clients review Google Docs
  and files and choose Needs review or Approved, with notes. `src/proxy.ts` rewrites that host (env CLIENT_PORTAL_HOST)
  to `/cp/*` and nothing else is served there; `/cp` also works on the portal host for testing. Sign-in = any contact's
  email on the client + one password per client (`client_portal_access`, scrypt hash, shown to staff once; a new
  password or Turn off bumps `version`, which ends every session). Session cookie `yroc_cp` is HMAC-signed with a key
  derived from CREDENTIALS_KEY. Client pages use the secret key client, so every query in `data.ts` must filter by the
  session's client_id. Files live in the private `review-files` bucket (`<client_id>/...`), served by short signed links.
  Google Docs/Sheets/Slides get PDF/Word/Excel/PowerPoint export links (need "Anyone with the link"). Staff manage it at
  `/clients/[id]/reviews`. A client decision opens a ticket (source `client_review`, `review_items.ticket_id`) for the
  lead, or the account manager when there's no lead; later notes and decisions go on that ticket as client replies while
  it's open, and Ready for review again sets it to waiting. Others on the client get the `review_response` email. White-label items
  go to the agency partner (Yroc branding is fine there; every item is downloadable). Login attempts are rate limited
  (`client_portal_attempts`). Tests: `tests/e2e-client-portal.cjs` (with mock-graph).
- Ticket helpers: `tickets.assignee_id` is the main owner; `ticket_helpers` lists others "also working on it" (new ticket
  form checkboxes, ticket sidebar). Helpers count as "mine" everywhere (`mineFilter()` / `helperTicketIds()` in
  `src/lib/queries.ts`), get the new-ticket email ("added you to") and client-reply emails. Triggers log
  helper_added/helper_removed events and drop a helper who becomes the assignee. Tests: `tests/e2e-helpers.cjs`.
- Data: server components and server actions use `src/lib/supabase/server.ts`. The browser client is
  only for direct uploads to the private `attachments` bucket.
- Schema: `supabase/migrations/` (new file per change). Ticket history is written by triggers into
  `ticket_events`; don't write events from the app.
- Redirects must use `requestOrigin()` (`src/lib/origin.ts`), not `nextUrl.origin`.

## Testing
Local Supabase in Docker (`npm run db:start`, `npm run db:reset`), then `npm run build && npm start`
and `npm run test:e2e` (Playwright, signs in via Mailpit magic links). Run typecheck, lint, build and
the e2e test before pushing.
