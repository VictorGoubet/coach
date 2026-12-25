import type { Doc } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { addDays, diffDays } from "../time.ts";
import { PERIODS } from "./trends.ts";

/** Each period of the Stats screen: how long a history makes it worth a word, and after how many days that word is old. */
const WORTH: Record<(typeof PERIODS)[number], { history: number; old: number }> = {
  28: { history: 7, old: 7 }, 90: { history: 28, old: 14 }, 365: { history: 90, old: 30 }, 3650: { history: 365, old: 60 },
};

/** The period a text looks back on, from its dates. Without a start, all of it. */
function covers({ from, to, updated_at }: Doc): number {
  const days = from ? diffDays(from, to ?? updated_at.slice(0, 10)) + 1 : Infinity;
  return days <= 45 ? 28 : days <= 180 ? 90 : days <= 1000 ? 365 : 3650;
}

export interface LookBack {
  days: number;
  from: string | null;
  doc: Doc | null;
  /** There is something to tell, and nothing recent says it. */
  due: boolean;
}

/** What the coach wrote on each period, for the Stats screen. */
export async function lookBacks(store: Store): Promise<LookBack[]> {
  const today = await store.today();
  const written = (await store.documents({ activeOnly: true })).filter((d) => d.kind.toLowerCase() === "look_back");
  const { first } = (await store.db.get<{ first: string | null }>("SELECT min(day) AS first FROM entry WHERE person_id = ? AND replaced_by IS NULL", store.personId))!;
  const history = first === null ? 0 : diffDays(first, today);
  return PERIODS.map((days) => {
    const doc = written.findLast((d) => covers(d) === days) ?? null;
    const { history: enough, old } = WORTH[days];
    return { days, from: days === PERIODS.at(-1) ? null : addDays(today, 1 - days), doc, due: history >= enough && (!doc || diffDays(doc.updated_at.slice(0, 10), today) >= old) };
  });
}
