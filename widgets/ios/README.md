# iPhone widget

A Home Screen and Lock Screen widget for the dashboard, run by
[Scriptable](https://apps.apple.com/app/scriptable/id1405459188), a free iPhone app that runs
JavaScript widgets. iOS gives web apps no widgets of their own, and this way needs no Mac, no Xcode
and no Apple developer account.

The widget is read-only. It is paired like the wall tablet, gets its own device token (kept in the
iPhone's keychain, never in the script), and can be removed from Settings at any time.

| Size | Shows |
| --- | --- |
| Small | Date, the next event (or "Now"), who it's for, and how many tasks are due or late |
| Medium | The next 3 events beside today's tasks, plus the first fee due |
| Large | Date and school line, today's events, up to 4 tasks, then tiles for the next deadline, fee and trip |
| Lock Screen | Rectangle: next event and tasks. Top line: next event. Circle: tasks to do |

Tapping opens the dashboard in Safari (the events open Calendar, the tasks open Tasks). It
refreshes about every 15 minutes, and also when an event starts or ends. When offline it shows
today's last copy and says so.

## Set it up (about 5 minutes per iPhone)

1. Install **Scriptable** from the App Store.
2. Get the script onto the iPhone. Either way works:
   - **Files:** save `Family Dashboard.js` into iCloud Drive → Scriptable.
   - **Copy and paste:** in Scriptable tap **+**, paste the whole file, and name the script
     `Family Dashboard`.
3. If your dashboard lives somewhere other than `https://family-dashboard.aayush-home.workers.dev`,
   change `BASE` at the top of the script.
4. On the dashboard (on any phone, signed in): **More → Settings → Wall tablets and iPhone
   widgets**. Type a name such as `Mira's iPhone` and tap **Pair**. A 6-digit code shows for
   10 minutes.
5. In Scriptable, tap **Family Dashboard** to run it, enter the code, and tap **Pair**. The menu
   that follows can preview each size.
6. Add the widget:
   - **Home Screen:** touch and hold an empty spot → **Edit** → **Add Widget** → Scriptable →
     pick a size → **Add Widget**. Touch and hold the new widget → **Edit Widget** → Script:
     **Family Dashboard**.
   - **Lock Screen:** touch and hold the Lock Screen → **Customize** → Lock Screen → tap the
     widget area → Scriptable → pick Rectangle, Circle or the line above the clock. Tap it and
     choose **Family Dashboard**.

Do steps 4 and 5 on each adult's iPhone: each gets its own code and its own entry in Settings.

## Remove it

Settings → Wall tablets and iPhone widgets → **Remove** next to the iPhone. The widget then says
"This iPhone was removed". To pair again, run the script in Scriptable and choose **Pair again**.

## How it talks to the dashboard

- `POST /api/widget/pair` with `{"code": "123456"}` returns `{"token": "...", "name": "..."}`.
  It shares the 10-tries-per-15-minutes limit with tablet pairing.
- `GET /api/widget` with `Authorization: Bearer <token>` returns a small summary of Home.
  The token can't write anything, and a removed device gets 401.
