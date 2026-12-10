# Family Dashboard

A private web app for a family of four: one home screen for what is due today and this week
(events, school dates, tasks, fees, groceries, goal milestones and trips). Google Calendar
holds every date; the app holds the lists.

- [Implementation plan](docs/IMPLEMENTATION_PLAN.md): stack, data model, jobs, phases and tests
- [Design](docs/DESIGN.md): the visual system and a link to the interactive screens

Stack: ASP.NET Core and Blazor (.NET 10, interactive server) installable as a PWA, SQLite with
EF Core, Google Calendar via a service account, Google sign-in for the two adults, Gemini for
school circulars, Telegram for reminders. One small container.

## Try it in demo mode

Demo mode uses a sample family, an in-memory calendar, a canned circular reader and log-only
reminders. Nothing leaves the machine. You need the [.NET 10 SDK](https://dotnet.microsoft.com/download).

```bash
dotnet run --project src/FamilyDashboard.Web
```

Open the URL it prints (http://localhost:5071) and pick "Continue as Haja" or "Continue as Mira".
Open it in a second browser as the other adult to watch the grocery list and tasks sync live.
`appsettings.Development.json` turns demo mode on; the demo database is rebuilt at each start.

Run the tests:

```bash
dotnet test
```

## What is in the box

| Screen | What it does |
| --- | --- |
| Home | Today as a transit line (each event a station in its owner's colour, shared events as interchanges, a pulsing "now"), due today and overdue, next 3 deadlines, fees this week, next milestone and trip. The + button adds an event, a task, a grocery item, or a photo of a school circular. |
| Photo to event | The photo (or pasted text) is read by Gemini into a draft: date, time, child, place and things to do. Unclear fields are orange. Nothing is saved until an adult taps "Looks right, save". The photo is not kept. |
| Calendar | Week agenda and month grid over the Family, School, Payments and public-holiday calendars, member filter, tag who an event is for, add events. Holidays are shaded. |
| Tasks | Mine, partner's, important, done. Due date or date and time, Telegram reminder, repeat, child tag. Important tasks become all-day deadline events. Done has undo. |
| Grocery | Live shared list grouped by aisle, "2 x milk" parsing, tap-to-add-again usuals, clear ticked. |
| Fees | Month total, paid so far, next 30 days. Monthly (29–31 fall on the month's last day), termly (from school term dates), yearly, one-off. Auto-debits ask "did it go through?". Each fee is a recurring event on the Payments calendar. |
| Goals | Family or personal goals with milestones and progress; quarterly review on the calendar. |
| Trips | Ideas, plans, booked. Holiday-aware date picker that counts school days missed, bookings, packing list from a template, pre-trip tasks created for you. |
| Settings | Members and colours, Telegram linking, calendar status, 2027 MOE terms import, wall tablet pairing, trip templates. |
| Wall mode | `/wall` on a kitchen tablet: big clock, horizontal transit line, to-dos, deadlines, coming up. Read-only, reloads every 5 minutes, dark from 10 pm to 6 am. |

Background jobs (every minute): Telegram task reminders with retries, a 7 am morning digest to each
adult, retrying calendar events that failed to save (deadlines, fees, trips), the quarterly goals review,
a nightly SQLite backup (14 kept), and tidying expired codes and drafts.

Privacy rules built in: bank, card and account numbers are refused (any run of 9+ digits in task
titles and notes, fee details, goal notes and event notes). Only the two listed Google accounts get in. Children have no accounts.
Wall tablets can only read.

## Layout

```
src/FamilyDashboard.Core            domain and rules, no I/O (fees, tasks, school terms, grocery parsing, guards)
src/FamilyDashboard.Infrastructure  EF Core + SQLite, Google Calendar, Gemini, Telegram, jobs, app services
src/FamilyDashboard.Web             Blazor screens, sign-in, wall mode, PWA files
tests/                              unit tests (Core) and smoke tests of the running app (Web)
docs/                               plan, design notes, design canvas sources
```

## Setting it up for real

Everything is configured with `appsettings.json` keys, or the same keys as environment variables
with `__` for nesting (for example `Telegram__BotToken`). Keep secrets in environment variables,
a `.env` file next to `compose.yaml`, or `src/FamilyDashboard.Web/appsettings.Production.local.json`.
All three are git-ignored.

### 1. Google sign-in (the two adults)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, then
   APIs and services → OAuth consent screen (External, testing is fine; add both adults as test users).
2. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URI: `https://YOUR-HOST/signin-google`.
3. Set `Authentication__Google__ClientId` and `Authentication__Google__ClientSecret`.
4. Set `App__AdminEmail` to Parent 1's Google email. On first start, Parent 1 signs in and fills in
   the family (both adults' emails, the children's names, everyone's colour). After that only those
   two emails can sign in.

### 2. Google Calendar

1. In the same project, enable the Google Calendar API.
2. IAM → Service accounts → create one, then Keys → Add key → JSON. Save it as
   `secrets/service-account.json` (git-ignored).
3. In Google Calendar, create three calendars: Family, School, Payments. For each one:
   Settings → Share with specific people → add the service account's email with
   "Make changes to events". Copy each calendar's ID from "Integrate calendar".
4. Set `GoogleCalendar__ServiceAccountKeyFile=/app/secrets/service-account.json` (in Docker) and
   `GoogleCalendar__FamilyCalendarId`, `__SchoolCalendarId`, `__PaymentsCalendarId`.
   Public holidays come from Google's Singapore holiday calendar and need no setup.
5. Subscribe both adults' phones to the three calendars so the dates also show in their own calendar apps.
6. Settings → School terms → "Write 2027 terms to the School calendar".

If any calendar ID is missing the app runs with an in-memory calendar and says so in Settings.

### 3. Gemini (photo of a circular)

Create an API key in [Google AI Studio](https://aistudio.google.com/apikey) and set `Gemini__ApiKey`.
Without a key, the photo flow returns a sample draft.

### 4. Telegram reminders

1. Message [@BotFather](https://t.me/BotFather), `/newbot`, and keep the token.
2. Set `Telegram__BotToken`, `Telegram__BotUsername` (without @), a long random
   `Telegram__WebhookSecret`, and `App__PublicUrl` (for example `https://family.example.com`).
3. Point the bot at the app (replace the three values):

```bash
curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" -d "url=https://family.example.com/telegram/webhook" -d "secret_token=<WEBHOOK_SECRET>"
```

4. Each adult opens Settings → Telegram reminders → "Link my Telegram" on their own phone and sends
   the 6-digit code to the bot.

### 5. Run it

```bash
docker compose up -d --build
```

The app listens on port 8080. Put it behind HTTPS (Caddy, a cloud load balancer, or your host's
proxy): Google sign-in and installing the PWA both need HTTPS. The database, nightly backups and
sign-in keys are in the `family-data` volume at `/app/data`; copy `/app/data/backups` off the box
now and then.

### 6. Wall tablet

On a parent's phone: Settings → Wall tablets → Pair a tablet. On the tablet, open
`https://YOUR-HOST/wall/pair` and type the code. Remove a tablet in Settings to sign it out.

## Status

Built and checked here: all screens in demo mode (Playwright run at phone and tablet sizes),
46 automated tests, a Release publish, and the container's health check.

Not yet run against the real services, because this environment has no credentials for them:
Google sign-in, Google Calendar writes, Gemini and Telegram. The code follows each API's
documented contract. Expect to try each once while setting up, in the order above.
