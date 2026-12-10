# Family Dashboard

A private web app for a family of four: one home screen for what is due today and this week
(events, school dates, tasks, fees, groceries, goal milestones and trips). Google Calendar
holds every date; the app holds the lists.

- [Implementation plan](docs/IMPLEMENTATION_PLAN.md): stack, data model, jobs, phases and tests
- [Design](docs/DESIGN.md): the visual system and a link to the interactive screens

Stack: ASP.NET Core and Blazor (.NET 10) as a PWA, SQLite, Google Calendar via a service
account, Gemini for school circulars, Telegram for reminders.
