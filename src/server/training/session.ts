import type { Agreed, Planned } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { normal } from "../data/vocabulary.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";
import { type Block, blocks } from "./cards.ts";
import { possibleDays, takesPlace } from "./days.ts";

export interface Week {
  today: string;
  from: string;
  /** Nothing to compare the week with without one. */
  program: boolean;
  /** Not what the program says, whatever changed. */
  adjusted: boolean;
  items: Planned[];
}

/** What there is in a week, sessions and things to think of, as it really goes. */
export async function week(store: Store, from?: string): Promise<Week> {
  const today = await store.today();
  const monday = weekStart(from ?? today);
  const sunday = addDays(monday, 6);
  // Free within the week: once done, it has its day.
  const placed = (p: Planned): Planned => (p.start !== p.end && p.done_on && p.done_on >= monday && p.done_on <= sunday ? { ...p, start: p.done_on, end: p.done_on } : p);
  const all = (await store.planned(monday, sunday)).filter((p) => p.kind !== "meal").map(placed);
  return { today, from: monday, program: all.some((x) => x.agreed), items: all.filter(takesPlace), adjusted: all.some((x) => x.kind === "activity" && changed(x)) };
}

/** On a day the program does not leave to choose from. */
const moved = ({ start, end, agreed }: Planned) => start === end && Boolean(agreed?.days) && ![...agreed!.days!, ...(agreed!.or_days ?? [])].includes(dayNumber(start));
/** Under another name than the one of the program. */
export const replaces = ({ agreed, title }: Pick<Planned, "agreed" | "title">) => agreed !== null && normal(agreed.title) !== normal(title);
const changed = (x: Planned) => (x.agreed ? !takesPlace(x) || x.adapted || moved(x) || replaces(x) : takesPlace(x));

/** The sessions of this week and the next that are still as usual on these days: nobody moved, changed or cancelled them, or said why they hold. */
export async function usual(store: Store, from: string, to: string): Promise<Planned[]> {
  const today = await store.today();
  const items = [...(await week(store)).items, ...(await week(store, addDays(today, 7))).items];
  return items.filter((x) => x.agreed && x.state === "planned" && !x.why && !changed(x) && possibleDays(x).some((day) => day >= from && day <= to));
}

/** A session to follow, as it stands for one day or as agreed in the program. */
export interface SessionPage {
  title: string;
  type: string;
  today: string;
  agreed: Agreed | null;
  planned: Planned | null;
  aim: string | null;
  duration: string | null;
  content: string;
  blocks: Block[];
}

/** The one of the program with this number, or what one day holds. */
export async function sessionPage(store: Store, of: number | Planned): Promise<SessionPage> {
  const planned = typeof of === "number" ? null : of;
  const agreed = typeof of === "number" ? (await store.agreedSessions()).find((s) => s.id === of) : undefined;
  const shown = planned ?? agreed;
  if (!shown) throw new UserError("This session is no longer in the program.", 404);
  return {
    title: shown.title, type: shown.type ?? "", today: await store.today(), agreed: planned ? planned.agreed : agreed!, planned, aim: shown.aim ?? null, duration: shown.duration ?? null,
    content: shown.content ?? "", blocks: await blocks(store, shown.exercises ?? []),
  };
}
