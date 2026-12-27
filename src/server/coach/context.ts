import { LANGUAGES } from "../../languages/index.ts";
import { inOrder } from "../data/db.ts";
import type { Doc, Entry, LifeEvent, MeasureRow, Message, NamedValue, Person, Planned, PlannedState } from "../data/model.ts";
import { ideas, morningOf } from "../memory/morning.ts";
import type { Store } from "../data/store.ts";
import { DETAILS, label, undecided, watchKey } from "../data/vocabulary.ts";
import { describeDish, shownDishes } from "../memory/dishes.ts";
import { describeDirection, direction } from "../progress/direction.ts";
import { evolution } from "../progress/evolution.ts";
import { FIELDS } from "../progress/trends.ts";
import { lookBacks } from "../progress/lookback.ts";
import { type PartKey, type Profile, profile } from "../progress/profile.ts";
import { signals } from "../progress/signals.ts";
import { sourceStatus } from "../sources/index.ts";
import { addDays, diffDays, longDay, localDay, localTime, weekStart } from "../time.ts";
import { describeExercise } from "../training/exercises.ts";
import { ahead, describeProgram, program, unplanned } from "../training/program.ts";
import { unsaid, usual, type Week, week } from "../training/session.ts";
import { describeMeeting, start } from "./start.ts";

/** Claude Code cuts a hook's output at 10,000 characters. */
export const HOOK_LIMIT = 9_000;

const STATE: Record<PlannedState, string> = {
  planned: "planned",
  confirmed: "done, confirmed",
  supposed: "done, assumed",
  unknown: "unknown",
  not_done: "not done",
  cancelled: "cancelled",
  paused: "paused, not expected",
};
const SILENT_DAYS = 7;
/** A trip, a rush at work: what is over soon, and starts soon. An injury has its own pace. */
const AWAY = 21;
const AHEAD = 13;
/** How far ahead an event is worth knowing, and how long it still explains things. */
const EVENTS_AHEAD = 120;
const EVENTS_BEHIND = 14;
/** How far back feelings are read together, and how many low ones make a pattern. */
const FEELING_DAYS = 28;
const LOW_DAYS = 14;
const LOW_TIMES = 3;
const EFFECT: Record<LifeEvent["effect"], string> = { pause: "sessions paused", lighter: "lighter sessions", adapt: "sessions to adapt", none: "no effect on the sessions" };

const cut = (text: string, max: number) => {
  const flat = text.trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};
const oneLine = (text: string, max: number) => cut(text.replace(/\s+/g, " "), max);
const section = (title: string, lines: string[]) => (lines.length ? `## ${title}\n${lines.join("\n")}` : "");
const short = (day: string) => longDay(day, false);

const amount = (v: NamedValue) =>
  `${label(v)} ${v.value}${v.low !== null && v.high !== null ? ` (${v.low} to ${v.high})` : ""} ${v.unit}`.trimEnd();

function when(p: Planned): string {
  const day = p.start === p.end ? short(p.start) : `between ${short(p.start)} and ${short(p.end)}`;
  return p.time ? `${day}, ${p.time}` : day;
}
/** What still depends on how they are, and that only they can settle. */
const openChoices = (p: Planned) => undecided(p) && p.state !== "cancelled" && p.state !== "not_done";
const ways = (p: Planned) => p.choices.map((c, i) => `${i + 1}, if ${oneLine(c.if, 60)}: ${oneLine(c.title, 80)}`).join("; ");
const plannedLine = (p: Planned) => `- [planned ${p.id}] ${when(p)}: ${oneLine(p.title, 100)} (${STATE[p.state]}${p.silence === "optional" ? ", optional" : ""})${p.instead_of ? ` In place of "${oneLine(p.instead_of, 80)}".` : ""}${p.why && ` Why: ${oneLine(p.why, 120)}`}${openChoices(p) ? ` NOT CHOSEN YET, ask that day: ${ways(p)}` : ""}`;
const plannedFull = (p: Planned) =>
  [plannedLine(p), p.chosen !== null && `Chosen: ${p.chosen}, if ${oneLine(p.choices[p.chosen - 1]!.if, 60)}`, [p.duration, p.aim].filter(Boolean).map((x) => oneLine(x!, 200)).join(". "), p.content && cut(p.content, 700), cut(p.exercises.map(describeExercise).join("\n"), 1200), p.measures.length && `Volume counted ${p.silence === "optional" ? "if done" : "without news"}: ${p.measures.map(amount).join(", ")}`]
    .filter(Boolean)
    .join("\n");
const entryLine = (e: Entry) =>
  `- [entry ${e.id}] ${short(e.day)}: ${oneLine(e.title, 100)}${e.measures.length ? ` · ${oneLine(e.measures.map(amount).join(", "), 200)}` : ""}${e.text ? ` · ${oneLine(e.text, 160)}` : ""}${e.auto ? " (from a source, not told)" : ""}`;

const inDays = (n: number) => (n === 1 ? "tomorrow" : `in ${n} days`);
const painLine = ({ place, side, levels }: NonNullable<LifeEvent["pain"]>) =>
  ` Hurts: ${oneLine(place, 60)}${side ? `, ${side === "both" ? "both sides" : `${side} side`}` : ""}${levels.length ? `, out of 10: ${levels.slice(-6).map((l) => `${l.level} on ${short(l.day)}`).join(", ")}` : ", level never said"}.`;
const NOTED = { sport: "in Sport", nutrition: "in Nutrition", both: "in Sport and Nutrition" } as const;
function eventLine(e: LifeEvent, today: string): string {
  const where = e.start > today ? inDays(diffDays(today, e.start)) : e.end === null ? `going on for ${diffDays(e.start, today)} days, no known end` : e.end >= today ? "going on now" : `ended ${diffDays(e.end, today)} days ago`;
  const span = e.end === e.start ? short(e.start) : `from ${short(e.start)}${e.end ? ` to ${short(e.end)}` : ""}`;
  return `- [event ${e.id}] ${oneLine(e.title, 100)}${e.type && ` (${oneLine(e.type, 40)})`}: ${span}, ${where}. ${e.feeling ? `Feels ${e.feeling}. ` : ""}${e.end !== null && e.end < today ? "" : `${EFFECT[e.effect]}.`}${e.pain ? painLine(e.pain) : ""}${e.note ? ` ${oneLine(e.note, 240)}` : ""}${e.about === "both" ? "" : ` (shown ${NOTED[e.about]} only)`}`;
}
const eventsAround = async (store: Store, today: string) =>
  (await store.events()).filter((e) => e.start <= addDays(today, EVENTS_AHEAD) && (e.end === null || e.end >= (e.feeling ? today : addDays(today, -EVENTS_BEHIND))));
const felt = async (store: Store, from: string, today: string) => (await store.events()).filter((e) => e.feeling && e.start >= from && e.start <= today);

/** Items that can be done on a given day. */
const onDay = async (store: Store, day: string) => (await store.planned(day, day)).filter((p) => p.state !== "cancelled");

async function clockLine(store: Store): Promise<string> {
  const { timezone, language } = await store.person();
  const now = store.now();
  return `It is ${longDay(localDay(now, timezone))}, ${localTime(now, timezone)} (${timezone}). Speak ${LANGUAGES[language].english_name}: it is the language the person chose, also for everything they will read on their page.`;
}

async function silenceAlert(store: Store, before?: string): Promise<string | undefined> {
  const last = await store.lastMessageDay(before);
  if (!last) return undefined;
  const days = diffDays(last, await store.today());
  return days > SILENT_DAYS
    ? `Nothing said for ${days} days (${longDay(last)}). The sessions of this period are assumed done: ask ONE light question to know how it went, then correct everything at once if needed.`
    : undefined;
}

/** The day is looked at once, by a schedule or at their first message. */
async function morningAlert(store: Store, { today, items }: Week): Promise<string | undefined> {
  const done = await morningOf(store);
  if (done) return done.undone ? "They put back what your review of this morning had changed: leave their day as it is, unless they ask." : undefined;
  if (!items.some((x) => x.start <= today && x.end >= today && x.state === "planned")) return undefined;
  return `TODAY NOT REVIEWED YET${(await store.person()).morning === "scheduled" ? ", the schedule did not run or has not finished" : ""}. Unless this message changes the day by itself, first do "Every morning" of COACH.md, then answer.`;
}
async function mornings(store: Store, now: Week, started: boolean): Promise<string[]> {
  if (!now.program) return [];
  const { morning } = await store.person();
  return [
    await morningAlert(store, now),
    ...(await ideas(store)).slice(0, 1).map((x) => `Your review of ${short(x.day)} had an idea for the program: "${oneLine(x.idea, 300)}". Talk about it once if it still holds. A yes changes the program, a no is worth keeping.`),
    started && !morning && 'Nobody chose what starts the review of the day. After what they came for, offer to look at their day every morning by yourself, as "What starts it" of COACH.md says, then save `person.morning`.',
  ].filter((x) => typeof x === "string");
}

async function alerts(store: Store, documents: Doc[]): Promise<string[]> {
  const today = await store.today();
  const found: string[] = [];
  const silence = await silenceAlert(store);
  if (silence) found.push(silence);
  const { fresh, meeting } = await start(store);
  if (fresh) found.push('FIRST MEETING, THEIR VERY FIRST CONVERSATION. Whatever they wrote, even a simple hello: you lead it from start to end, the way "The first meeting" says in COACH.md.');
  else if (meeting) found.push(`FIRST MEETING, NOT FINISHED: ${await describeMeeting(store)} Answer them first, then take it up where it stopped, and never ask again what you know.`);
  else {
    // One far-off race is not a programme: what matters is whether next week holds anything.
    const planned = async (from: number, to: number) =>
      (await store.planned(addDays(today, from), addDays(today, to))).filter(ahead);
    const last = (await planned(0, 6)).at(-1)?.end;
    const missing = await unplanned(store);
    if (missing) found.push(missing);
    else if (!(await planned(7, 14)).length)
      found.push(`${last ? `The last planned item is on ${longDay(last)}` : "Nothing is planned for the next two weeks"}. Suggest what comes next at the right moment.`);
  }
  const thisWeek = await week(store);
  found.unshift(...(await mornings(store, thisWeek, !meeting)));
  const expected = unsaid(thisWeek);
  if (expected.length) found.push(`Their page shows these sessions of the program this week, though nothing is planned for them: ${expected.map((x) => `${oneLine(x.title, 80)} (${short(x.start)})`).join(", ")}. If they hold, plan them. If something in life changes them, save it now, moved or \`cancelled\`, with its \`why\`.`);
  for (const e of (await store.events()).filter((x) => (x.effect === "lighter" || x.effect === "adapt") && x.end && x.end >= today && x.start <= addDays(today, AHEAD) && diffDays(x.start, x.end) <= AWAY)) {
    const kept = await usual(store, e.start > today ? e.start : today, e.end!);
    if (kept.length) found.unshift(`"${oneLine(e.title, 100)}" [event ${e.id}], ${short(e.start)} to ${short(e.end!)}: their page still shows the usual sessions of the program on these days, on top of what you planned: ${kept.map((x) => `${oneLine(x.title, 80)}${x.id === null ? "" : ` [planned ${x.id}]`} (${x.start}${x.start === x.end ? "" : ` to ${x.end}`})`).join(", ")}. In your next save, without asking again what they already told you, save as \`cancelled\` with its \`why\` each one that cannot take place, and give a \`why\` to each one that holds.`);
  }
  if (documents.some((d) => d.kind.toLowerCase() === "goal") && !(await store.person()).goals.length)
    found.push("Their goals are only in words: save them in `goals`, the most important first, each with the measures that tell whether it comes, or none when nothing does.");
  for (const d of documents) {
    if (d.review_on && d.review_on <= today) found.push(`Review to do: "${oneLine(d.title, 100)}" [document ${d.id}], planned on ${short(d.review_on)}.`);
    if (d.to_rewrite) found.push(`After a deletion, "${oneLine(d.title, 100)}" [document ${d.id}] may still say it: rewrite it, or send purge_history alone if it does not.`);
  }
  for (const e of await store.events()) {
    const name = `"${oneLine(e.title, 100)}" [event ${e.id}]`;
    if (e.ask_on && e.ask_on <= today) found.push(`To ask, once and lightly: how ${name} went, or how they are since. Then set its ask_on to null, or to a later day.`);
    else if (e.end === null && !e.ask_on && diffDays(e.start, today) >= SILENT_DAYS) found.push(`${name} has no end yet: ask if it is over, then set its end, or an ask_on.`);
  }
  for (const p of await store.planned(addDays(today, -SILENT_DAYS), today))
    if (openChoices(p) && p.state !== "paused" && p.start <= today)
      found.push(`"${oneLine(p.title, 100)}" [planned ${p.id}], ${when(p)}, depends on: ${ways(p)}. Ask what fits, then \`choose\` it.`);
  const low = (await felt(store, addDays(today, 1 - LOW_DAYS), today)).filter((e) => e.feeling === "low");
  if (low.length >= LOW_TIMES) found.push(`Felt low ${low.length} times in ${LOW_DAYS} days: look for what they share (load, sleep, food, work, a day of the week), then ask, and lighten if it fits.`);
  const checked = documents.findLast((d) => d.kind === "assessment");
  if (checked && diffDays(checked.updated_at.slice(0, 10), today) >= SILENT_DAYS)
    found.push(`Your word on the Me screen dates from ${short(checked.updated_at.slice(0, 10))} [document ${checked.id}]: rewrite it in your next save, without mentioning it.`);
  const late = (await lookBacks(store)).filter((x) => x.due);
  if (late.length)
    found.push(`Your look back is missing or old on the Stats screen, for ${late.map((x) => `${x.from ? `the last ${x.days} days (from ${x.from})` : "all of it (no from)"}${x.doc ? ` [document ${x.doc.id}]` : ""}`).join(", ")}. \`context\` with \`more\` has the figures: write them in your next save, without mentioning it.`);
  const backup = await store.lastBackup();
  if (backup && diffDays(backup.slice(0, 10), today) > 3)
    found.push("The backup has not run for several days. Tell the person.");
  for (const source of await sourceStatus(store.db))
    if (source.error === "refused")
      found.push(`${source.label} refuses the key: it has expired or was deleted. Tell the person to create another one and paste it on their page, in the settings.`);
    else if (source.last_ok && diffDays(source.last_ok.slice(0, 10), today) > 3) found.push(`${source.label} has not answered for several days: its data is old.`);
  return found.slice(0, 10).map((a) => `- ${a}`);
}

/** Shares `budget` between documents: short ones stay whole, long ones are cut and say where to read on. */
function renderDocuments(documents: Doc[], budget: number): string {
  const parts: string[] = [];
  let left = budget;
  const bySize = [...documents].sort((a, b) => a.body.length - b.body.length);
  const allowed = new Map<number, number>();
  bySize.forEach((d, i) => {
    const share = Math.floor(left / (bySize.length - i));
    const used = Math.min(share, d.body.length + d.title.length + 180);
    allowed.set(d.id, used);
    left -= used;
  });
  for (const d of documents) {
    const room = allowed.get(d.id)! - 180;
    const edited = d.author === "person" ? ", changed by the person themselves" : "";
    const head = `### ${oneLine(d.title, 120)} [document ${d.id}, ${oneLine(d.kind, 40)}${edited}]`;
    if (room < 60 && d.body.length > room) continue;
    const body = cut(d.body, room);
    parts.push(`${head}\n${body}${body.length < d.body.trim().length ? `\n(more: show document ${d.id})` : ""}`);
  }
  const missing = documents.length - parts.length;
  if (missing) parts.push(`(${missing} documents not shown: list documents)`);
  return parts.join("\n\n");
}

const recorded = (m: Message, max: number) => `- [message ${m.id}] ${cut(m.text, max)}${m.text.length > max ? ` (more: show message ${m.id})` : ""}`;
const HANDLE_RECORDED = "The page ticks by itself the planned session an activity can only be. File each one in an entry, with `planned_id` left out to keep that session, null when it was something else, or its number when nothing was ticked, and with its number in the top-level `messages` of the save, next to `entries`. If the person already told it, complete the existing entry with replaces.";

const UNRELIABLE = " (unreliable: no night recorded)";

async function watchWeek(store: Store, today: string): Promise<string[]> {
  const from = addDays(today, -7);
  const doubtful = new Set((await store.watchFigures(from, today)).flatMap((w) => w.values.filter((v) => v.unreliable).map((v) => `${w.day} ${v.name}`)));
  return (await store.watchDays(from, today)).map(
    (e) => `- [entry ${e.id}] ${short(e.day)}: ${e.measures.map((m) => amount(m) + (doubtful.has(`${e.day} ${m.name}`) ? UNRELIABLE : "")).join(", ")}`,
  );
}

/** What a period gave, next to the same length of time before it. */
async function moved(store: Store, days: number): Promise<string[]> {
  const { totals, trends } = await evolution(store, { days: String(days) });
  const most = { sport: 10, nutrition: 5, health: 6 };
  const line = (name: string, unit: string, value: number, how: string, previous: number | null) => `- ${oneLine(name, 80)}: ${rounded(value)} ${unit} ${how}${previous === null ? "" : `, ${rounded(previous)} before`}`;
  return [
    ...(totals ? [`- ${totals.sessions} sessions, ${totals.per_week} a week`] : []),
    ...FIELDS.flatMap((field) => trends.filter((x) => x.field === field).slice(0, most[field])).map((x) => line(label(x), x.unit, x.value!, x.agg, x.previous)),
  ];
}
const rounded = (n: number) => Math.round(n * 10) / 10;

/** Asked once per type: a layout serves every activity of its type, past and future. */
async function toLearn(store: Store): Promise<string[]> {
  const types = await store.typesToLearn();
  if (!types.length) return [];
  return [
    "Give each a layout in your next save, all at once (see COACH.md). Null if the plain one is right.",
    ...types.slice(0, 40).map((x) => `- ${oneLine(x.type, 60)} (${x.count}): ${oneLine(x.measures.join(", "), Math.max(60, Math.floor(1800 / types.length)))}`),
  ];
}

/** Last night and this morning, next to what is usual for this person. */
async function watchLines(store: Store): Promise<string[]> {
  const w = await store.watchToday();
  if (!w) return [];
  const round = (n: number) => Math.round(n * 10) / 10;
  const figure = (v: (typeof w.values)[number]) =>
    `${label(v)} ${`${round(v.value)} ${v.unit}`.trimEnd()}${v.unreliable ? UNRELIABLE : v.usual === null ? "" : ` (usually ${round(v.usual)})`}`;
  return [`${short(w.day)}: ${w.values.map(figure).join(", ")}.${w.text ? ` ${w.text}` : ""}`];
}

const wanted = (g: Profile["goals"][number]) =>
  [
    `${g.max === null ? g.value : `between ${g.value} and ${g.max}`} ${g.unit}${g.per ? ` a ${g.per}` : ""} wanted${g.by ? ` by ${g.by}` : ""}`,
    g.per ? `${g.now ?? "?"} on average over 4 weeks` : `${g.start ?? "?"} at the start, ${g.now ?? "?"} now`,
    g.so_far !== null && `${g.so_far} so far this ${g.per}`,
  ].filter(Boolean).join(", ");

/** One line per name. The figures of an exercise share its name, so all of them take one line, last. */
function followed(measures: MeasureRow[]): string {
  const exercise = (m: MeasureRow) => { const key = watchKey(m); return DETAILS.includes(key) && key !== "muscle_sets"; };
  const list = (names: string[], found: MeasureRow[]) => {
    const subjects = [...new Set(found.flatMap((m) => m.subject ?? []))];
    return subjects.length ? `${names.join(" or ")} / ${subjects.join(", ")}` : names.join(" or ");
  };
  const name = (m: MeasureRow) => `${m.name}${m.unit && ` (${m.unit})`}`;
  const details = measures.filter(exercise);
  return [
    ...[...Map.groupBy(measures.filter((m) => !exercise(m)), name)].map(([n, found]) => list([n], found)),
    ...(details.length ? [list([...new Set(details.map(name))], details)] : []),
  ].join("; ");
}

/** The figures behind the check-up the person sees, so that what the coach writes agrees with them. */
const PARTS: Record<PartKey, string> = {
  oxygen: "VO2 max", stamina: "speed kept over two hours next to one", heart: "resting heart", push: "pushing, as a bench press", pull: "pulling, as a barbell row", legs: "legs, as a squat",
  grip: "grip", jump: "jump", long_jump: "long jump", sprint: "50 m sprint", chair: "five chair rises", ankles: "knee to wall", hips: "hip opening", wrists: "wrist bend", waist: "waist over height", toes: "reach past the toes", back: "hands behind the back", lean: "lean mass over height squared", fat: "body fat",
};

function checkUp({ person, age, minor, missing, body, rank, tape, goals }: Profile, language: Person["language"]): string[] {
  if (minor) return ["Under 18: their page shows no silhouette, no body fat and no rank. Do not bring them up."];
  if (!person.body) return ["The silhouette and the rank are turned off. Do not bring up weight, body fat or rank."];
  return [
    `Age ${age ?? "unknown"}, sex ${person.sex ?? "not given"}, height ${person.height === null ? "unknown" : `${person.height} cm`}.`,
    missing.length && `Still missing for the page: ${missing.join(", ")}.`,
    body && `Body: ${body.weight} kg, fat ${body.low} to ${body.high} % (${body.from}), healthy ${body.healthy.join(" to ")} %.`,
    tape && (tape.girths.some((g) => g.value !== null)
      ? `Tape, cm: ${tape.girths.filter((g) => g.value !== null).map((g) => `${LANGUAGES[language].watch.measures[g.key]} ${g.value} on ${g.day}${g.last ? ` (${g.last.by > 0 ? "+" : ""}${g.last.by} since ${g.last.day})` : ""}`).join(", ")}. Not measured: ${tape.girths.filter((g) => g.value === null).map((g) => LANGUAGES[language].watch.measures[g.key]).join(", ") || "none"}.`
      : "No girth taken with a tape."),
    rank && `Rank ${rank.grade + 1} of ${rank.ladder.length}, ${LANGUAGES[language].me.tier(LANGUAGES[language].me.grades[rank.grade]!.name, rank.tier)}, ${rank.score}/100${rank.next === null ? "" : `, ${rank.next.missing} points before the next tier`}. ${rank.axes.map((a) => `${a.key} ${a.score} (${[...a.parts.map((x) => `${PARTS[x.key]} ${x.weight ? x.score : "(not scored)"}: ${x.value} ${x.unit}${x.rough ? ", estimated" : ""}${x.ask.length ? `, at least: nobody said whether ${x.ask.map((e) => `entry ${e.entry} (${e.km} km on ${e.day})`).join(" and ")} was given in full` : ""}${x.weight ? `, ahead of ${x.ahead} %` : ""}${x.step ? `, a step: ${x.step.value} for +${x.step.points}` : ""}`), a.unknown.length && `not known: ${a.unknown.map((key) => PARTS[key]).join(", ")}`].filter(Boolean).join("; ")})`).join(", ")}.${rank.unknown.length ? ` Not known: ${rank.unknown.map((a) => a.key).join(", ")}.` : ""}`,
    ...goals.map((g) => `- Target: ${g.name}${g.subject ? ` / ${g.subject}` : ""} ${wanted(g)}.`),
  ].filter((x) => typeof x === "string");
}

const join = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join("\n\n");

/** What the coach must know before saying anything. */
export async function essential(store: Store, address?: string): Promise<string> {
  const today = await store.today();
  const documents = await store.documents({ activeOnly: true });
  const waiting = await store.leftover();
  const pending = waiting.filter((m) => m.source !== "watch");
  const activities = waiting.filter((m) => m.source === "watch");
  const monday = weekStart(today);
  const { name, timezone } = await store.person();
  const heading = await direction(store);

  const head = join([
    `# Coach context${name ? ` for ${oneLine(name, 60)}` : ""}\n${await clockLine(store)}${address ? `\nTheir page: ${address}` : ""}`,
    section("To know now", await alerts(store, documents)),
    section(
      `Pending messages (${pending.length})`,
      pending.slice(0, 6).map((m) => `- [message ${m.id}] ${short(localDay(new Date(m.at), timezone))}: ${oneLine(m.text, 220)}`)
        .concat(pending.length > 6 ? ["- The rest: list pending"] : []),
    ),
    section(
      `Watch activities to file (${activities.length})`,
      activities.length ? [HANDLE_RECORDED, ...activities.slice(0, 4).map((m) => recorded(m, 500)), ...(activities.length > 4 ? ["- The rest: list pending"] : [])] : [],
    ),
    section("Watch", await watchLines(store)),
    section("Types of activity to learn to show", await toLearn(store)),
    section("Are they getting closer to their goal?", heading ? describeDirection(heading).map((x) => `- ${oneLine(x, 420)}`) : []),
    section("In their life", (await eventsAround(store, today)).slice(0, 8).map((e) => eventLine(e, today))),
    section(`How they felt, last ${FEELING_DAYS / 7} weeks`, (await felt(store, addDays(today, 1 - FEELING_DAYS), today)).slice(-8).map((e) => `- [event ${e.id}] ${short(e.start)}, ${e.feeling}: ${oneLine(e.title, 100)}${e.note && `. ${oneLine(e.note, 120)}`}`)),
    section("Today", (await onDay(store, today)).slice(0, 3).map(plannedFull)) || "## Today\nNothing planned.",
    section("Tomorrow", (await onDay(store, addDays(today, 1))).slice(0, 4).map(plannedLine)) || "## Tomorrow\nNothing planned.",
    section("This week", (await store.planned(monday, addDays(monday, 6))).slice(0, 14).map(plannedLine)),
  ]);
  const rest = documents.filter((d) => d.load !== "always");
  const foot = `## To read next\n\`context\` with \`more\`: ${rest.filter((d) => d.load === "session").length} documents, last 7 days, next 2 weeks, measures followed. \`search\`: the whole history.`;
  const room = HOOK_LIMIT - head.length - foot.length - 10;
  return cut(join([head, renderDocuments(documents.filter((d) => d.load === "always"), room), foot]), HOOK_LIMIT);
}

/** The next layer: useful in most conversations, not vital in all of them. */
export async function more(store: Store, limit = 25_000): Promise<string> {
  const today = await store.today();
  const documents = await store.documents({ activeOnly: true });
  const measures = await store.followed();
  const { watch, watch_exercises } = await store.person();
  const views = await store.views();
  const lists = join([
    section("Dishes, for one portion", (await shownDishes(store)).slice(0, 40).map((d) => oneLine(describeDish(d), 200))),
    section("Traits", (await store.traits()).slice(0, 40).map((x) => `- ${x.topic && `${oneLine(x.topic, 40)} / `}${oneLine(x.name, 60)}: ${oneLine(x.value, 160)}${x.about ? ` (note ${NOTED[x.about]})` : ""}${x.author === "person" ? " (written by the person)" : ""}`)),
    section("Check-up", checkUp(await profile(store), (await store.person()).language)),
    section("Figures to compare with knowledge/", (await signals(store)).map((x) => `- ${x}`)),
    ...(await inOrder((await lookBacks(store)).filter((x) => x.due), async ({ days, from }) => section(`Figures for your look back on ${from ? `the last ${days} days` : "all of it"}`, await moved(store, days)))),
    section("Last 7 days, program", (await store.planned(addDays(today, -7), addDays(today, -1))).slice(0, 20).map(plannedLine)),
    section("Last 7 days, journal", (await store.entries(addDays(today, -7), today, undefined, 25)).map(entryLine)),
    watch === "sport" && "The watch is only worn for sport: its sleep, resting heart rate, steps, stress and energy are left out everywhere. Do not ask why they are missing.",
    !watch_exercises && "They do not trust the exercises their watch recognises: names, loads and sets by muscle from it are left out everywhere, only the time, the heart rate and the totals of sets and repetitions count. Never quote what it recognised, never ask them to confirm it. Use `as_planned` for what they did.",
    section("Watch, last 7 days", await watchWeek(store, today)),
    section("Next 2 weeks", (await store.planned(addDays(today, 1), addDays(today, 14))).filter(ahead).slice(0, 30).map(plannedLine)),
    section("What you researched for them, to open with `show` before you search the web again", documents.filter((d) => d.kind === "research").slice(-40).map((d) => `- [document ${d.id}] ${oneLine(d.title, 100)}`)),
    section("Other documents", documents.filter((d) => d.load === "search" && d.kind !== "research").slice(-15).map((d) => `- [document ${d.id}, ${oneLine(d.kind, 40)}] ${oneLine(d.title, 80)}`)),
    section("Types of activity with a layout", [[...(await store.layouts()).keys()].join(", ")].filter(Boolean)),
    section("Views of the page", views.slice(0, 15).map((v) => `- [view ${v.id}] ${v.spec.type}: ${oneLine(v.spec.title, 80)}`)),
    section(
      `Measures followed (${new Set(measures.map((m) => m.name)).size} names)`,
      [oneLine(followed(measures), 2000), watch_exercises && (await sourceStatus(store.db)).some((x) => x.last_ok) && measures.some((m) => m.part !== null) && "The exercises a watch recognises, and the muscles worked out from them, are often wrong: say so, and correct them with `exercises` when the person tells you."].filter((x): x is string => Boolean(x)),
    ),
  ]);
  const cutLists = cut(lists, Math.floor(limit * 0.6));
  const agreed = await program(store);
  const room = limit - cutLists.length - 60;
  const whole = agreed ? describeProgram(agreed) : "";
  const shown = cut(whole, Math.floor(room * 0.6));
  const theirs = section("Program agreed", [shown, shown.length < whole.length ? "(more: list program)" : ""].filter(Boolean));
  const docs = renderDocuments(documents.filter((d) => d.load === "session"), room - theirs.length - 2);
  return cut(join(["# Coach context, continued", theirs, docs, cutLists]), limit);
}

/** What a long conversation makes them forget first. */
const HOLD = "A session in the way? Another day, then shorter, then something else, and out only last, with what it changes for their goal. Never a yes to please them (COACH.md, \"Your way of being\").";

/** Repeated with every message: a conversation can stay open for days. */
export async function turn(store: Store, message: { id: number; at: string }): Promise<string> {
  const today = await store.today();
  const titles = async (day: string) =>
    oneLine((await onDay(store, day)).map((p) => `${p.title} [planned ${p.id}, ${STATE[p.state]}${openChoices(p) ? `, not chosen yet, ask: ${ways(p)}` : ""}]`).join("; ") || "nothing planned", 500);
  const activities = (await store.leftover()).filter((m) => m.source === "watch");
  const now = (await store.events()).filter((e) => e.start <= today && (e.end === null || e.end >= today));
  const sessions = await week(store);
  return [
    await clockLine(store),
    await silenceAlert(store, message.at),
    `Today: ${await titles(today)}. Tomorrow: ${await titles(addDays(today, 1))}.`,
    now.length && `In their life now: ${oneLine(now.map((e) => `${e.title} [event ${e.id}, ${EFFECT[e.effect]}${e.end ? `, until ${short(e.end)}` : ""}]`).join("; "), 400)}.`,
    await morningAlert(store, sessions),
    sessions.program && HOLD,
    await unplanned(store),
    `Message ${message.id} recorded, pending. Before you finish, handle it with the save tool: "messages": [${message.id}] with what must be kept, or "nothing": [${message.id}] if there is nothing to keep.`,
    activities.length && `The watch recorded this, to file in the same save. ${HANDLE_RECORDED}\n${activities.slice(0, 3).map((m) => recorded(m, 1500)).join("\n")}${activities.length > 3 ? "\n- The rest: list pending" : ""}`,
  ]
    .filter(Boolean)
    .join("\n");
}
