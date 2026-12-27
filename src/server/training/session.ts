import type { AgreedSession, Planned } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { sessionNamed } from "../data/vocabulary.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";
import { type Block, blocks } from "./cards.ts";
import { possibleDays, takesPlace } from "./days.ts";

/** One session of the week as it really goes. */
export interface WeekItem extends Planned {
  /** The session of the program it is, or takes the place of. */
  agreed: Omit<AgreedSession, "content" | "exercises" | "aim"> | null;
  /** Something to think of, that is no session. */
  note: boolean;
}

export interface Week {
  today: string;
  from: string;
  /** Nothing to compare the week with without one. */
  program: boolean;
  /** Not what the program says, whatever changed. */
  adjusted: boolean;
  items: WeekItem[];
}

/** The sessions of a week, each next to the one of the program it is. */
export async function week(store: Store, from?: string): Promise<Week> {
  const today = await store.today();
  const monday = weekStart(from ?? today);
  const sunday = addDays(monday, 6);
  const sessions = await store.agreedSessions();
  const all = (await store.planned(monday, sunday)).filter((p) => p.kind !== "meal").map((p): WeekItem => {
    const found = sessionNamed(sessions, p.instead_of ?? p.title);
    const { content: _content, exercises: _exercises, aim: _aim, ...agreed } = found ?? { title: "" };
    // Free within the week: once told, it has the day it was done.
    const day = p.start !== p.end && p.told_on && p.told_on >= monday && p.told_on <= sunday ? { start: p.told_on, end: p.told_on } : {};
    return { ...p, ...day, agreed: found ? agreed : null, note: p.kind === "log" };
  });
  return { today, from: monday, program: all.some((x) => x.agreed), items: all.filter(takesPlace), adjusted: all.some((x) => !x.note && changed(x)) };
}

/** On a day the program does not leave to choose from. */
const moved = ({ start, end, agreed }: WeekItem) => start === end && Boolean(agreed?.days) && ![...agreed!.days!, ...(agreed!.or_days ?? [])].includes(dayNumber(start));
const changed = (x: WeekItem) => (x.agreed ? !takesPlace(x) || x.adapted || moved(x) || x.instead_of !== null : takesPlace(x));

/** The sessions of this week and the next that are still as usual on these days: nobody moved, changed or cancelled them, or said why they hold. */
export async function usual(store: Store, from: string, to: string): Promise<WeekItem[]> {
  const today = await store.today();
  const items = [...(await week(store)).items, ...(await week(store, addDays(today, 7))).items];
  return items.filter((x) => x.agreed && x.state === "planned" && !x.why && !changed(x) && possibleDays(x).some((day) => day >= from && day <= to));
}

export interface SessionPage {
  title: string;
  type: string;
  today: string;
  agreed: AgreedSession | null;
  planned: Planned | null;
  aim: string | null;
  duration: string | null;
  content: string;
  blocks: Block[];
}

/** A session to follow: as agreed in the program, by its place in it, or as it stands for one day. */
export async function sessionPage(store: Store, from: string, id: number): Promise<SessionPage> {
  if (from !== "program" && from !== "planned") throw new UserError("Unknown kind. Use program or planned.");
  const sessions = await store.agreedSessions();
  const planned = from === "planned" ? ((await store.plannedById([id]))[0] ?? null) : null;
  const agreed = (from === "program" ? sessions[id - 1] : planned && sessionNamed(sessions, planned.title)) ?? null;
  const shown = planned ?? agreed;
  if (!shown) throw new UserError("This session does not exist.", 404);
  return {
    title: shown.title, type: shown.type ?? "", today: await store.today(), agreed, planned, aim: shown.aim ?? null, duration: shown.duration ?? null,
    content: shown.content ?? "", blocks: await blocks(store, shown.exercises ?? []),
  };
}
