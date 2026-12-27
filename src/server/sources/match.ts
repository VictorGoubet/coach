import { LANGUAGES } from "../../languages/index.ts";
import type { Planned } from "../data/model.ts";
import type { Store } from "../data/store.ts";
import { indexable, normal, undecided } from "../data/vocabulary.ts";
import { dayNumber, weekStart } from "../time.ts";
import { type WeekItem, week } from "../training/session.ts";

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

/** Its type says what a session is, and what that type is part of. Its title only does when the type names no sport. */
const sameSport = (p: { type: string; title: string }, kind: string, families: Map<string, string[]>) => {
  const types = [p.type, ...(families.get(normal(p.type)) ?? [])];
  return types.some((t) => names(t, kind)) || (!types.some(isSport) && names(p.title, kind));
};

/** What an activity answers to: a moment, a session of the program nobody planned, nothing, or something only the coach can tell. */
export type Answer = { moment: number } | { session: WeekItem } | "alone" | "unsure";
interface Seen {
  day: string;
  kind: string;
}

/**
 * The only session of its sport it can be, that day before a day still open, when no watch filled it yet.
 *
 * Args:
 *   filled: the moments a watch already gave something to.
 *   twins: others of the same sport came with it, for the same day.
 *   recent: the program is laid over the week for what nobody planned.
 */
export async function answerOf(store: Store, { day, kind }: Seen, { filled, twins, recent }: { filled: Set<number>; twins: boolean; recent: boolean }): Promise<Answer> {
  const labels = await store.labels();
  const families = new Map(labels.ofKind("activity").map((l) => [l.key, labels.parents(l, "activity").map((p) => p.name)]));
  const learnt = new Set((await store.db.all<{ key: string }>("SELECT DISTINCT l.key FROM seen w JOIN moment m ON m.id = w.moment JOIN label l ON l.id = m.type WHERE w.data->>'kind' = ? AND w.sorted", kind)).map((x) => x.key));
  const alike = (p: { type: string; title: string }) => learnt.has(normal(p.type)) || sameSport(p, kind, families);

  const items: (Planned | WeekItem)[] = recent ? (await week(store, weekStart(day))).items : await store.planned(day, day);
  const told = (await store.entries(day, day)).filter((e) => e.kind === "activity" && e.planned_id === null && !filled.has(e.id)).map(({ id, type, title }) => ({ id, type, title, start: day, end: day }));
  const free = items.filter((p) => p.kind === "activity" && !(p.id !== null && filled.has(p.id)) && !["cancelled", "not_done", "paused"].includes(p.state));
  const open = [...free.filter((p) => !undecided(p)), ...told].filter(alike);
  const usual = (p: (typeof open)[number]) => ("agreed" in p ? [...(p.agreed?.days ?? []), ...(p.agreed?.or_days ?? [])] : []);
  const found = [
    open.filter((p) => p.start === day && p.end === day),
    open.filter((p) => p.start !== p.end && p.start <= day && p.end >= day),
    open.filter((p) => p.id === null && usual(p).includes(dayNumber(day))),
  ].find((some) => some.length) ?? [];
  if (found.length === 1 && !twins) return found[0]!.id === null ? { session: found[0] as WeekItem } : { moment: found[0]!.id };
  const thatDay = [...free.filter((p) => p.id !== null), ...told].some((p) => p.start === day && p.end === day);
  return found.length || thatDay ? "unsure" : "alone";
}
