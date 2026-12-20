# Family Dashboard

A private web app for a family of four: one home screen for what is due today and this week
(events, school dates, tasks, fees, groceries, goal milestones and trips). Google Calendar
holds every date; the app holds the lists.

- [Implementation plan](docs/IMPLEMENTATION_PLAN.md): stack, data model, jobs, phases and tests
- [Design](docs/DESIGN.md): the visual system and a link to the interactive screens

Stack, all on the Cloudflare free plan:

- **SvelteKit** (Svelte 5) built as a static single-page app and installable as a PWA, served as Worker static assets.
- **A Cloudflare Worker** (Hono) for the API, Google sign-in and a 15-minute Cron Trigger.
- **D1** (SQLite) for the lists.
- **Google Calendar** via a service account for every date.

There is no always-on server and no open connection. The two phones keep the grocery list and tasks
in step by checking a small changes feed every 5 seconds while the app is on screen.

| Phone | Wall tablet |
| --- | --- |
| ![Home](docs/screenshots/home.png) | ![Wall](docs/screenshots/wall.png) |

## Try it in demo mode

Demo mode uses a sample family and keeps a sample calendar in the local database. It needs no
Google or Cloudflare account. You need Node.js 22 or later.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8787 and pick "Continue as Haja" or "Continue as Mira". Open it in a second
browser as the other adult to watch the grocery list and tasks sync. The demo data is created on the
first request; delete `.wrangler/state` to start again. `npm run dev` runs fully local, so Workers AI
is not available there: in demo mode files are read by columns or line by line, and Auto-tag uses
the built-in keyword list.

Checks and tests:

```bash
npm run check
```

```bash
npm test
```

The end-to-end smoke test runs against `npm run dev` and needs Playwright
(`npm i -D playwright && npx playwright install chromium`):

```bash
npm run e2e
```

## What is in the box

| Screen | What it does |
| --- | --- |
| Home | Today as a transit line (each event a station in its owner's colour, shared events as interchanges, a pulsing "now"), due today and overdue, next 3 deadlines, fees this week, next milestone and trip. The + button adds an event, a task or a grocery item. |
| Calendar | Week agenda and month grid over the Family, School, Payments and public-holiday calendars, member filter, tag who an event is for, add events. Holidays are shaded. |
| Tasks | Mine, partner's, important, done. Due date or date and time, repeat, child tag. Tasks with a date go on the Family calendar, so the Google Calendar app reminds you. Important tasks become all-day deadline events. Done has undo. |
| Grocery | Shared list grouped by aisle, "2 x milk" parsing, tap-to-add-again usuals, clear ticked, "Mira added avocado" notes. |
| Fees | Month total, paid so far, next 30 days. Monthly (29–31 fall on the month's last day), termly (from school term dates), yearly, one-off. Auto-debits ask "did it go through?". Each fee is a recurring event on the Payments calendar. |
| Goals | Family or personal goals with milestones and progress; quarterly review on the calendar. |
| Trips | Ideas, plans, booked. Holiday-aware date picker that counts school days missed, bookings, packing list from a template, pre-trip tasks created for you. |
| Spending | Import a CSV export or a statement saved as text (for example a PDF card statement converted to text). Workers AI reads the file into transactions, whatever its layout, and every row is checked against the file before the preview: balances and totals are left out, dates without a year get the right year, and a row whose amount isn't in the file is dropped. Without Workers AI, files are read by columns (guessed and remembered per bank) or line by line. Re-importing skips rows already there. Shows spend and money in for a month or 12 months, a monthly trend, totals by category, tag and payee, and charges that repeat every month. Each transaction has one category and any number of tags (for example a child's name, Reimbursable, a trip). Retag one, many at once, or every transaction from a payee. Auto-tag uses Cloudflare Workers AI, with a built-in keyword list as the fallback. "Copy for Claude" copies a summary (no account numbers, payee names optional) to paste into claude.ai for insights. SGD only; the last 12 months are kept. |
| Settings | Members and colours, calendar status, MOE terms import, wall tablet pairing, trip templates. |
| Wall mode | `/wall` on a kitchen tablet: big clock, horizontal transit line, to-dos, deadlines, coming up. Read-only, refreshes every 5 minutes, dark from 10 pm to 6 am. |
| iPhone widget | Home Screen (small, medium, large) and Lock Screen widgets through the free Scriptable app: next event, tasks due, deadlines, fees and the next trip. Read-only and paired like the wall tablet. See [widgets/ios](widgets/ios/README.md). |

The cron job (every 15 minutes) retries calendar events that failed to save (tasks, fees, trips),
adds the quarterly goals review, tidies expired codes and old change records, and deletes transactions
older than 12 months.

Privacy rules built in: bank, card and account numbers are refused (any run of 9 or more digits in
titles, notes, fee and booking details). Imported bank rows have such numbers masked to ••••1234
before they are saved. The bank file itself is never stored. When Workers AI reads it, its text (with
those numbers already masked) is sent to Workers AI on your own Cloudflare account; otherwise it is
read on the phone. Only the two listed Google accounts get in. Children have no
accounts. Wall tablets can only read.

**Phase 2** (not in this release): reading a photo of a school circular into a draft event, and
Telegram reminders. See the plan.

## Layout

```
src/lib/core     rules with no I/O, shared by the app and the Worker (dates, school terms, fees, tasks, grocery, guards)
src/lib/ui       Svelte components
src/routes       screens
worker/          the Worker: API, sign-in, Google Calendar, cron, services
migrations/      D1 schema and seed (2026–27 MOE terms, packing list, pre-trip tasks)
static/          PWA manifest, icons, service worker
widgets/ios/     iPhone widget script for Scriptable, and its setup steps
tests/           unit tests (Vitest) and the end-to-end smoke test
```

## Setting it up for real

You need a free Cloudflare account and a Google account. Run these from the project folder.

### 1. Cloudflare

```bash
npx wrangler login
```

```bash
npx wrangler d1 create family-dashboard
```

Copy the `database_id` it prints into `wrangler.jsonc`.

Workers AI (used on the Spending screen to read statements and to auto-tag) needs no extra setup: the `AI` binding in
`wrangler.jsonc` is enough. It uses the free daily allowance first; if that runs out, files are read
line by line or by columns and Auto-tag uses the keyword list.

### 2. Google sign-in (the two adults)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, then
   APIs and services → OAuth consent screen (External; add both adults as test users).
2. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URI: `https://family-dashboard.<your-subdomain>.workers.dev/auth/callback`
   (Wrangler prints the address on the first deploy; you can deploy first and add the URI after).
   For local testing against Google also add `http://localhost:8787/auth/callback`.

### 3. Google Calendar

1. In the same project, enable the Google Calendar API.
2. IAM → Service accounts → create one, then Keys → Add key → JSON. Keep the file out of the
   project folder (or name it `service-account*.json`, which git ignores).
3. In Google Calendar, create three calendars: Family, School, Payments. For each one:
   Settings → Share with specific people → add the service account's email with
   "Make changes to events". Copy each calendar's ID from "Integrate calendar" into
   `FAMILY_CALENDAR_ID`, `SCHOOL_CALENDAR_ID` and `PAYMENTS_CALENDAR_ID` in `wrangler.jsonc`.
   Public holidays come from Google's Singapore holiday calendar.
4. Subscribe both adults' phones to the three calendars, with notifications on. This is how task and
   fee reminders reach you.

### 4. Secrets

Each command asks for the value:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
```

```bash
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

```bash
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON < path/to/service-account.json
```

```bash
npx wrangler secret put SESSION_SECRET
```

(any long random string, for example from `openssl rand -base64 32`)

```bash
npx wrangler secret put ADMIN_EMAIL
```

(Parent 1's Google email)

### 5. Deploy

```bash
npm run deploy
```

This builds the app, applies the database migrations and deploys the Worker. Parent 1 opens the
address, signs in with Google and fills in the family: both adults' emails, the children's names and
everyone's colour. After that only those two emails can sign in. Then Settings → School terms →
"Write 2027 terms to the School calendar".

Back up the database now and then:

```bash
npm run backup
```

### 6. Wall tablet and iPhone widgets

On a parent's phone: Settings → Wall tablets and iPhone widgets → Pair. On the tablet, open `/wall/pair` and
type the code. Remove a tablet in Settings to sign it out. For the iPhone widget, see
[widgets/ios](widgets/ios/README.md).

## Status

Checked here in demo mode with `wrangler dev`: type checks, 69 unit tests, the build, and the
end-to-end smoke test (every screen, adding a task, the card-number guard, the grocery list syncing
to a second browser, paying a fee and undoing it, the trip picker counting school days, and importing
a bank file twice).

Not yet run against the real services, because this environment has no credentials for them:
Google sign-in, Google Calendar writes, Workers AI reading and tagging, and a deploy to Cloudflare. The code follows each API's
documented contract. Expect to try each once while setting up, in the order above.
