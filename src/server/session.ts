import { type Block, blocks } from "./cards.ts";
import { type AgreedSession, agreedSessions, sessionNamed } from "./program.ts";
import { UserError } from "./schemas.ts";
import { type Planned, type Store, normal } from "./store.ts";
import { addDays, weekStart } from "./time.ts";

/** One session of the week: what the program says of it, and the day it takes this time. */
export interface WeekItem {
  title: string;
  type: string;
  /** From 1, in the program. Null for a session it does not hold. */
  number: number | null;
  agreed: Omit<AgreedSession, "content" | "exercises" | "aim"> | null;
  /** How many exercises or steps it has. */
  size: number;
  planned: Planned | null;
}
export interface Week {
  today: string;
  from: string;
  items: WeekItem[];
}

/** Every session of the program with its place in the week, then what was added to this one. */
export async function week(store: Store): Promise<Week> {
  const today = await store.today();
  const from = weekStart(today);
  const sessions = await agreedSessions(store);
  const left = (await store.planned(from, addDays(from, 6))).filter((p) => p.state !== "cancelled" && p.silence !== "unknown");
  const open = (p: Planned) => (p.state === "planned" ? 0 : 1);
  const items = sessions.flatMap(({ content: _content, exercises = [], aim: _aim, ...agreed }, i): WeekItem[] => {
    const own = left.filter((p) => normal(p.title) === normal(agreed.title)).sort((a, b) => open(a) - open(b));
    for (const p of own) left.splice(left.indexOf(p), 1);
    const base = { title: agreed.title, type: agreed.type ?? own[0]?.type ?? "", number: i + 1, agreed };
    return own.length ? own.map((planned) => ({ ...base, size: planned.exercises.length, planned })) : [{ ...base, size: exercises.length, planned: null }];
  });
  return { today, from, items: [...items, ...left.map((planned) => ({ title: planned.title, type: planned.type, number: null, agreed: null, size: planned.exercises.length, planned }))] };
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
