import { type Block, blocks } from "./cards.ts";
import { type AgreedSession, agreedSessions, program, sessionNamed } from "./program.ts";
import { UserError } from "./schemas.ts";
import { type Planned, type Store, normal, pausing } from "./store.ts";
import { addDays, diffDays, weekStart } from "./time.ts";

/** One session of the week as it really goes: from the program, unless something was planned, moved or cancelled. */
export interface WeekItem extends Omit<Planned, "id"> {
  /** Null while it only comes from the program: nothing was said of it this week. */
  id: number | null;
  /** From 1, in the program. Null for a session it does not hold. */
  number: number | null;
  agreed: Omit<AgreedSession, "content" | "exercises" | "aim"> | null;
  /** The day it has in the program, when this week it takes another one. */
  usual: string | null;
  /** Still to do, and not set for today: it could be done today. */
  open: boolean;
}
export interface Week {
  today: string;
  from: string;
  /** Nothing to compare the week with without one. */
  program: boolean;
  items: WeekItem[];
}

const dayNumber = (day: string) => diffDays(weekStart(day), day) + 1;

/** The program laid over a week, with what was changed that week only, then what was added to it. */
export async function week(store: Store, from?: string): Promise<Week> {
  const today = await store.today();
  const monday = weekStart(from ?? today);
  const sunday = addDays(monday, 6);
  const agreed = await program(store);
  const events = await store.events();
  const applies = (start: string, end = start) => (!agreed?.from || end >= agreed.from) && (!agreed?.to || start <= agreed.to);
  const left = (await store.planned(monday, sunday)).filter((p) => p.silence !== "unknown");
  const open = ({ id, state, start, end }: Pick<WeekItem, "id" | "state" | "start" | "end">) => (state === "planned" || (id === null && state === "unknown")) && !(start === today && end === today);

  const items = (agreed?.sessions ?? []).flatMap(({ content = "", exercises = [], aim = null, ...session }, i): WeekItem[] => {
    let own = left.filter((p) => normal(p.title) === normal(session.title));
    for (const p of own) left.splice(left.indexOf(p), 1);
    const usual = (session.days ?? []).map((n) => addDays(monday, n - 1));
    const live = own.filter((p) => p.state !== "cancelled");
    // Cancelled, then planned again: only the new one matters.
    if (live.length >= Math.max(1, usual.length)) own = live;
    const base = { number: i + 1, agreed: session };
    const kept = usual.filter((day) => !own.some((p) => p.start === day && p.end === day));
    const said = own.map((p): WeekItem => {
      const one = p.start === p.end;
      const instead = one && usual.includes(p.start) ? undefined : kept.shift();
      return { ...p, ...base, usual: one && !session.or_days?.includes(dayNumber(p.start)) ? (instead ?? null) : null, open: open(p) };
    });
    const spans = usual.length ? kept.map((day) => [day, day] as const) : own.length ? [] : [[monday, sunday] as const];
    return [...said, ...spans.filter(([start, end]) => applies(start, end)).map(([start, end]): WeekItem => {
      const pause = pausing(events, { start, end });
      const item = { id: null, start, end, state: pause ? "paused" as const : end >= today ? "planned" as const : "unknown" as const };
      return {
        ...item, ...base, title: session.title, type: session.type ?? "", time: null, content, exercises, aim, duration: session.duration ?? null,
        silence: session.optional ? "optional" : "done", told: false, measures: [], why: pause?.title ?? "", adapted: false, usual: null, open: open(item),
      };
    })];
  });
  return { today, from: monday, program: items.length > 0, items: [...items, ...left.filter((p) => p.state !== "cancelled" || p.why).map((p) => ({ ...p, number: null, agreed: null, usual: null, open: open(p) }))] };
}

/** What the program expects from today to Sunday, and that nothing planned, moved or cancelled yet. */
export const unsaid = ({ today, items }: Week) => items.filter((x) => x.id === null && x.state === "planned" && x.silence === "done" && x.start === x.end && x.start >= today);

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

/** A session to follow: as agreed in the program, or as it stands for one day. */
export async function sessionPage(store: Store, from: string, id: number): Promise<SessionPage> {
  if (from !== "program" && from !== "planned") throw new UserError("Unknown kind. Use program or planned.");
  const sessions = await agreedSessions(store);
  const planned = from === "planned" ? ((await store.plannedById([id]))[0] ?? null) : null;
  const agreed = (from === "program" ? sessions[id - 1] : planned && sessionNamed(sessions, planned.title)) ?? null;
  const shown = planned ?? agreed;
  if (!shown) throw new UserError("This session does not exist.", 404);
  return {
    title: shown.title, type: shown.type ?? "", today: await store.today(), agreed, planned, aim: agreed?.aim ?? null, duration: agreed?.duration ?? null,
    content: shown.content ?? "", blocks: await blocks(store, shown.exercises ?? []),
  };
}
