# Family Dashboard: implementation plan

Source: *Family Dashboard — Build Spec* (9 Dec 2026). This plan turns that spec into a buildable
solution, in the spec's build order. Each phase ends with the spec's own "done when" test.

Design: interactive screens are on the design canvas (see [DESIGN.md](DESIGN.md)).

**Revision (10 Dec 2026).** The first build used Blazor Server, an in-process scheduler and a
SQLite file. None of those fit free hosting, which runs short, stateless requests and keeps no
connections, processes or files between them. The app is now built for Cloudflare's free plan.
Reading school circulars with AI and Telegram reminders move to a later release (phase 2 below),
so the first release needs no Gemini key and no Telegram bot.

---

## 1. Decisions

| Area | Choice | Why |
|---|---|---|
| Screens | SvelteKit (Svelte 5) built as a static single-page PWA | Plain files, no open connection per phone, small download, installs on phones |
| API | One Cloudflare Worker (TypeScript, Hono) at `/api/*` | Short requests, runs at the Singapore edge, no slow first request after idle |
| Static files | Served by the same Worker (Workers static assets, SPA fallback) | One deploy, one domain, one cookie |
| Database | Cloudflare D1 (SQLite), schema in `migrations/` | Same SQL design as before; free plan: 5 GB, 5M rows read and 100k written a day |
| Background work | Cron Trigger every 15 minutes | Run by Cloudflare, not by a process of ours |
| Live lists | The open screen asks `/api/changes` every 5 s, and again when the app returns to the front | No WebSocket needed. Two phones use about 1–2k requests a day against a 100k limit |
| Sign-in | Google OAuth (code flow) done in the Worker; HMAC-signed session cookie; adult allow-list in D1 | No auth library, no session store |
| Calendar | Google Calendar REST API with a service account; JWT signed with WebCrypto in the Worker | No per-user tokens to refresh |
| Time | Singapore is UTC+8 all year (no DST), so dates are `YYYY-MM-DD` strings in SGT and instants are UTC ISO strings | No time-zone library |
| Demo mode | `DEMO_MODE=true`: sample family, a calendar stored in D1 instead of Google, "pick who you are" sign-in | Try everything locally with `npm run dev`; nothing leaves the machine |
| Hosting | Cloudflare free plan, `*.workers.dev` address (own domain optional) | $0 a month |

Free-plan limits that shape the code: 10 ms of CPU per request (time waiting on Google or D1
doesn't count), 50 outgoing requests per request, 100k requests a day.

---

## 2. Layout

```
family-dashboard/
├─ src/
│  ├─ lib/core/        domain rules, no I/O: dates, fees, tasks, grocery, goals, trips, school, guard
│  ├─ lib/ui/          Svelte components (TabBar, Sheet, TodayLine, TaskRow, MemberChips…)
│  ├─ lib/api.ts       typed client for the Worker API, polling for changes
│  └─ routes/          screens: Home, Calendar, Tasks, Grocery, More, Fees, Goals, Trips, Settings, Wall…
├─ worker/
│  ├─ index.ts         Hono app: auth, /api routes, static files, cron handler
│  ├─ auth.ts          Google OAuth, session cookie, wall tablet pairing
│  ├─ calendar/        Google gateway, demo gateway (D1), writer for app-owned events
│  ├─ services/        tasks, grocery, fees, goals, trips, members, home
│  ├─ jobs.ts          cron work
│  └─ seed.ts          demo family
├─ migrations/         D1 SQL migrations
├─ static/             manifest, service worker, icons
├─ tests/              unit tests for core rules (Vitest); e2e/ Playwright smoke test
└─ wrangler.jsonc
```

Seams: `CalendarGateway` (Google or demo). Phase 2 adds `CircularReader` and `ReminderSender`.

---

## 3. Data model (D1)

Calendar events are **not** stored; only links to them. Money is stored as cents (integers).
No bank, card or account numbers anywhere (§8).

| Table | Fields | Notes |
|---|---|---|
| `members` | id, name, colour, role (adult/child), google_email?, school_level?, sort_order | Only adults have an email |
| `tasks` | id, title, assignee_id, child_tag_id?, due_at?, due_all_day, repeat, is_important, notes, done_by_id?, done_at?, trip_id?, family_event_id?, created_at | Important → all-day event on Family |
| `fees` | id, payee, purpose, child_tag_id?, amount_cents, frequency, due_day?, due_date?, method, is_auto_debit, last_paid_date?, current_due?, ask_again_on?, notes, is_archived, payments_event_id? | `current_due` is the open cycle |
| `fee_payments` | id, fee_id, cycle_due, amount_cents, paid_on, confirmed_by_id | History, undo |
| `grocery_items` | id, name, quantity, category, added_by_id, is_checked, checked_at?, is_usual, updated_at | |
| `goals`, `milestones` | as before | Progress computed |
| `trips`, `trip_travellers`, `bookings`, `packing_items`, `pre_trip_templates` | as before | `packing_items.trip_id` null = template |
| `school_periods` | id, year, name, start, end, is_holiday, school_event_id? | 2027 MOE dates seeded |
| `wall_devices`, `wall_pairing_codes` | as before | Token stored as a SHA-256 hash |
| `changes` | id, topic, by_member_id?, summary?, at | Feed for polling; trimmed by cron |
| `job_runs` | job, period_key, at | Idempotency for quarterly and daily work |
| `demo_events` | id, calendar, json | Demo calendar only |
| `oauth_states` | state, return_url, expires_at | One-time sign-in state |

---

## 4. Cross-cutting components

### 4.1 Sign-in and roles
- `/auth/google` → Google → `/auth/callback`. The Worker exchanges the code, reads the ID
  token's verified email, and signs in only an adult in `members` (or Parent 1's
  `ADMIN_EMAIL` before the family exists, for setup).
- Session cookie: `HttpOnly; Secure; SameSite=Lax`, 30 days, HMAC-SHA256 with
  `SESSION_SECRET`. Every API request re-checks the member, so removing someone takes effect at once.
- Wall tablet: Settings makes a 6-digit code (10 minutes); `/wall/pair` trades it for a
  1-year read-only cookie. Pairing attempts are limited per IP.

### 4.2 Google Calendar gateway
- Service account key in the secret `GOOGLE_SERVICE_ACCOUNT_JSON`. Access token (1 hour)
  cached in the Worker's memory.
- Member tags and app ownership in `extendedProperties.private` (`fd_members`, `fd_source`).
- App events use `reminders.useDefault = true` so each adult's calendar defaults apply.
- Reads are cached in memory for 60 s per Worker instance. If Google can't be reached, the
  screens show the last copy the instance has, with a "showing what we had" note.

### 4.3 Live lists
- Every write adds a row to `changes`. Open screens poll `/api/changes?after=<id>` every 5 s
  (only while visible) and reload their data when a relevant topic changed; changes by the
  other adult show a short note ("Mira added avocado").

### 4.4 Cron (every 15 minutes)
| Work | Does |
|---|---|
| Calendar catch-up | Writes any deadline, fee or booked-trip event that failed to save earlier |
| Goal review | Makes sure the next quarterly review (1 Jan, 1 Apr, 1 Jul, 1 Oct) is on Family |
| Tidy | Deletes expired codes and OAuth states, `changes` older than 2 days |

Backups: D1's built-in point-in-time restore, plus `npm run backup` (exports SQL with Wrangler)
for an off-site copy.

---

## 5. Domain rules (unit-tested)

| Rule | Cases |
|---|---|
| Fee next due | Monthly on day 31 → last day of short months; yearly; termly uses term starts; one-off closes |
| Mark paid | Closes only the current cycle; undo restores |
| Fee totals | Month = paid + open cycles in the month; next 30 days = unpaid in [today, today+29] |
| Auto-debit | Asks "did it go through?" from the due date until answered; "not yet" asks again tomorrow |
| Task ordering | Overdue first, then by due time, undated last |
| Repeat | Next one from the due date, not the done date |
| Countdown | Whole days in SGT |
| Goal progress | done ÷ total; next milestone = earliest undone |
| Trip check | School days in a range, excluding weekends, school holidays and public holidays |
| No sensitive numbers | Any run of 9+ digits (spaces or dashes allowed) is refused |

---

## 6. Build phases

### Release 1 (this build)
- [x] Foundation: Google sign-in with the allow-list, first-run setup, Google Calendar
      gateway with tags, Calendar screen (week, month, filter, tag editor, add event),
      Home with the Today line.
- [x] Grocery (live) and Tasks (mine, partner's, important, done; repeat; important →
      deadline event; undo).
- [x] Fees: all frequencies, Payments calendar series, mark paid / did it go through / undo, totals.
- [x] School: 2027 MOE terms, write to School calendar, "school reopens" on Home.
- [x] Wall mode: paired tablet, read-only, 5-minute refresh, night colours 10 pm–6 am.
- [x] Goals with milestones and the quarterly review.
- [x] Trips: list, detail, bookings, packing, pre-trip tasks, holiday-aware date picker.

**Done when:** both adults sign in on their phones, see the Family calendar, share the grocery
list live, and every recurring fee is on the Payments calendar.

### Phase 2 (later)
- [ ] **Photo of a school circular → draft event** (Gemini, JSON schema; photo resized in the
      browser to stay inside the Worker's CPU limit; adult confirms; never stored).
      Needs `GEMINI_API_KEY`.
- [ ] **Telegram reminders**: bot webhook at `/telegram/webhook` (secret header), 6-digit
      linking, task reminders (cron every minute, outbox with retries), 7 am digest.
      Needs `TELEGRAM_BOT_TOKEN`. Until then, reminders come from Google Calendar's own
      notifications on the deadline and Payments events.
- [ ] Optional: forward a circular photo to the bot.

| 2027 period | Dates |
|---|---|
| Term I | Mon 4 Jan – Fri 12 Mar |
| March holidays | Sat 13 Mar – Sun 21 Mar |
| Term II | Mon 22 Mar – Fri 28 May |
| June holidays | Sat 29 May – Sun 27 Jun |
| Term III | Mon 28 Jun – Fri 3 Sep |
| September holidays | Sat 4 Sep – Sun 12 Sep |
| Term IV | Mon 13 Sep – Fri 19 Nov |
| Year-end holidays | Sat 20 Nov – Fri 31 Dec |

---

## 7. Testing

- **Core (Vitest):** every rule in §5 with fixed dates.
- **E2E (Playwright):** against `npm run dev` in demo mode: sign in, every screen loads, add a
  task, two browsers share the grocery list, mark a fee paid and undo, trip picker counts
  school days.

---

## 8. Security and privacy

- Only two Google accounts can sign in; the wall tablet is read-only and revocable.
- Secrets (`GOOGLE_CLIENT_SECRET`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `SESSION_SECRET`) are
  Worker secrets set with `wrangler secret put`; never in the repo.
- No bank, card or account numbers: no such fields, and free text refuses long digit runs.
- HTTPS only; session and OAuth-state cookies are `HttpOnly; Secure; SameSite=Lax`; every
  write is a JSON `POST`/`PUT`/`DELETE` that also checks the `Origin` header.

---

## 9. Open decisions

| Decision | Recommendation |
|---|---|
| Hosting | Cloudflare free plan; add a custom domain later if wanted |
| Reminder channel | Google Calendar notifications in release 1; Telegram in phase 2 |
| Kids' view | Defer; Calendar's member filter already gives "Zara's day" |

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Family-group calendar can't be shared with a service account | Use a shared secondary "Family" calendar (spec's fallback) |
| Free-plan CPU limit (10 ms) | Keep requests small; no server-side rendering; heavy work (photo resizing in phase 2) in the browser |
| Free-plan limits change | Usage is far below every limit; the app shows a clear error rather than costing money |
| D1 data loss | Point-in-time restore plus periodic `npm run backup` exports kept off Cloudflare |
