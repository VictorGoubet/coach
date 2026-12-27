import type { AgreedSession, Planned } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import { type Store, pausing } from "../data/store.ts";
import { normal, sessionNamed } from "../data/vocabulary.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";
import { possibleDays, takesPlace } from "./days.ts";
import { type Block, blocks } from "./cards.ts";
import { program } from "./program.ts";

/** One session of the week as it really goes: from the program, unless something else was planned. */
export interface WeekItem extends Omit<Planned, "id"> {
  /** Null while it only comes from the program: nothing was said of it this week. */
  id: number | null;
  /** From 1, in the program. Null for a session it does not hold. */
  number: number | null;
  agreed: Omit<AgreedSession, "content" | "exercises" | "aim"> | null;
  /** The day it has in the program, when this week it takes another one. */
  usual: string | null;
  /** Something to think of, that is no session. */
  note: boolean;
}
/** Further than that, the program may change before. */
const WEEKS_AHEAD = 4;

export interface Week {
  today: string;
  from: string;
  /** Nothing to compare the week with without one. */
  program: boolean;
  /** Not what the program says, whatever changed. */
  adjusted: boolean;
  items: WeekItem[];
}

/** The program laid over a week, with what was changed that week only, then what was added to it. */
export async function week(store: Store, from?: string): Promise<Week> {
  const today = await store.today();
  const monday = weekStart(from ?? today);
  const sunday = addDays(monday, 6);
  const agreed = await program(store);
  const events = await store.events();
  const applies = (start: string, end = start) => (!agreed?.from || end >= agreed.from) && (!agreed?.to || start <= agreed.to);
  // Free within the week: once told, it has the day it was done.
  const left = (await store.planned(monday, sunday)).filter((p) => p.kind !== "meal").map((p) => (p.told_on && p.start !== p.end && p.told_on >= monday && p.told_on <= sunday ? { ...p, start: p.told_on, end: p.told_on } : p));

  const items = (agreed?.sessions ?? []).flatMap(({ content = "", exercises = [], aim = null, ...session }, i): WeekItem[] => {
    let own = left.filter((p) => normal(p.instead_of ?? p.title) === normal(session.title));
    for (const p of own) left.splice(left.indexOf(p), 1);
    const usual = (session.days ?? []).map((n) => addDays(monday, n - 1));
    const live = own.filter((p) => p.state !== "cancelled");
    // Cancelled, then planned again: only the new one matters.
    if (live.length >= Math.max(1, usual.length)) own = live;
    const base = { number: i + 1, agreed: session, note: false };
    const kept = usual.filter((day) => !own.some((p) => p.start === day && p.end === day));
    const said = own.map((p): WeekItem => {
      const one = p.start === p.end;
      const instead = one && usual.includes(p.start) ? undefined : kept.shift();
      return { ...p, ...base, usual: one && !session.or_days?.includes(dayNumber(p.start)) ? (instead ?? null) : null };
    });
    const spans = usual.length ? kept.map((day) => [day, day] as const) : own.length ? [] : [[monday, sunday] as const];
    return [...said, ...spans.filter(([start, end]) => applies(start, end)).map(([start, end]): WeekItem => {
      const pause = pausing(events, { start, end });
      const item = { id: null, start, end, state: pause ? "paused" as const : end >= today ? "planned" as const : "unknown" as const };
      return {
        ...item, ...base, title: session.title, type: session.type ?? "", kind: "activity", time: null, content, exercises, aim, duration: session.duration ?? null,
        silence: session.optional ? "optional" : "done", entry_id: null, told_on: null, measures: [], why: pause?.title ?? "", adapted: false, usual: null, choices: [], chosen: null, instead_of: null,
      };
    })];
  });
  const all: WeekItem[] = [...items, ...left.map((p) => ({ ...p, number: null, agreed: null, usual: null, note: p.kind === "log" }))];
  return {
    today, from: monday, program: items.length > 0, items: all.filter(takesPlace),
    adjusted: all.some((x) => !x.note && (x.number === null ? takesPlace(x) : !takesPlace(x) || x.adapted || x.usual !== null || x.instead_of !== null)),
  };
}

/** The sessions of the program still as usual on these days, planned ahead or not: nobody moved, changed or cancelled them, or said why they hold. */
export async function usual(store: Store, from: string, to: string): Promise<WeekItem[]> {
  const found: WeekItem[] = [];
  for (let monday = weekStart(from), n = 0; monday <= to && n < WEEKS_AHEAD; monday = addDays(monday, 7), n++)
    found.push(...(await week(store, monday)).items.filter((x) => x.number !== null && x.state === "planned" && !x.why && !x.adapted && !x.usual && !x.instead_of && possibleDays(x).some((day) => day >= from && day <= to)));
  return found;
}

/** What the program expects from today to Sunday, and that nothing planned, moved or cancelled yet. */
export const unsaid = ({ today, items }: Week) => items.filter((x) => x.id === null && x.state === "planned" && x.silence === "done" && x.start === x.end && x.start >= today);

export interface SessionPage {
  title: string;
  type: string;
  today: string;
  agreed: AgreedSession | null;
  /** With a day, a session of the program that nobody planned stands there too. */
  planned: Planned | WeekItem | null;
  aim: string | null;
  duration: string | null;
  content: string;
  blocks: Block[];
}

/** A session to follow: as agreed in the program, or as it stands for one day. */
export async function sessionPage(store: Store, from: string, id: number, day?: string): Promise<SessionPage> {
  if (from !== "program" && from !== "planned") throw new UserError("Unknown kind. Use program or planned.");
  const sessions = await store.agreedSessions();
  const own = from === "program" && day ? (await week(store, day)).items.filter((x) => x.number === id) : [];
  const planned = from === "planned" ? ((await store.plannedById([id]))[0] ?? null) : (own.find((x) => x.start === day) ?? own[0] ?? null);
  const agreed = (from === "program" ? sessions[id - 1] : planned && sessionNamed(sessions, planned.title)) ?? null;
  const shown = planned ?? agreed;
  if (!shown) throw new UserError("This session does not exist.", 404);
  return {
    title: shown.title, type: shown.type ?? "", today: await store.today(), agreed, planned, aim: shown.aim ?? null, duration: shown.duration ?? null,
    content: shown.content ?? "", blocks: await blocks(store, shown.exercises ?? []),
  };
}
