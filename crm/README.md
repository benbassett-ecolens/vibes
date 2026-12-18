# Ecolens CRM

A self-hosted CRM for Ecolens, built to run on Google Cloud (Cloud Run + Cloud SQL) at a
subdomain such as `crm.ecolens.io`, with sign-in restricted to `@ecolens.io` Google Workspace
accounts.

The feature set was chosen after looking at how HubSpot, Salesforce, Pipedrive, Attio, Close and
Zoho handle the same problems; the parts that matter for a small B2B team are built in, the
enterprise sprawl is not.

## Features

| Area | What you get |
| --- | --- |
| **Deals** | Kanban board per pipeline with drag-and-drop between stages, a sortable list view, search, owner filter, won/lost filter. Sort by board order, newest/oldest, A to Z / Z to A, or next-step due date (soonest or latest first; deals with no next step sort last). Cards show amount, days in stage, the next step's type and due date (subject on hover), overdue-task count, owner, and **rotting** (red edge when a deal sits idle past the stage's limit, as in Pipedrive). |
| **Stages** | Any number of pipelines; each stage has a win probability (feeds the weighted pipeline), a kind (open / won / lost), a **forecast category** (pipeline / best case / commit, as in Salesforce), a rot-after-days limit, a colour, and drag-to-reorder. Moving a deal to a lost stage prompts for a lost reason. |
| **Timestamps on everything** | Every table has `created_at` / `updated_at`. Every create, update, archive, delete, stage move and task completion is written to an **audit log** with the actor and a field-by-field before/after diff. Every stage move is also written to **deal stage history** with entered/exited times, so time-in-stage is exact. Deal, contact and company pages show a merged timeline of activities, stage moves and edits; activities and tasks in the timeline can be edited in place. |
| **Contacts & companies** | Sortable, searchable tables; detail pages with timeline, related deals and contacts; archive/restore. |
| **Activities** | Notes, calls, emails, meetings and tasks against any deal/contact/company. Tasks and meetings have due dates and an assignee; the Tasks page shows open / overdue / today / completed, per owner. Logging activity resets a deal's rot timer. |
| **Reports** | Headline tiles (open pipeline, won, win rate, sales cycle, recurring revenue, contract value, contracts ending) that each link to the report behind the number, plus a **custom report builder** over deals, contacts, companies, tasks and outcomes: filters, columns, group-by with totals, CSV, shareable links and team-wide saved reports. |
| **Sorting** | Every list endpoint accepts `sort` + `dir` against a per-endpoint whitelist; every table header toggles it. |
| **Export** | CSV for deals, contacts, companies, activities, stage history and the full audit log. |
| **Gmail & Calendar sync** | Each person connects their own Google account (Settings). Emails and calendar invites that involve a CRM contact are logged automatically as email/meeting activities on the right deal, with a link back to Gmail/Calendar. Meeting participants become contacts and are associated with companies by email domain; after every sync, unlinked contacts whose domain identifies a company are linked to it. Senders we cannot match are listed so you can create the contact in one click. Customer emails reset a deal's rot timer. |
| **Slack to-dos** | Every task assigned to you is mirrored to a Slack DM with a **Mark done** button. Done in Slack = done in the CRM; done in the CRM updates the Slack card. `/todo <what> \| <when>` in Slack creates a CRM task. A nudge lands in the card's thread when the task comes due. |
| **Products** | A product catalogue (one-time, monthly, or percent-of-basis pricing), each mapped to a business unit. Add lines to a deal and the deal amount becomes the sum of the lines; reports show revenue by product. |
| **Required fields** | A deal cannot be created without a main contact that has an email address, an expected close date, a lead source, a deal type (new business / renewal / upsell) and a scheduled next activity (date + description). Company is optional and fills in from the main contact when known. Contract length is optional at creation and required to close won. |
| **Flags** | Every open deal is checked for: close date overdue, overdue activity, no next step, rotting. Flags appear on board cards, in the list (with a filter), on the deal page, on the dashboard and in Reports. |
| **Renewals** | Closing won records the contract start date (defaults to the close date). 45 days into the contract (`RENEWAL_LEAD_DAYS`) the scheduled job creates the renewal deal: same company, contact, owner and products, expected close = contract end date, and a task 90 days before the end to start the renewal conversation. |
| **Users & roles** | Anyone with an `@ecolens.io` Workspace account is created on first sign-in as a member. Admins can also add a person ahead of time in Settings (name, email, role) so deals and next steps can be assigned to them before they first sign in; their Google name and photo fill in at that login and the role set here sticks. Admins (seeded from `ADMIN_EMAILS`, or promoted in Settings) manage pipelines, stages, lost reasons and users, and can deactivate accounts. |

## The login gate

1. The browser uses Google Identity Services to get an ID token.
2. The server verifies the token's signature and audience with `google-auth-library`, then
   **additionally** requires `email_verified = true`, `hd = ecolens.io` (the hosted-domain claim
   Google only sets for Workspace accounts) and an `@ecolens.io` address. Consumer Gmail accounts
   and other Workspace domains are rejected before a user row is created.
3. A signed, `HttpOnly`, `SameSite=Lax`, `Secure` session cookie is issued (`SESSION_HOURS`).
   Every API request re-reads the user, so deactivating someone takes effect immediately.
4. Everything under `/api` except `/api/auth/*` and `/api/health` requires the session; the SPA
   itself renders only the login page without one.

Optional belt-and-braces: put [Identity-Aware Proxy](https://cloud.google.com/iap/docs/enabling-cloud-run)
in front of the Cloud Run service with an `ecolens.io` domain principal. The app's own gate still
applies behind it.

## Gmail & Calendar sync

Per-user OAuth, read-only scopes (`gmail.readonly`, `calendar.readonly`). We store the refresh
token encrypted (AES-256-GCM, key from `TOKEN_ENCRYPTION_KEY` or `SESSION_SECRET`) and keep only
message headers + Gmail's ~200-character snippet, never bodies or attachments. Purely internal
threads (all `@ecolens.io`) are ignored.

- **Gmail**: every run lists messages since the last watermark (minus a day of overlap) excluding
  spam, trash, promotions, social and updates; one activity per RFC `Message-ID`, so two reps on
  the same thread produce one record. Direction (sent/received) comes from the From header.
- **Calendar** (on by default; set `CALENDAR_SYNC=off` to disable): first sync pulls 180 days back / 120 days ahead, then incremental via the API's
  `syncToken`; cancelled events remove the meeting, time changes update it, past meetings are
  marked completed. Dedup key is `iCalUID`. Every outside participant of a synced meeting becomes
  a contact (linked to the company their email domain identifies, or left unlinked for personal
  addresses), and the meeting lands on that company's deal. Accounts connected before calendar
  was on must click **Reconnect to add calendar** once in Settings to grant the scope.
- **Matching**: external addresses → `contacts.email`; the activity attaches to the newest open
  deal naming that contact (else one at their company). A domain identifies a company when it is
  the company's `domain`, the host of its `website`, or the domain of contacts already linked to
  it; name similarity is only a suggestion for the Settings linker. If no contact matches but the sender's
  domain belongs to a company, a contact is created automatically and the
  item is logged. Everything else is kept as an unmatched sender, grouped by domain in Settings,
  with "Create contact" (which also teaches the company its domain) and "Ignore domain"
  (team-wide; common vendor/system domains are pre-ignored).
- **Scheduling**: Cloud Scheduler calls `POST /api/internal/sync` every 10 minutes with
  `Authorization: Bearer $SYNC_SECRET` (set up by `deploy/setup-gcp.sh`). The same endpoint runs
  retention maintenance. Locally, set `SYNC_INTERVAL_MINUTES=10` for an in-process timer.

Setup: on the OAuth client add `https://crm.ecolens.io/api/google/callback` as an **Authorized
redirect URI**, enable the **Gmail API** and **Google Calendar API** in the project, and set
`GOOGLE_CLIENT_SECRET` and `APP_BASE_URL`. Because the consent screen is *Internal*, Google's
restricted-scope verification is not required.

## Slack to-dos

Create a Slack app from this manifest (api.slack.com/apps → Create New App → From manifest),
install it to the workspace, and set `SLACK_BOT_TOKEN` (xoxb-…) and `SLACK_SIGNING_SECRET`:

```yaml
display_information:
  name: Ecolens CRM
features:
  bot_user: { display_name: Ecolens CRM, always_online: true }
  slash_commands:
    - command: /todo
      url: https://crm.ecolens.io/api/slack/webhooks/commands
      description: Add a to-do to the CRM
      usage_hint: "Send proposal to Acme | tomorrow 9am"
oauth_config:
  scopes:
    bot: [chat:write, im:write, users:read, users:read.email, commands]
settings:
  interactivity:
    is_enabled: true
    request_url: https://crm.ecolens.io/api/slack/webhooks/interactions
```

How it stays in sync: the CRM posts a Block Kit card (with the task's deal, contact, due date and a
**Mark done** button) to the assignee's DM when a task is created or assigned, and stores the
message id on the activity. Completing or reopening in the CRM calls `chat.update` on that card.
Pressing the button sends a signed interaction to `/api/slack/webhooks/interactions`; the server
verifies the Slack signature, maps the Slack user to the CRM user by email, completes the task,
writes the audit entry (`via: slack`) and updates the card. Slack's own "Later / To-do" list has no
public API, so the card-in-DM is the integration point. Users link their Slack account by email
automatically; Settings has a "Send test DM" and "Send my open tasks to Slack" button.

## Text messages by email

Ecolens does not own the phone numbers reps text from, so there is no carrier sync; the rep decides
what is relevant and sends it in. From the phone: share the text (or a screenshot) to Mail, address
it to the **log address** (`LOG_INBOX_ADDRESS`, default `crmlog@ecolens.io`), put the company or
contact name in the subject, send. Any subject starting with `log:` (or `text:` / `sms:`) counts
too, whoever it is sent to.

The Gmail sync (every 10 minutes) processes the **sent copy** in the rep's own mailbox, so the rep
must have Gmail connected in Settings. `crmlog@ecolens.io` is a Google Group the sales team belongs
to, which doubles as a shared feed of what everyone is texting prospects; the copies that arrive in
other members' inboxes are recognised and skipped, so a text is never logged twice.

For each log email the sync fetches the full message, strips the `log:` prefix, forwarded headers
and "Sent from my iPhone" boilerplate, keeps image and PDF attachments, and ranks the rep's open
deals: a company, deal or contact named in the subject or body wins, otherwise most recently touched.
A named match is logged straight away as a `text` activity (source `gmail`, screenshot stored in
`attachments`, deal's last-activity date bumped, audit entry). Anything unnamed waits in Settings →
*Text messages by email* with a deal dropdown. The previous Slack share-to-channel path was removed
(migration 014 drops its table); Slack keeps the to-do sync only.

## VARs, ERPs, ISVs and news search

Value-added resellers, ERP publishers and independent software vendors get their own record types:
**VARs**, **ERPs** and **ISVs** in the sidebar, backed by `companies.kind = 'var' | 'erp' | 'isv'` so contacts, deals, email matching, the org chart
and the timeline work unchanged. The Companies page hides
VARs; the VAR page lists them with ecosystems, contacts and notes; the company picker on deals shows
both. Imported rows whose partner type contains "VAR" land there (migration 011 backfills).

Each VAR page, and the VARs list, has a **News & research** box: type a question in plain English
("any leadership changes this year?", "which of our VARs were acquired?") and Claude answers it with
live web search, citing sources. Answers are saved under the question with who asked and when, so
the team shares one research trail per VAR. Mechanics: `server/ai/news.ts` makes one Messages API
call (`claude-opus-5-5`, override with `AI_MODEL`) with the server-side `web_search_20260209` tool,
capped at a dozen searches, resumes `pause_turn`, and stores the text plus cited URLs in
`company_news`. Cost is a few cents per question.

Setup: create an API key at console.anthropic.com, store it as the `crm-anthropic-api-key` secret,
and redeploy (`deploy/setup-gcp.sh` binds it to `ANTHROPIC_API_KEY` when the secret exists):

```bash
read -rsp "Anthropic API key: " K; echo; printf '%s' "$K" | gcloud secrets create crm-anthropic-api-key --data-file=- --replication-policy=automatic; unset K
~/vibes/crm/deploy/prod.sh
```

## Mobile view

`/m` is a phone-first version of the CRM for show floors: same login, same API, same data, no
sidebar. A phone landing on `/` is sent there (add `?desktop=1` to stay on the full app); the
desktop sidebar has a *Mobile view* link. Screens: **Home** (search deals, companies and people;
my deals most recent first; what is due today), **Log** (pick a deal, company or person, tap
note/meeting/call/text, type, optional next step with tap-to-pick dates), **New deal** (company
search-or-create, contact search-or-create, lead source chips defaulting to Event, type, amount,
expected close defaulting to +90 days, follow-up task defaulting to "Follow up after the show" in
2 days, optional first note: three typed fields and one tap), **Deal** (stage change, log a note,
recent activity with tap-to-complete) and **New contact**. The site is installable: a web app
manifest and a small service worker cache the app shell, so Add to Home Screen gives a one-tap
icon that opens straight to `/m`. API calls are never cached and nothing is queued offline.

## Outcomes (what Ecolens wins for its clients)

Ecolens sells as its clients' sales team, so the SQLs and wins it produces for a client are tracked
apart from the Ecolens pipeline, under **Outcomes** in the sidebar. A client is any company with
**terms**: a fee per accepted SQL and a win percentage of accepted LCV (admins set and change them;
every client's are different). An outcome is one customer of the client, the partner it came
through (linked to a VAR/ERP/ISV record when the name matches), its product, SQL / win / lost
dates, LCV as reported and as accepted, computed fees, a status (submitted, accepted, adjusted,
declined, invoiced, paid), who at the client decided and when, the billing month, and notes.

Fees follow the terms unless a row is marked hand-typed; a declined outcome earns nothing; the win
fee uses the accepted LCV when the client adjusted it. Everything is editable because clients
challenge these, and every edit is audited, visible as History on the row. Quick-add logs an SQL or
win in one line. The **Monthly statement** view totals accepted and adjusted outcomes per client for
a billing month, with a CSV export to send for approval. Clients are added by hand (+ Client: an
existing company or a new one) and their terms typed in; the signed agreements' terms were seeded
once by migration 019. None of this touches deals, the board, or pipeline reports.

## Organization chart

The Companies tab lists every record of every kind (customers and prospects, VARs, ERPs, ISVs) with
a type filter; the VAR, ERP and ISV tabs are filtered views of the same records.

Every company and VAR page has an **Organization** card: a top-down chart of its contacts built from
`contacts.reports_to_id`, with each person's title, department and role in the buying decision
(decision maker, champion, influencer, blocker, user; the card's top edge is coloured by role).
**Edit chart** turns each box into two dropdowns (reports to, role) that save immediately; the
contact form has the same fields. The server refuses self-reports, managers at another company
and reporting loops. People with no manager sit at the top level, so a company with no lines set
simply shows a row of boxes.

## Reports

The Reports page is two rows of headline tiles plus **custom reports**. The tiles respect one
filter set: pipeline, owner, **deal type**, **lead source**, **product**, **ecosystem**,
**partner type**, **stage**, a date range, and a **date basis** that decides what "in range"
means: `closed` (close date, the default), `created` (creation date) or `expected` (expected
close date, which also limits the open pipeline to the window: the forecast view). Filters are
in the URL, so a view can be bookmarked or shared. Tiles show the change versus the prior period
of the same length with the same filters.

Tiles: open pipeline, won, win rate, median sales cycle, monthly recurring (from monthly product
lines on running contracts), recurring in pipeline, contract value won (full term), contracts
ending within 90 days. **Every tile is a link**: it opens the custom report whose rows make up
the number (same filters, sensible columns), so "Won $1.3M" turns into the list of the deals that
were won in range, ready to refine, group, export or save.

### Custom reports

**Reports → New report** (or any tile) opens the report builder. A report is: an **object**
(deals, contacts, companies, tasks & activity, outcomes), any number of **filters** (all must
match), either a list with chosen **columns** and a sort, or a **group by** with totals (count,
sum, average, lowest, highest of any numeric field). Grouping by a date field buckets the
rows into date ranges: per day, week, month (default), quarter or year, oldest first. Results are a table with clickable rows,
a CSV button and a **Copy link** that encodes the whole definition in the URL. **Save** stores
the report for the whole team; saved reports are listed on the Reports page.

Filter operators depend on the field type: text (contains, is, is empty…), choice fields (is,
is any of), numbers and money (>, ≥, <, ≤, between), dates (between, in the last N days, in the
next N days, on or after, on or before, is empty). Date comparisons are whole days.

Each object exposes its own fields and the computed ones that matter: deals carry stage, status,
forecast category, first-year value, weighted value, retainer, monthly recurring, full contract
value, contract end date, days in stage, age, sales cycle, next step due, open next steps,
activities in the last 30 days and the product list; companies carry contact, open / won / lost
deal counts and values and last activity; contacts carry email domain, buying role, reports-to
and activity counts; activities carry a state (open, overdue, done, logged) and days overdue;
outcomes carry kind (SQL / won / lost), fees and billing month. The catalog is in
`server/reports/engine.ts`; the client never sends SQL, only field keys and values that the
server binds as parameters.

## Daily briefing sheet

The CRM pushes a snapshot into one Google Sheet, **Ecolens Shared › Ecolens CRM › "Daily
Briefing Data"**, and overwrites it on every run. Anything that needs CRM data for a daily
briefing (David's routine, a dashboard) reads that sheet through its own Google access, so no
CRM key or login is handed out.

Tabs: **Summary** (published-at, open deals and pipeline, weighted, won and lost in the last 30
days, win rate, monthly recurring, recurring in pipeline, contracts ending within 90 days),
**Open deals** (every open deal with value, recurring, contract value, expected close, next step
due, days in stage, last activity, products, deal type, lead source, ecosystems and attention
flags), **Needs attention** (open deals with no next step), **Next steps** (open tasks due within
14 days or overdue), **Closed last 30 days** and **Contracts ending 90 days**. Every deal row ends
with its CRM link. Header rows are frozen; values are raw (ISO dates, plain numbers).

How it runs: Cloud Scheduler job `crm-briefing` calls `POST /api/internal/briefing` daily
(`BRIEFING_SCHEDULE`, default 02:00 in `BRIEFING_TZ`, default America/Chicago (Central)) with the same
shared secret as the sync job. Admins can also press **Publish now** in Settings → Daily briefing
sheet, which shows the last runs. Each run is recorded in `briefing_publishes`.

Setup: the Cloud Run service account (`<project-number>-compute@developer.gserviceaccount.com`)
writes the sheet with Application Default Credentials, so the spreadsheet must be shared with
that account as an editor, the Sheets API must be enabled (the deploy script does this) and
`BRIEFING_SHEET_ID` must be set (`deploy/prod.sh` sets it). To point at another sheet, share it
the same way and change the id.

## EcoNet

EcoNet (the ecolens-ai-innovation-lab/econet repo) is Ecolens's own product for VARs; the two
platforms are independent and talk nightly. The CRM pulls EcoNet's **partner roster**
(`GET /api/partner/roster`, EcoNet docs/partner-api.md) at 01:30 Central, before the briefing
sheet, and from Settings → EcoNet → **Sync now**:

- Every EcoNet VAR and ISV becomes a CRM company of that kind, matched by EcoNet id, then by
  website domain, then by exact name; one that matches nothing is created with its ecosystems and
  an "Added from EcoNet" note. Matching never duplicates a company you entered by hand.
- Each linked company is stamped with EcoNet status, licensed and active seats (ISVs: account
  count), ecosystems in use and last sign-in. The company page shows an **EcoNet** card, the VAR
  and ISV lists an **EcoNet** badge, and EcoNet ecosystems are added to the company's (never
  removed).
- An open **seat overage** in EcoNet (active users above the licence) creates one task for the
  company owner, "EcoNet seat overage: …", due in three days, once per alert. A status change
  (active ↔ inactive) is written to the company's timeline.
- Settings → EcoNet shows the linked counts and the last runs; each run is in `econet_syncs`.

Auth is keyless: on Cloud Run the service identity mints a Google ID token for EcoNet's address
and EcoNet accepts the CRM's service account email from its `PARTNER_API_CALLERS` list. Set
`ECONET_URL` (deploy/prod.sh sets https://econet.ecolens.io); the deploy script then creates the
`crm-econet` scheduler job (`ECONET_SCHEDULE`, default `30 1 * * *` in `BRIEFING_TZ`). Locally,
`ECONET_DEV_TOKEN` sends a static bearer instead of an ID token. Migration 028. Code in
`server/econet/`.

## Roles

Two roles. **Admins** (Ben, David and Max, set by migration 017) manage products, pipelines and
stages, imports, Start fresh, and other users' roles. **Members** are everyone else who signs in with
an ecolens.io account; they see and edit every deal, contact and company. Admins change roles in
Settings → Users. `ADMIN_EMAILS` only seeds the role the first time an address signs in; after that
the Settings page is the source of truth.

## Contact review & deletion

Anyone can press **⚑ Flag for review** on a contact (duplicate, left the company, wrong person,
junk…) with an optional note. The contact is unchanged, shows a *review requested* badge on its
page and a ⚑ in the contacts list, and lands in **Settings → Contact review**, an admin-only
queue (oldest first) that shows who flagged it, the note, and how many deals and activities hang
off it. Admins choose **Keep** (clears the flag), **Archive** (archives and clears), or **Delete**.
Admins can also Keep or Delete straight from the contact page. Delete is permanent and only admins
can do it: the row goes away, its deals and activities stay and lose the link, and the audit log
keeps a snapshot (name, email, phone, title, company, note) with the unlinked counts. Migration 027.

## Business units

Business units are an admin-managed list in **Settings → Business units**: rename in place,
add, remove. The defaults are **VAR Services, ISV Services, AI Services, EcoNet**. Every product
maps to one (Settings → Products, the Business unit column; admins only). A deal carries a
**primary business unit** that fills itself from the deal's first product line that has a unit,
and stays as set when someone picks it by hand on the deal form (leave the field on "From
products (auto)" to keep it automatic). Mapping a product later fills every deal that carries it
and has no unit yet. An auto-created renewal copies the unit of the deal it renews. Renaming a
unit renames it everywhere at once; removing one clears it from the products and deals that
carried it (the card shows those counts before you confirm).

Where it shows up: the Deals toolbar filter and the Reports toolbar filter (both match the
deal's own unit only, so every deal counts under exactly one unit), a Business unit column in
the deal list, the deal page, the Reports tiles and their linked reports, the report builder
(`Business unit` to filter or group by; `Product business units (from lines)` lists the units
of a deal's product lines for deals that span units), the daily briefing sheet (one Business
unit column, the deal's own) and the dashboard's **Value by business unit** chart: first-year
value and deal count per unit for open, won, lost and deferred (open deals parked in the
Deferred stage), with won and lost over the last 12 months and an Unassigned row for deals
without a unit.

## Products & deal value

Settings → Products (admins only). The deal's **amount is its first-year value**, computed from its product lines.
The board column totals and the dashboard tiles show the **retainer value** instead: monthly lines
× 12, with variable lines (one-time and % of basis) left out; a deal with no product lines counts
its typed amount. Reports keep the full first-year value.

| Type | First-year value | Contract value |
| --- | --- | --- |
| One-time $ | quantity × dollar value | same |
| Monthly $ | quantity × monthly amount × 12 | quantity × monthly amount × contract months |
| % of basis | basis amount × percent | same |

So a deal with a $2,500 retainer, $15,000 of SQL work and an $8,000 Closed Won estimate is worth
$53,000 in year one, and $113,000 over a 36-month contract (shown on the deal page once a contract
length is set). Monthly lines carry their own length in months (defaults to the deal's contract length): first-year value counts at most 12 of them, contract value uses all of them. Core ERP SQL is entered as a dollar value per deal; Core ERP Closed Won % is a % of the client's closed-won revenue, priced per deal as % × average contract value × closed-won deals anticipated in 12 months (sheet imports still store it as a dollar estimate). Once
a deal has any line, its amount is derived from the lines and the Amount field becomes read-only.

## Importing deals

Re-importing the same sheet is a **sync**: with *Update existing deals from the sheet* selected
(the default), a row whose deal already exists (matched by name within the pipeline) updates its
stage (through stage history, with close date and lost reason), expected close date, first-year
value and product lines, owner, lead source, contract length, notes and company fields; rows that
match nothing create deals as before; deals the sheet no longer lists are left alone. Each change is
audited as "Synced from sheet (row N)". *Leave existing deals untouched* restores the old skip
behaviour.

Settings → **Import deals from CSV** (admins). Export the pipeline sheet with File → Download →
CSV and upload it. Columns are matched by header name; the Ecolens pipeline sheet's columns
(Director/CPM, Prospect Name, Function, Ecolens BU, ISV/VAR/Other, Ecosystem, Retainer ACV,
Performance ACV, Total Contract Value, Deal Stage, Close Date, Notes) all map automatically, as do
generic ones (owner, company, stage, close date, amount, notes, contact name/email, lead source,
deal type, contract length). The preview shows owners that need an email (a placeholder user is
created and claimed on their first Google sign-in), stages that need mapping, and problem rows.
Retainer ACV becomes the monthly retainer product at ACV ÷ 12 per month (EcoNet or AI products when
the BU says so), Performance ACV becomes Core ERP Closed Won %, closed deals are dated by their close
date, and re-importing skips deals whose title already exists.

## Stages

A fresh deployment starts with Ecolens's stages: Cold Prospect 5%, Introduction Made 10%, Demo of
Ecolens 30%, Proposal 50%, Contract Sent 80%, Closed Won, Closed Lost, Deferred 10% (forecast
"omitted") and, last, **Churned** (kind lost: a won customer that later left; migration 029 adds
it to every pipeline that lacks one). Edit names, probabilities, rot limits and order in Settings.

## Dark mode

The sidebar has Light / Auto / Dark. Auto follows the operating system. The choice is per browser.

## Start fresh

Settings → **Start fresh** (admins) deletes every deal, company, contact and activity plus the
unmatched-sender list, rewinds the Google sync, and keeps users, pipelines, stages, products, lost
reasons, ignored domains, connections and the audit log. Type `RESET` to enable the button.

## Retention

`AUDIT_RETENTION_MONTHS` (default 12) purges `audit_log` rows older than that on each scheduled
run; `0` keeps everything. Stage history, activities and synced emails are never purged (reports
depend on them). `UNMATCHED_RETENTION_DAYS` (default 90) trims the unmatched-sender list. Export
the audit log CSV before lowering retention if you want an archive.

## Architecture

```
crm/
  server/          Express 5 + pg (TypeScript, ESM)
    index.ts       app wiring, static hosting of the built client
    auth.ts        Google ID-token verification, hd/domain gate, session cookie, user upsert
    audit.ts       audit_log writer + field diff
    routes/        auth, users, pipelines(+stages, lost reasons), companies, contacts, deals,
                   activities, audit feed, reports, csv exports
    google/        OAuth connect flow, Gmail/Calendar sync engine, token encryption
    slack/         Slack task cards, interactions + slash-command webhooks
    maintenance.ts retention purges + Slack due-now nudges
    migrate.ts     forward-only SQL migrator (runs on boot)
    seed.ts        demo data for local development
  migrations/      001 schema · 002 Google sync · 003 products, Slack · 004 deal type, contract, renewals · 005 contract start
  shared/types.ts  API types shared by server and client
  src/             React 18 + Vite + react-router + recharts
    pages/         Dashboard, Deals (board + list), DealDetail, Contacts, ContactDetail,
                   Companies, CompanyDetail, Activities, Reports, Settings
    components/    Timeline, ActivityComposer, Forms, Pickers, ui
  Dockerfile, cloudbuild.yaml, deploy/setup-gcp.sh
```

Data model: `users`, `pipelines`, `stages`, `companies`, `contacts`, `deals`,
`deal_stage_history`, `activities`, `audit_log`, `lost_reasons`. Deletes of deals cascade to
their activities and stage history; companies/contacts are archived rather than deleted.

## Local development

Requires Node 22 and a Postgres 14+ database.

```bash
cd crm
npm install
cp .env.example .env            # edit DATABASE_URL; AUTH_DEV_MODE=true enables password-less dev login
npm run migrate                 # or just start the server; it migrates on boot
npm run seed                    # optional demo data
npm run dev                     # API on :8080, Vite on :5173 (proxies /api)
npm test                        # unit tests (auth gate, session tokens, report math, CSV, formatting)
npm run build && npm start      # production build served by the API on :8080
```

With `AUTH_DEV_MODE=true` (ignored when `NODE_ENV=production`) the login page shows a dev form
that signs in any `@ecolens.io` address without Google. Use `GOOGLE_CLIENT_ID` to test the real
button locally (add `http://localhost:5173` and `http://localhost:8080` as authorized origins).

## Deploying to GCP

### 1. Create the OAuth client (once)

Google Cloud Console → **APIs & Services → Credentials → Create credentials → OAuth client ID**:

- Application type: **Web application**
- Authorized JavaScript origins: `https://crm.ecolens.io` (plus the `*.run.app` URL you get in
  step 2, and localhost origins for development)
- No redirect URI is needed (Google Identity Services uses a popup/one-tap flow).
- On the OAuth consent screen choose **Internal** so only your Workspace can even see the prompt.

Copy the client ID; it becomes `GOOGLE_CLIENT_ID`.

### 2. Provision and deploy

Easiest from **Cloud Shell** (the terminal icon in the GCP console; `gcloud` is already signed in):

```bash
git clone https://github.com/benbassett-ecolens/vibes.git && cd vibes/crm
read -rsp 'Google client secret: ' GOOGLE_CLIENT_SECRET; echo
read -rsp 'Slack bot token (blank to skip): ' SLACK_BOT_TOKEN; echo
read -rsp 'Slack signing secret (blank to skip): ' SLACK_SIGNING_SECRET; echo
export GOOGLE_CLIENT_SECRET SLACK_BOT_TOKEN SLACK_SIGNING_SECRET
PROJECT_ID=ecolens-crm REGION=us-central1 \
  GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com \
  ADMIN_EMAILS=ben@ecolens.io DOMAIN=crm.ecolens.io ./deploy/setup-gcp.sh
```

`read -rsp` prompts without echoing, so secrets never land in shell history. The script is safe to
re-run; it prints a fix when the organization policy blocks public Cloud Run services and skips the
custom domain until `gcloud domains verify ecolens.io` has been completed.

The script enables APIs, creates an Artifact Registry repo, a Cloud SQL Postgres 16 instance
(`db-f1-micro`, auto-backups), the database and user, stores the DB password and a session
secret in Secret Manager, builds the image with Cloud Build, deploys to Cloud Run
(`min-instances=0`, Cloud SQL socket attached), and creates the domain mapping. It prints the DNS
record to add for `crm.ecolens.io`; Cloud Run issues the certificate once DNS resolves.

Expected cost at Ecolens scale: Cloud Run scale-to-zero is pennies; `db-f1-micro` is roughly
$10/month. Bump `SQL_TIER` later if needed.

### Staging sandbox

A second service with its own database on the same Cloud SQL instance, scaled to zero when idle
(effectively free). Deploy from any branch you want to try out:

```bash
cd ~/vibes && git fetch origin && git checkout <branch> && cd crm
SERVICE=ecolens-crm-staging DB_NAME=crm_staging APP_ENV=staging DOMAIN= WITH_SLACK=0 \
  PROJECT_ID=ecolens-crm REGION=us-central1 GOOGLE_CLIENT_ID=... ADMIN_EMAILS=... ./deploy/setup-gcp.sh
```

With no `DOMAIN`, the script uses the service's own run.app URL as the base URL automatically and
prints it. Add that URL to the OAuth client's JavaScript origins (and `<url>/api/google/callback`
to its redirect URIs if you want Gmail sync in staging). The app shows a yellow STAGING banner.
`WITH_SLACK=0` keeps Slack off staging so test tasks never message real people.

### Day-to-day deploys (no setup needed)

```bash
~/vibes/crm/deploy/prod.sh        # production, latest code on the current branch
~/vibes/crm/deploy/staging.sh     # the sandbox
```

Both pull the latest code first. While `crm.ecolens.io` is not live, prefix the production one with
`BASE_URL=https://<run.app URL>`. The Google client secret is read from Secret Manager once stored,
so no secrets need typing on later runs.

### 3. Continuous deploys (optional)

Once the services exist (step 2 ran once for production and once for staging), Cloud Build deploys
on every push. One-time setup, in Cloud Shell:

```bash
PN=$(gcloud projects describe ecolens-crm --format='value(projectNumber)')
SA="${PN}-compute@developer.gserviceaccount.com"
for r in roles/run.admin roles/iam.serviceAccountUser roles/cloudsql.client roles/artifactregistry.writer roles/logging.logWriter roles/storage.objectViewer; do
  gcloud projects add-iam-policy-binding ecolens-crm --member="serviceAccount:$SA" --role="$r" --condition=None >/dev/null
done
```

Then in the console: Cloud Build → **Repositories** → **Connect repository** (GitHub, authorize,
pick `benbassett-ecolens/vibes`). Then **Triggers** → **Create trigger**, twice:

| | production | staging |
| --- | --- | --- |
| Name | `crm-production` | `crm-staging` |
| Event | Push to a branch | Push to a branch |
| Branch (regex) | `^main$` | `^staging$` |
| Included files filter | `crm/**` | `crm/**` |
| Configuration | Cloud Build configuration file, `crm/cloudbuild.yaml` | same |
| Substitution `_SERVICE` | `ecolens-crm` | `ecolens-crm-staging` |
| Substitution `_SQL_INSTANCE` | `ecolens-crm:us-central1:ecolens-crm-db` | same |

Workflow from then on: branch from `main`, merge into `staging` to try it in the sandbox, merge into
`main` to ship. Env vars and secrets on each service persist across revisions; change them with
`deploy/setup-gcp.sh` or `gcloud run services update`.

### Runtime configuration

| Variable | Purpose |
| --- | --- |
| `GOOGLE_CLIENT_ID` | OAuth web client ID (required in production) |
| `ALLOWED_DOMAIN` | Workspace domain allowed to sign in (`ecolens.io`) |
| `ADMIN_EMAILS` | Comma-separated emails that are admins on login |
| `SESSION_SECRET` | 32+ random bytes; signs the session cookie (Secret Manager) |
| `SESSION_HOURS` | Session lifetime (default 72) |
| `DATABASE_URL` **or** `CLOUD_SQL_CONNECTION_NAME` + `DB_USER` + `DB_PASSWORD` + `DB_NAME` | Postgres connection |
| `AUTH_DEV_MODE` | Dev-only password-less login; ignored in production |
| `GOOGLE_CLIENT_SECRET`, `APP_BASE_URL` | Enable Gmail/Calendar sync (OAuth code exchange + redirect URI) |
| `TOKEN_ENCRYPTION_KEY` | Encrypts stored Google refresh tokens (defaults to `SESSION_SECRET`) |
| `SYNC_SECRET` | Bearer token Cloud Scheduler uses for `POST /api/internal/sync` |
| `SYNC_INTERVAL_MINUTES` | Optional in-process sync timer (needs `min-instances=1`) |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` | Enable Slack to-do sync |
| `AUDIT_RETENTION_MONTHS`, `UNMATCHED_RETENTION_DAYS` | Retention (12 months / 90 days by default) |
| `RENEWAL_LEAD_DAYS` | Days after contract start at which the renewal deal is created (45) |

## API sketch

All JSON, all behind the session cookie. List endpoints take `q`, `sort`, `dir`, `limit`,
`offset` and entity-specific filters and return `{ items, total, limit, offset }`.

```
GET  /api/auth/config            POST /api/auth/google  POST /api/auth/logout  GET /api/auth/me
GET  /api/users                  PATCH /api/users/:id                      (admin)
GET  /api/pipelines              POST/PATCH/DELETE /api/pipelines/:id       (admin)
POST/PATCH/DELETE /api/pipelines/:id/stages[/:stageId]   POST .../stages/reorder
GET/POST/DELETE /api/lost-reasons
GET/POST /api/companies   GET/PATCH /api/companies/:id   POST /api/companies/:id/archive[?restore=true]
GET/POST /api/contacts    GET/PATCH /api/contacts/:id    POST /api/contacts/:id/archive
GET /api/econet/status    POST /api/econet/sync (admin)    POST /api/internal/econet (scheduler)
POST /api/contacts/:id/review (flag)    DELETE /api/contacts/:id/review (admin: keep)    DELETE /api/contacts/:id (admin)    GET /api/contacts/review-queue (admin)
GET/POST /api/deals       GET /api/deals/board?pipeline_id=…   GET/PATCH/DELETE /api/deals/:id
   list filters: q, owner_id, stage_id, status, deal_type, flag=close_overdue|activity_overdue|no_next_step|rotting
POST /api/deals/:id/move {stage_id, position, lost_reason, contract_months, contract_start_date}     GET /api/deals/:id/timeline
GET/POST /api/activities  PATCH/DELETE /api/activities/:id ({completed: true} marks done)
GET  /api/audit?entity_type&entity_id&actor_id
GET/POST/PATCH/DELETE /api/deals/:id/products[/:lineId]
GET /api/products   POST/PATCH/DELETE /api/products/:id             (admin)
GET /api/google/connect → Google → /api/google/callback   GET /api/google/status   POST /api/google/sync
PATCH/DELETE /api/google/connection   GET /api/google/unmatched   POST /api/google/unmatched/:id/{dismiss|create-contact}
GET /api/slack/status  POST /api/slack/{link|test|resend}   POST /api/slack/webhooks/{interactions|commands}  (Slack-signed)
POST /api/internal/sync                                          (Bearer SYNC_SECRET; sync all + maintenance)
GET  /api/reports/summary?pipeline_id&owner_id&from&to
GET  /api/business-units   POST /api/business-units   PATCH/DELETE /api/business-units/:id   (admin for writes)
GET  /api/briefing/status   POST /api/briefing/publish (admin)   POST /api/internal/briefing (Bearer SYNC_SECRET; daily sheet push)
GET  /api/reports/meta   POST /api/reports/query   GET/POST /api/reports/saved   GET/PUT/DELETE /api/reports/saved/:id
GET  /api/export/{deals|contacts|companies|activities|stage_history|audit_log}.csv
```

### Deal filters

The Deals toolbar (board and list) filters by owner, flag, deal type, **stage**, a **date range** on created / expected close / closed / entered stage / last activity / updated, **deal age** (created <7 days, 7–30, 30–90, >90 days), **product** (deals that carry that product line) and **company ecosystem** (Microsoft, Acumatica, NetSuite, …). Every one of these pickers is a **multi-select**: tick as many values as you like and the list shows deals matching any of them (the API takes the same values comma-separated, e.g. `stage_id=a,b`). Filters live in the URL so a filtered view can be bookmarked or shared. Ecosystems and partner type are fields on the company (set in the company form; the CSV importer fills them from the Ecosystem / Type columns).
