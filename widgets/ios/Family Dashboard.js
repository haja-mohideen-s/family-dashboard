// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: home;

// Family Dashboard: Home Screen and Lock Screen widget for iPhone, run by the free Scriptable app.
// Setup: widgets/ios/README.md. It reads a short summary of Home with a read-only device token,
// kept in the iPhone's keychain. It can't change anything.

const BASE = "https://family-dashboard.aayush-home.workers.dev";
const TOKEN_KEY = "family-dashboard-token";
const REFRESH_MINUTES = 15;

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "family-dashboard-cache.json");
const now = Date.now();

const C = {
  ground: Color.dynamic(new Color("#FFFFFF"), new Color("#121419")),
  ink: Color.dynamic(new Color("#17212B"), new Color("#F2F4F7")),
  muted: Color.dynamic(new Color("#5A6573"), new Color("#9AA4AF")),
  alert: Color.dynamic(new Color("#C2410C"), new Color("#FF8A4C")),
  good: Color.dynamic(new Color("#13896F"), new Color("#4CC9A6")),
  panel: Color.dynamic(new Color("#F3F4F6"), new Color("#1E2229")),
};

// --- Data ---

const sgToday = () => new Date(now + 8 * 3600_000).toISOString().slice(0, 10);

async function fetchModel(token) {
  const req = new Request(`${BASE}/api/widget`);
  req.headers = { Authorization: `Bearer ${token}` };
  req.timeoutInterval = 15;
  const data = await req.loadJSON();
  const status = req.response.statusCode;
  if (status === 401) return { revoked: true };
  if (status !== 200 || !data || !Array.isArray(data.events)) throw new Error((data && data.error) || `HTTP ${status}`);
  return { model: data };
}

/** { state: unpaired | revoked | ok | stale | offline, model?, at? } */
async function load() {
  if (!Keychain.contains(TOKEN_KEY)) return { state: "unpaired" };
  try {
    const r = await fetchModel(Keychain.get(TOKEN_KEY));
    if (r.revoked) return { state: "revoked" };
    fm.writeString(cachePath, JSON.stringify({ at: now, model: r.model }));
    return { state: "ok", model: r.model, at: now };
  } catch (e) {
    console.error(e);
    if (fm.fileExists(cachePath)) {
      const c = JSON.parse(fm.readString(cachePath));
      // Yesterday's summary would be wrong, so only today's is shown when offline.
      if (c.model && c.model.today === sgToday()) return { state: "stale", model: c.model, at: c.at };
    }
    return { state: "offline" };
  }
}

const timed = (m) => m.events.filter((e) => e.start);
const allDay = (m) => m.events.filter((e) => !e.start);
/** Events not over yet, the one under way first. */
const upcoming = (m) => timed(m).filter((e) => Date.parse(e.end) > now);
const isNow = (e) => e.start && Date.parse(e.start) <= now;
const lateCount = (m) => m.tasks.filter((t) => t.overdue).length;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Tomorrow's first timed event, else its first all-day one. */
const firstTomorrow = (m) => m.tomorrow.find((e) => e.start) || m.tomorrow[0];
const daysTo = (n, what) => (n === 0 ? `Today: ${what}` : `${n === 1 ? "day" : "days"} to ${what}`);

// --- Drawing helpers ---

function text(stack, s, size, { weight = "regular", color = C.ink, lines = 1, scale } = {}) {
  const t = stack.addText(String(s));
  t.font = weight === "bold" ? Font.boldSystemFont(size) : weight === "semibold" ? Font.semiboldSystemFont(size) : weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = lines;
  if (scale) t.minimumScaleFactor = scale;
  return t;
}

function vstack(parent, spacing = 0) {
  const s = parent.addStack();
  s.layoutVertically();
  s.spacing = spacing;
  return s;
}

function hstack(parent, spacing = 0) {
  const s = parent.addStack();
  s.layoutHorizontally();
  s.spacing = spacing;
  return s;
}

/** A thin bar in the owner's colour: the station on the dashboard's line. */
function bar(parent, colour, height) {
  const b = parent.addStack();
  b.size = new Size(4, height);
  b.cornerRadius = 2;
  b.backgroundColor = new Color(colour);
  return b;
}

function eventRow(parent, e, { titleSize = 14, height = 32, tomorrow = false } = {}) {
  const row = hstack(parent, 7);
  row.centerAlignContent();
  bar(row, e.colour, height);
  const col = vstack(row, 1);
  const when = tomorrow ? `Tomorrow${e.time ? " " + e.time : ""}` : isNow(e) ? "Now" : e.time || "All day";
  text(col, `${when} · ${e.who}`, 11, { weight: "medium", color: isNow(e) ? C.alert : C.muted });
  text(col, e.title, titleSize, { weight: "semibold" });
  row.addSpacer();
  return row;
}

function taskRow(parent, t) {
  const row = hstack(parent, 7);
  row.centerAlignContent();
  const ring = row.addStack();
  ring.size = new Size(10, 10);
  ring.cornerRadius = 5;
  ring.borderWidth = 1.5;
  ring.borderColor = t.overdue ? C.alert : new Color(t.colour);
  text(row, t.title, 13, { weight: "medium", color: t.overdue ? C.alert : C.ink });
  row.addSpacer();
  if (t.when) text(row, t.when, 11, { color: t.overdue ? C.alert : C.muted });
  return row;
}

function header(parent, m, size) {
  const row = hstack(parent);
  row.bottomAlignContent();
  text(row, m.day, size, { weight: "bold" });
  row.addSpacer();
  return row;
}

function staleNote(parent, r) {
  if (r.state !== "stale") return;
  const df = new DateFormatter();
  df.useShortTimeStyle();
  text(parent, `Offline · from ${df.string(new Date(r.at))}`, 10, { color: C.muted });
}

function message(w, title, body) {
  w.addSpacer();
  text(w, title, 15, { weight: "bold" });
  w.addSpacer(4);
  text(w, body, 12, { color: C.muted, lines: 4 });
  w.addSpacer();
}

// --- Home Screen sizes ---

function small(w, m, r) {
  w.url = `${BASE}/`;
  text(w, m.day, 12, { weight: "semibold", color: C.muted });
  w.addSpacer(6);
  const next = upcoming(m)[0];
  if (next) {
    text(w, isNow(next) ? "Now" : next.time, 13, { weight: "semibold", color: isNow(next) ? C.alert : C.muted });
    text(w, next.title, 17, { weight: "bold", lines: 2, scale: 0.8 });
    text(w, next.who, 12, { weight: "medium", color: new Color(next.colour) });
  } else if (m.tomorrow.length) {
    text(w, "Nothing else today", 13, { weight: "semibold", color: C.muted });
    const t = firstTomorrow(m);
    text(w, t.title, 17, { weight: "bold", lines: 2, scale: 0.8 });
    text(w, `Tomorrow${t.time ? ", " + t.time : ""}`, 12, { color: C.muted });
  } else {
    text(w, "Nothing else today", 17, { weight: "bold", lines: 2 });
  }
  w.addSpacer();
  const late = lateCount(m);
  const row = hstack(w, 6);
  text(row, m.tasks.length ? plural(m.tasks.length, "to do", "to do") : "Nothing due", 13, { weight: "semibold" });
  if (late) text(row, `${late} late`, 13, { weight: "semibold", color: C.alert });
  staleNote(w, r);
}

function medium(w, m, r) {
  w.url = `${BASE}/`;
  const cols = hstack(w, 14);
  const left = vstack(cols, 6);
  left.size = new Size(150, 0);
  left.url = `${BASE}/calendar`;
  header(left, m, 15);
  const events = upcoming(m).slice(0, 3);
  if (events.length) events.forEach((e) => eventRow(left, e, { titleSize: 13, height: 28 }));
  else {
    text(left, "Nothing else today", 13, { weight: "semibold", color: C.muted });
    const t = firstTomorrow(m);
    if (t) eventRow(left, t, { titleSize: 13, height: 28, tomorrow: true });
  }
  left.addSpacer();

  const right = vstack(cols, 6);
  right.url = `${BASE}/tasks`;
  const head = hstack(right, 6);
  text(head, m.tasks.length ? plural(m.tasks.length, "to do", "to do") : "Nothing due", 15, { weight: "bold" });
  if (lateCount(m)) text(head, `${lateCount(m)} late`, 15, { weight: "bold", color: C.alert });
  m.tasks.slice(0, m.fees.length ? 2 : 3).forEach((t) => taskRow(right, t));
  right.addSpacer();
  if (m.fees.length) {
    const f = m.fees[0];
    const fee = hstack(right, 4);
    fee.url = `${BASE}/fees`;
    text(fee, `${f.payee} ${f.amount}`, 11, { weight: "medium", color: f.late ? C.alert : C.muted, scale: 0.8 });
  }
  staleNote(right, r);
}

function large(w, m, r) {
  w.url = `${BASE}/`;
  header(w, m, 20);
  if (m.school) text(w, m.school, 12, { color: C.muted, lines: 2 });
  w.addSpacer(10);

  const today = vstack(w, 7);
  today.url = `${BASE}/calendar`;
  const events = upcoming(m);
  const days = allDay(m);
  if (days.length) text(today, days.map((e) => e.title).join(" · "), 12, { weight: "semibold", color: C.muted });
  if (events.length) events.slice(0, 4).forEach((e) => eventRow(today, e));
  else {
    text(today, "Nothing else today", 14, { weight: "semibold", color: C.muted });
    m.tomorrow.filter((e) => e.start).slice(0, 2).forEach((e) => eventRow(today, e, { tomorrow: true }));
  }

  w.addSpacer(12);
  const todo = vstack(w, 6);
  todo.url = `${BASE}/tasks`;
  const head = hstack(todo, 6);
  text(head, m.tasks.length ? plural(m.tasks.length, "to do", "to do") : "Nothing due", 15, { weight: "bold" });
  if (lateCount(m)) text(head, `${lateCount(m)} late`, 15, { weight: "bold", color: C.alert });
  m.tasks.slice(0, 4).forEach((t) => taskRow(todo, t));

  w.addSpacer();
  const foot = hstack(w, 8);
  const tiles = [];
  if (m.deadlines[0]) tiles.push({ big: String(m.deadlines[0].days), small: daysTo(m.deadlines[0].days, m.deadlines[0].title), url: `${BASE}/tasks`, color: C.ink });
  if (m.fees[0]) tiles.push({ big: m.fees[0].amount, small: `${m.fees[0].payee}, ${m.fees[0].due}`, url: `${BASE}/fees`, color: m.fees[0].late ? C.alert : C.ink });
  if (m.trip && m.trip.days >= 0) tiles.push({ big: String(m.trip.days), small: daysTo(m.trip.days, m.trip.name), url: `${BASE}/trips`, color: C.ink });
  tiles.slice(0, 3).forEach((t) => {
    const tile = vstack(foot, 2);
    tile.url = t.url;
    tile.backgroundColor = C.panel;
    tile.cornerRadius = 12;
    tile.setPadding(8, 10, 8, 10);
    tile.size = new Size(0, 58);
    text(tile, t.big, 17, { weight: "bold", color: t.color, scale: 0.6 });
    text(tile, t.small, 11, { color: C.muted, lines: 2 });
  });
  staleNote(w, r);
}

// --- Lock Screen ---

function lockLine(m) {
  const next = upcoming(m)[0];
  if (next) return `${isNow(next) ? "Now" : next.time} ${next.title}`;
  return m.tasks.length ? plural(m.tasks.length, "to do", "to do") : "Nothing due today";
}

function accessory(w, family, m) {
  w.url = `${BASE}/`;
  if (family === "accessoryInline") {
    text(w, lockLine(m), 12);
    return;
  }
  if (family === "accessoryCircular") {
    w.addSpacer();
    const n = m.tasks.length;
    const t = text(w, String(n), 20, { weight: "bold" });
    t.centerAlignText();
    const l = text(w, "to do", 10, { weight: "medium" });
    l.centerAlignText();
    w.addSpacer();
    return;
  }
  // accessoryRectangular
  const next = upcoming(m)[0];
  if (next) {
    text(w, isNow(next) ? "Now" : next.time, 13, { weight: "bold" });
    text(w, next.title, 13, { weight: "medium", scale: 0.8 });
  } else {
    text(w, "Today", 13, { weight: "bold" });
    text(w, "Nothing else on", 13, { weight: "medium" });
  }
  const late = lateCount(m);
  text(w, (m.tasks.length ? plural(m.tasks.length, "to do", "to do") : "Nothing due") + (late ? `, ${late} late` : ""), 13, { scale: 0.8 });
}

// --- Build ---

function nextRefresh(m) {
  let at = now + REFRESH_MINUTES * 60_000;
  // Redraw when the next event starts or ends, so "Now" and "next" stay right between loads.
  if (m) for (const e of upcoming(m)) for (const t of [Date.parse(e.start), Date.parse(e.end)]) if (t > now && t < at) at = t;
  return new Date(at + 1000);
}

function build(r, family) {
  const w = new ListWidget();
  const lock = family && family.startsWith("accessory");
  if (!lock) {
    w.backgroundColor = C.ground;
    w.setPadding(14, 16, 14, 16);
  }
  w.refreshAfterDate = nextRefresh(r.model);
  if (r.state === "unpaired" || r.state === "revoked") {
    if (lock) text(w, "Pair in Scriptable", 12);
    else message(w, r.state === "revoked" ? "This iPhone was removed" : "Not paired yet", "Open Scriptable and run Family Dashboard to pair this iPhone.");
    return w;
  }
  if (r.state === "offline") {
    if (lock) text(w, "Offline", 12);
    else message(w, "Can't reach the dashboard", "It will try again in a few minutes.");
    return w;
  }
  if (lock) accessory(w, family, r.model);
  else if (family === "small") small(w, r.model, r);
  else if (family === "large" || family === "extraLarge") large(w, r.model, r);
  else medium(w, r.model, r);
  return w;
}

// --- In the app: pair, preview, unpair ---

async function say(title, msg) {
  const a = new Alert();
  a.title = title;
  a.message = msg;
  a.addAction("OK");
  await a.presentAlert();
}

async function pair() {
  const a = new Alert();
  a.title = "Pair this iPhone";
  a.message = "On the dashboard, open More → Settings → Wall tablets and iPhone widgets. Type a name such as “Mira's iPhone”, tap Pair, and enter the 6-digit code here.";
  a.addTextField("6-digit code");
  a.addAction("Pair");
  a.addCancelAction("Cancel");
  if ((await a.presentAlert()) === -1) return false;
  const req = new Request(`${BASE}/api/widget/pair`);
  req.method = "POST";
  req.headers = { "Content-Type": "application/json" };
  req.body = JSON.stringify({ code: a.textFieldValue(0) });
  let res = null;
  try {
    res = await req.loadJSON();
  } catch (e) {
    await say("Couldn't pair", "Can't reach the dashboard. Check the connection and try again.");
    return false;
  }
  if (req.response.statusCode !== 200 || !res || !res.token) {
    await say("Couldn't pair", (res && res.error) || "Try again with a new code.");
    return false;
  }
  Keychain.set(TOKEN_KEY, res.token);
  await say("Paired", `This iPhone is “${res.name}” in Settings. Now add a Scriptable widget to your Home or Lock Screen, edit it, and choose Family Dashboard as the script.`);
  return true;
}

async function app() {
  if (!Keychain.contains(TOKEN_KEY) && !(await pair())) return;
  const a = new Alert();
  a.title = "Family Dashboard";
  a.addAction("Preview small");
  a.addAction("Preview medium");
  a.addAction("Preview large");
  a.addAction("Pair again");
  a.addDestructiveAction("Unpair this iPhone");
  a.addCancelAction("Done");
  const choice = await a.presentSheet();
  if (choice >= 0 && choice <= 2) {
    const family = ["small", "medium", "large"][choice];
    const w = build(await load(), family);
    await (family === "small" ? w.presentSmall() : family === "medium" ? w.presentMedium() : w.presentLarge());
  } else if (choice === 3) {
    await pair();
  } else if (choice === 4) {
    Keychain.remove(TOKEN_KEY);
    if (fm.fileExists(cachePath)) fm.remove(cachePath);
    await say("Unpaired", "Also remove this iPhone in the dashboard's Settings.");
  }
}

if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(build(await load(), config.widgetFamily));
} else {
  await app();
}
Script.complete();
