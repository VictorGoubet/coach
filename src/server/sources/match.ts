import { LANGUAGES } from "../../languages/index.ts";
import type { Store } from "../data/store.ts";
import { indexable, normal, undecided } from "../data/vocabulary.ts";
import { savePlanned } from "../memory/planned.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";
import { type WeekItem, week } from "../training/session.ts";

/** The days a source may still be bringing in. */
const DAYS = 7;

const wordsOf = (text: string) => indexable(text).split(" ").filter((w) => w.length > 2);
/** "run" and "running" are the same word. */
const alike = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
const within = (few: string[], many: string[]) => few.length > 0 && few.every((a) => many.some((b) => alike(a, b)));

/** What a kind of activity is called in every language, with its family: "trail running" is also "running", "vélo de route" also "vélo". */
function namesOf(kind: string): string[] {
  const family = kind.split("_").at(-1)!;
  const names = [kind, family].flatMap((k) => [k.replaceAll("_", " "), ...Object.values(LANGUAGES).flatMap((l) => l.watch.subjects[k] ?? [])]);
  return [...names, ...names.map((n) => n.split(/ (?=\S{1,3} )/)[0]!)];
}
const names = (text: string, kind: string) => namesOf(kind).some((n) => within(wordsOf(n), wordsOf(text)) || within(wordsOf(text), wordsOf(n)));
let kinds: string[] | undefined;
const isSport = (text: string) => (kinds ??= [...new Set(Object.values(LANGUAGES).flatMap((l) => Object.keys(l.watch.subjects)))]).some((k) => names(text, k));

/** Its type says what a session is. Its title only does when the type names no sport. */
const sameSport = (p: Pick<WeekItem, "type" | "title">, kind: string, learnt: Set<string>) =>
  learnt.has(normal(p.type)) || (p.type && isSport(p.type) ? names(p.type, kind) : names(p.title, kind));

interface Waiting {
  id: number;
  day: string;
  kind: string;
}

/**
 * Ticks the planned session an activity was, without waiting for the coach, when only one can be it: same day, same sport.
 * The coach still says what the activity was, and can undo the link.
 */
export async function matchActivities(store: Store): Promise<void> {
  await store.write(async () => {
    const { db } = store;
    const waiting = await db.all<Waiting>(
      `SELECT e.id, e.day, e.data->>'kind' AS kind FROM entry e WHERE e.person_id = ? AND e.auto IN ('waiting', 'activity') AND e.planned_id IS NULL AND e.replaced_by IS NULL AND e.day >= ?
         AND EXISTS (SELECT 1 FROM message_link l JOIN message m ON m.id = l.message_id WHERE l.kind = 'entry' AND l.ref = e.id AND m.state = 'pending') ORDER BY e.day, e.time, e.id`,
      store.personId, addDays(await store.today(), 1 - DAYS),
    );
    for (const [day, activities] of Map.groupBy(waiting, (a) => a.day)) {
      const { items } = await week(store, weekStart(day));
      const free = items.filter((p) => p.entry_id === null && !undecided(p) && !["cancelled", "not_done", "paused"].includes(p.state));
      for (const a of activities) {
        // What the coach called this kind of activity before.
        const learnt = new Set((await db.all<{ type: string }>("SELECT DISTINCT n.type FROM entry o JOIN entry n ON n.id = o.replaced_by WHERE o.person_id = ? AND o.data->>'kind' = ?", store.personId, a.kind)).map((x) => normal(x.type)));
        const same = free.filter((p) => sameSport(p, a.kind, learnt));
        const those = [
          same.filter((p) => p.start === day && p.end === day),
          same.filter((p) => p.start !== p.end && p.start <= day && p.end >= day),
          same.filter((p) => p.id === null && [...(p.agreed?.days ?? []), ...(p.agreed?.or_days ?? [])].includes(dayNumber(day))),
        ].find((found) => found.length);
        // Two of the same sport that day, planned or done: the coach asks which is which.
        if (those?.length !== 1 || activities.filter((x) => x !== a && same.length && x.kind === a.kind).length) continue;
        const p = those[0]!;
        const id = p.id ?? (await savePlanned(store, { title: p.title, type: p.type || p.title, silence: p.silence, start: p.start === p.end ? day : p.start, end: p.start === p.end ? day : p.end }));
        await db.all("UPDATE entry SET planned_id = ?, auto = 'activity' WHERE id = ?", id, a.id);
        free.splice(free.indexOf(p), 1);
      }
    }
  });
}
