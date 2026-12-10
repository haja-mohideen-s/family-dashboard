# Family Dashboard: design

Interactive design canvas (private to the owner until shared):
https://claude.ai/artifact/UbzuU91q5RUJL9gpaPSaWN

Ten interactive artboards: Home, Calendar, Tasks, Grocery, More, Fees, Goals, Trips,
Settings and Wall mode. Press Play on any of them, or use the Play menu to open one full screen.
The tab bar and "More" links move between them. Names and data are samples.

## The idea: the family's day as a transit line

The family lives in Singapore and every member already has a colour. The design takes the
MRT line map as its one bold move: **today is a line**, each event is a station on it,
the segment after a station takes the colour of whoever it belongs to, and an event for
several people is an interchange (a wider black ring). A pulsing "now" dot shows where the
family is on the line.

- Phone Home: the line runs down the screen with large hanging times.
- Wall mode: the same line runs across the kitchen tablet, readable from across the room.
- Calendar: the week reuses the member colours as a left rail on each event.

Everything else stays quiet: white ground, one ink colour, flat tints for state. That keeps
the line memorable and the lists fast to scan.

## Tokens

| Token | Value | Use |
|---|---|---|
| Ink | `#17212B` | Text, primary buttons, "Everyone" line, interchanges |
| Ground | `#FFFFFF` | Page |
| Mist | `#F3F4F6` | Rows, segmented controls |
| Rule | `#D9DDE2` / `#ECEEF1` | Borders, dividers |
| Muted text | `#5A6573` | Secondary text (passes 4.5:1 on white) |
| Haja | `#2B59C3` | Member colour, links, trips |
| Mira | `#8A3FB8` | Member colour |
| Zara | `#D6336C` | Member colour |
| Ilyas | `#13896F` | Member colour, "done" |
| Alert | `#C2410C` on `#FFF1E8` | Overdue, fees, now marker |
| Holiday | `#FFF4E5` | School-holiday shading everywhere |
| Night ground | `#0E1823` | Wall mode 10 pm–6 am |

Member colours are editable in Settings; a colour already taken is disabled so two people
never share one.

**Type:** Overpass (a free typeface derived from highway signage, which suits the
wayfinding idea), one family only. Sizes: 30 px titles, 19 px section heads, 15–16 px body,
13 px meta. Weight carries hierarchy (800/700/600). Tabular figures for times, money and
countdowns. Sentence case everywhere, no all-caps labels.

**Shape:** radius follows size: 8–10 px rows, 14 px tiles, 18–20 px cards, 24 px sheets, round
chips and buttons. No drop shadows except the floating add button and sheets.

**Motion:** one deliberate motion per screen. The pulsing now dot on Wall, new grocery items
from the other phone flash in the adder's colour, progress bars ease. All motion is off under
`prefers-reduced-motion`.

## Interactions to try on the canvas

| Screen | Try |
|---|---|
| Home | Member chips dim other people's stations; tick tasks; mark a fee paid; **+ → Photo of a school circular → Show draft → Save** |
| Calendar | Week/Month toggle; member filter; tap an event to change who it's tagged for |
| Tasks | Switch Mine / Mira's / Important / Done; tick a task, then Undo |
| Grocery | Wait a few seconds: Mira adds eggs and ticks kai lan from "her phone". Add "2 x apples"; tick items; re-add from Recent; Clear checked |
| Fees | "Did it go through?" Yes / Not yet; Mark paid and watch the totals change; Add fee sheet |
| Goals | Open a goal and tick milestones; segments and "next" update |
| Trips | Open Penang, tick packing items; **Add trip** shows June 2027 with school holidays shaded and warns when dates miss school days |
| Settings | Change member colours; copy the Telegram code; import 2027 school dates |
| Wall mode | Use the Night tweak to see the 10 pm–6 am version; the clock and now dot follow real time |

## From design to Blazor

| Design piece | Component |
|---|---|
| Tab bar, back header | `TabBar.razor`, `PageHeader.razor` |
| Member chips and filter | `MemberChip.razor`, `MemberFilter.razor` (state in a scoped `FilterState`) |
| Today line (vertical and horizontal) | `TodayLine.razor` with `Orientation` parameter |
| Task row, fee row, grocery row | `TaskRow.razor`, `FeeRow.razor`, `GroceryRow.razor` |
| Countdown tile | `CountdownTile.razor` |
| Bottom sheets (quick add, draft review, tags, add fee, trip dates) | `BottomSheet.razor` + content components |
| Segmented control / tabs | `Segmented.razor` |
| Holiday-aware date range picker | `HolidayRangePicker.razor` |

Tokens go into `wwwroot/app.css` as CSS custom properties; member colours are injected at
runtime from the Members table as `--m-<id>`.
