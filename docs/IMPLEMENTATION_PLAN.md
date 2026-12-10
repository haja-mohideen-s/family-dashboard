# Family Dashboard: implementation plan

Source: *Family Dashboard — Build Spec* (9 Dec 2026). This plan turns that spec into a buildable
solution, in the spec's build order. Each phase ends with the spec's own "done when" test.

Design: interactive screens are on the design canvas (see [DESIGN.md](DESIGN.md)).

---

## 1. Decisions this plan makes

| Area | Choice | Why |
|---|---|---|
| Runtime | .NET 10 (LTS), ASP.NET Core, Blazor Web App | Matches the spec; LTS until Nov 2028 |
| Render mode | **Interactive Server** for the whole app | The SignalR circuit Blazor Server already holds gives live grocery updates for free; no separate hub, no WASM download on old phones |
| PWA | Web manifest + a minimal service worker (install only, no offline cache) | Home-screen icon and full-screen launch. Offline editing is out of scope |
| Database | SQLite via EF Core 10, one file under `/data` | Spec; nightly `VACUUM INTO` backup |
| Google sign-in | Cookie auth + `AddGoogle()` (OIDC), allow-list from the Members table | Only the two adult emails pass |
| Calendar access | Google service account, `Google.Apis.Calendar.v3` | Spec; no per-user tokens to refresh |
| AI | Gemini `generateContent` with an image part and a `responseSchema` (JSON mode); model name in config | Spec; draft only, adult confirms |
| Reminders | Telegram Bot API via `Telegram.Bot`, webhook mode | Spec; free, simple linking |
| Time | Everything stored in UTC, shown in `Asia/Singapore`; `TimeProvider` injected everywhere | Testable dates; no DST but correct by construction |
| Hosting (recommended) | One small cloud container (1 vCPU, 512 MB) with a persistent volume, behind Caddy/managed TLS | Reminders must fire when the home network is down; see §9 |

---

## 2. Solution layout

```
family-dashboard/
├─ src/
│  ├─ FamilyDashboard.Core/            # domain: entities, rules, no I/O
│  │  ├─ Members/  Tasks/  Fees/  Grocery/  Goals/  Trips/  School/
│  │  └─ Time/ (SgClock, countdowns, recurrence)
│  ├─ FamilyDashboard.Infrastructure/  # EF Core, Google, Gemini, Telegram, jobs
│  │  ├─ Data/ (AppDbContext, migrations, backup)
│  │  ├─ Calendar/ (GoogleCalendarGateway, EventTags, EventCache)
│  │  ├─ Ai/ (GeminiCircularReader)
│  │  ├─ Telegram/ (BotClient, LinkCodes, webhook handler)
│  │  └─ Jobs/ (Scheduler + one class per job)
│  └─ FamilyDashboard.Web/             # Blazor UI, auth, endpoints, PWA
│     ├─ Components/ (Layout, TabBar, BottomSheet, MemberChip, TodayLine, CountdownTile…)
│     ├─ Pages/ (Home, Calendar, Tasks, Grocery, More, Fees, Goals, Trips, Settings, Wall)
│     ├─ Auth/ (AdultAllowList, WallDevicePairing)
│     ├─ Live/ (ListBroadcaster)
│     └─ wwwroot/ (app.css tokens, manifest.webmanifest, sw.js, icons)
├─ tests/
│  ├─ FamilyDashboard.Core.Tests/      # xUnit, pure rules
│  ├─ FamilyDashboard.Web.Tests/       # bUnit component tests
│  └─ FamilyDashboard.E2E/             # Playwright smoke tests
├─ docs/
├─ Dockerfile, compose.yaml, .github/workflows/ci.yml
```

Interfaces at the seams (`ICalendarGateway`, `ICircularReader`, `IReminderSender`) let every
external service be faked in tests and in a local "demo" mode.

---

## 3. Data model (app database)

Calendar events are **not** stored; only links to them (`GoogleEventId`). Money is `decimal`
(SGD). No bank, card or account numbers anywhere (§8).

| Table | Fields | Notes |
|---|---|---|
| `Member` | Id, Name, Colour, Role (Adult/Child), GoogleEmail?, TelegramChatId?, SortOrder | Adults only get email and chat ID |
| `TaskItem` | Id, Title, AssigneeId (adult), ChildTagId?, DueAt?, ReminderAt?, RepeatRule?, IsImportant, Notes, DoneById?, DoneAt?, FamilyEventId?, TripId? | Important → all-day event on Family calendar |
| `ReminderOutbox` | Id, TaskId, ChatId, DueAtUtc, SentAtUtc?, Attempts, LastError | Makes reminders exactly-once |
| `Fee` | Id, Payee, Purpose, ChildTagId?, Amount, Frequency (Monthly/Termly/Yearly/OneOff), DueDay?, DueDate?, Method (GIRO/PayNow/BankTransfer/Card), IsAutoDebit, LastPaidDate?, CurrentDue, Notes, PaymentsEventId? | `CurrentDue` is the open cycle |
| `FeePayment` | Id, FeeId, CycleDue, PaidOn, ConfirmedById | History; drives "paid this month" |
| `GroceryItem` | Id, Name, Quantity, Category, AddedById, IsChecked, CheckedAt?, IsUsual, UpdatedAt | Checked items feed Recent |
| `Goal` | Id, Title, OwnerType (Family/Member), OwnerId?, Category, TargetDate, Why, ReviewDate | Progress is computed |
| `Milestone` | Id, GoalId, Title, TargetDate, IsDone, DoneAt? | |
| `Trip` | Id, Name, Destination, Start, End, Status (Idea/Planning/Booked/Done), Budget, FamilyEventId? | |
| `TripTraveller` | TripId, MemberId | |
| `Booking` | Id, TripId, Type, Provider, Note, Date, Cost | Note is free text, scanned for card-like numbers |
| `PackingItem` | Id, TripId? (null = template), Name, IsPacked, SortOrder | |
| `PreTripTaskTemplate` | Id, Title, DaysBefore, DefaultAssigneeId | Copied into `TaskItem` per trip |
| `SchoolPeriod` | Id, Year, Name, Start, End, IsHoliday, SchoolEventId? | Feeds the import, trip picker, termly fees |
| `CircularDraft` | Id, CreatedById, ExtractedJson, Status (Draft/Saved/Discarded), CreatedAt | Photo bytes are never stored |
| `WallDevice` | Id, Name, TokenHash, CreatedAt, LastSeenAt, RevokedAt? | Read-only kitchen tablet |
| `TelegramLinkCode` | Code, MemberId, ExpiresAt | 6 digits, 15 minutes |
| `JobRun` | JobName, PeriodKey, CompletedAt | Idempotency for daily/quarterly jobs |

---

## 4. Cross-cutting components

### 4.1 Sign-in and roles
- `AddAuthentication().AddCookie().AddGoogle()`. In `OnCreatingTicket`, require
  `email_verified` and an adult `Member` with that email; otherwise fail with a clear
  "This app is for the family's two Google accounts" page.
- Cookie: 30 days sliding, `SameSite=Lax`, `Secure`. Claims: `member_id`, role `Adult`.
- Policies: `Adult` (everything), `WallViewer` (only `/wall` and its data).
- **Wall pairing:** Settings → "Add a wall screen" shows a code; the tablet opens
  `/wall/pair`, enters it, and gets a 1-year cookie whose token hash is in `WallDevice`.
  Revocable from Settings. No Google account on the tablet.

### 4.2 Google Calendar gateway
- Service account key comes from a secret (env var or mounted file), never the repo.
  Calendar IDs (Family, School, Payments, Holidays in Singapore) in config.
- `ICalendarGateway`: `ListAsync(range, calendars)`, `UpsertAsync(event)`, `DeleteAsync(id)`,
  `PatchInstanceAsync(recurringId, originalStart, patch)`.
- **Member tags** in `extendedProperties.private`: `fd_members = "zara,ilyas"`, plus
  `fd_source = "task:42" | "fee:7" | "trip:3" | "goal-review"` so the app can find its own
  events. Events made in Google Calendar without tags show as "Family" (ink colour).
- Events the app writes use `reminders.useDefault = true`, so each adult's per-calendar
  defaults from the spec's setup step 4 apply (Payments 3 d + 1 d, School 1 d, Family 1 h).
- In-memory cache per (calendar, week) for 60 s; Home and Wall refresh on a timer, so an
  event added in Google Calendar shows within a minute (phase 1 test).
- Failure: show the last cached week with "Calendar couldn't be reached at 8:05. Showing
  what we had." Never block the lists on Calendar.

### 4.3 Live lists (grocery, tasks)
- `ListBroadcaster` (singleton) raises `Changed(listName, version)`; each Blazor circuit
  subscribes and re-queries. Works because all circuits live in one process (single instance).
- Optimistic UI: tick changes locally first, then saves; on conflict reload.
- Phones lose the circuit when locked: custom reconnect UI that silently reloads on
  `visibilitychange` so the list is fresh when the phone is unlocked in the shop.

### 4.4 Background scheduler
One `BackgroundService` with `PeriodicTimer(1 minute)`, runs jobs in sequence, each
idempotent (`ReminderOutbox.SentAtUtc`, `JobRun(PeriodKey)`):

| Job | When | Does |
|---|---|---|
| `TaskReminderJob` | every minute | Sends due `ReminderOutbox` rows to Telegram; retries 3× with backoff |
| `MorningDigestJob` | 7:00 SGT daily, per adult | Today's events, tasks, fees due in 3 days |
| `FeeCalendarJob` | every hour | Ensures each active fee's event/series exists and is correct; writes next one-off/termly dates |
| `AutoDebitCheckJob` | 9:00 SGT | On an auto-debit due day, marks the cycle "awaiting confirmation" (shows "Did it go through?") |
| `GoalReviewJob` | daily | Ensures the next quarterly review event exists on Family (1 Jan, 1 Apr, 1 Jul, 1 Oct) |
| `TripJob` | daily | Booked trip → multi-day Family event; creates pre-trip tasks from templates |
| `BackupJob` | 3:00 SGT | `VACUUM INTO /data/backups/family-YYYYMMDD.db`, keeps 14 |

### 4.5 Telegram
- Webhook `POST /telegram/{secret}` with `X-Telegram-Bot-Api-Secret-Token` checked.
- Linking: Settings shows a 6-digit code; the adult sends it (or `/start 482913`) to the bot;
  the app saves the chat ID. Unknown chats get no data.
- Message format: plain text, one task per message, with a link back to `/tasks/{id}`.

### 4.6 Photo to event (Gemini)
- Upload from phone camera (`<InputFile accept="image/*" capture>`) or pasted text.
- Resize to ≤1600 px in the browser before upload; bytes held in memory only.
- Request: image part + prompt with today's date, the children's names and their 2027 levels
  (P5 → Zara, P3 → Ilyas), and a `responseSchema`:
  `{ title, date, startTime?, endTime?, child?, location?, actions: [{ kind: task|fee, title, dueDate?, amount? }] }`.
- Validate (date parses, child is known, amount ≥ 0). Anything uncertain is left blank and
  highlighted on the review screen rather than guessed.
- Confirm → School event (tagged), plus a task (assigned to the adult who confirmed, editable)
  or a one-off fee per action. Discard deletes the draft.

---

## 5. Domain rules to unit-test first

| Rule | Cases |
|---|---|
| Fee next due | Monthly on day 31 → last day of short months; yearly on 29 Feb; termly uses `SchoolPeriod` term starts; one-off closes for good |
| Mark paid | Closes only the current cycle; paying early doesn't skip a cycle; undo restores |
| Fee totals | "This month" = all cycles due in the calendar month (paid + unpaid); "next 30 days" = unpaid cycles in [today, today+30) |
| Task ordering | Overdue first (oldest first), then by due time, undated last; done excluded |
| Repeat | Completing a repeating task creates the next one from the due date, not the done date |
| Countdown | Whole days in SGT: due tomorrow = 1, today = "Today" |
| Goal progress | done ÷ total; zero milestones = no bar; next milestone = earliest undone by date |
| Trip date check | Count school days in a range from `SchoolPeriod`; weekends and public holidays aren't school days |
| No sensitive numbers | Reject or warn on 12–19 digit runs (with spaces/dashes) in any notes field |

---

## 6. Build phases

Estimates assume evenings and weekends, one developer. Each phase ships to the real host.

### Phase 0 — Skeleton (½ week)
- [ ] Solution, projects, CI (build, test, format check) on GitHub Actions.
- [ ] Design tokens in `app.css`, Overpass font self-hosted, `TabBar`, `BottomSheet`, `MemberChip`.
- [ ] Dockerfile, compose with `/data` volume, health endpoint.
- [ ] Manifest + icons + install-only service worker.

### Phase 1 — Foundation (1–1½ weeks)
- [ ] Google sign-in with adult allow-list; sign-in refusal page.
- [ ] Members table, seeded by a first-run setup page (admin enters both adult emails and the kids).
- [ ] Service account + `GoogleCalendarGateway` (list, upsert, delete, tags).
- [ ] Calendar screen: week list and month grid, member filter, event sheet with tag editor.
- [ ] Home: **Today line** (today's events) + this week's events.
- [ ] Spike first: confirm the family-group "Family" calendar can be shared with the service
      account. If not, switch to a shared secondary "Family" calendar (spec's fallback).

**Done when:** both adults see the Family calendar in the app, and an event added in Google
Calendar shows up there (within one minute).

### Phase 2 — Grocery and tasks (1½–2 weeks)
- [ ] Grocery: add (quantity parsing "2 x milk"), category guess with override, grouped list,
      tick → Recent, re-add, clear checked, usual flag, live across phones.
- [ ] Tasks: Mine / Partner's / Important / Done, add/edit sheet, assign, reminder, repeat,
      important → all-day Family event, overdue pinned on top, undo on done.
- [ ] Telegram bot, linking codes, `ReminderOutbox`, `TaskReminderJob`, morning digest.
- [ ] Home: "Due today and overdue", "Next deadlines" countdown tiles, quick add sheet (task, grocery).

**Done when:** a task assigned to Parent 2 sends a Telegram message at its reminder time.

### Phase 3 — Fees (1 week)
- [ ] Fees CRUD with method and auto-debit flag; sensitive-number guard on notes.
- [ ] Payments calendar series per fee (`RRULE` for monthly/yearly; explicit dates for termly/one-off).
- [ ] Mark paid / "Did it go through?" (Yes / Not yet), `FeePayment` history, undo.
- [ ] Totals for this month and next 30 days; Home "Fees this week".
- [ ] Optional: add school GIRO deduction dates as fees.

**Done when:** every recurring fee is entered and its next due date is on the Payments calendar.

### Phase 4 — School (1–1½ weeks)
- [ ] `SchoolPeriod` seed for 2027 MOE primary dates (below) and yearly import to School calendar.
- [ ] Photo to event: upload, Gemini draft, review screen, confirm/discard, action → task or fee.
- [ ] Text variant (paste a circular's text).
- [ ] Optional: forward a photo to the Telegram bot → draft link back.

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

**Done when:** a photographed circular becomes a correct School event in under a minute.

### Phase 5 — Wall mode (½ week)
- [ ] Wall pairing and `WallViewer` policy.
- [ ] `/wall`: landscape layout, horizontal Today line, tasks, deadlines, coming up.
- [ ] Auto-refresh every 5 minutes; night palette 10 pm–6 am; Screen Wake Lock where supported.

### Phase 6 — Goals (½–1 week)
- [ ] Goal cards with milestone segments, expand to tick milestones.
- [ ] Next milestone on Home; quarterly review event.

### Phase 7 — Trips (1 week)
- [ ] Trips list (upcoming, ideas, past), trip detail (bookings, packing, pre-trip).
- [ ] Packing and pre-trip templates in Settings, copied per trip.
- [ ] Date picker with school-holiday shading and "misses N school days" check.
- [ ] Booked → multi-day Family event; trip countdown on Home.

Total: roughly 8–10 weeks of part-time work, usable from the end of phase 1.

---

## 7. Testing

- **Core (xUnit):** every rule in §5, with a fake `TimeProvider` pinned to SGT dates.
- **Components (bUnit):** TodayLine filtering, task ordering and undo, fee row states.
- **Integration:** `WebApplicationFactory` with fake gateways; auth allow-list; wall policy
  cannot reach write endpoints.
- **E2E (Playwright, CI):** two browser contexts tick the same grocery item and both see it
  within 3 s; quick add → photo → confirm with a stubbed Gemini response.
- **Manual phase checks:** each phase's "done when", on both real phones.

---

## 8. Security and privacy

- Only two Google accounts can sign in; the wall device is read-only and revocable.
- Secrets (Google OAuth client, service account key, Gemini key, Telegram bot token,
  webhook secret) live in the host's secret store or env vars; `dotnet user-secrets` locally.
- No bank, card or account numbers: no such fields exist, and free-text fields reject long
  digit runs. Payment method is a choice list only.
- Circular photos are not stored; drafts keep only the extracted JSON and are purged after 7 days.
- Telegram messages carry titles and times only, no amounts.
- HTTPS only, HSTS, antiforgery on, data protection keys persisted to `/data/keys`.
- Backups contain family data: encrypt off-site copies.

---

## 9. Open decisions (from the spec) with a recommendation

| Decision | Recommendation |
|---|---|
| Hosting | Small cloud container with a volume (e.g. a 1 GB VPS running Docker + Caddy). A home mini PC works too, behind a Cloudflare Tunnel, but reminders stop when home internet or power does |
| School calendar source | MOE dates (seeded above) unless the school publishes its own; the import screen lets you edit periods before writing |
| Reminder channel | Telegram, as specced. Email fallback only if a bot can't be used |
| Wall tablet | Any tablet with a current browser that supports Wake Lock; landscape 1280×800 is the design size |
| Kids' view | Defer. The member filter on Calendar already gives "Zara's day"; a kids' screen can reuse Wall mode filtered to one child |

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Family-group calendar can't be shared with a service account | Phase 1 spike; fall back to a shared secondary calendar |
| Blazor Server circuit drops on phones | Silent reload on resume; keep pages cheap to re-render |
| Gemini misreads dates (e.g. DD/MM vs MM/DD) | Prompt states Singapore format; review screen is mandatory; low-confidence fields blank |
| Telegram webhook unreachable | Fallback to long polling if no public URL; outbox retries |
| SQLite file lost | Nightly `VACUUM INTO` + off-site copy; restore tested once per phase |
