import { LANGUAGES } from "../../languages/index.ts";
import type { Store } from "../data/store.ts";
import { indexable, normal, undecided } from "../data/vocabulary.ts";
import { dayNumber } from "../time.ts";
import { week } from "../training/session.ts";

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

/** What an activity answers to: a moment, nothing, or something only the coach can tell. */
export type Answer = { moment: number } | "alone" | "unsure";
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
 */
export async function answerOf(store: Store, { day, kind }: Seen, { filled, twins }: { filled: Set<number>; twins: boolean }): Promise<Answer> {
  const labels = await store.labels();
  const families = new Map(labels.ofKind("activity").map((l) => [l.key, labels.parents(l, "activity").map((p) => p.name)]));
  const learnt = new Set((await store.db.all<{ key: string }>("SELECT DISTINCT l.key FROM seen w JOIN moment m ON m.id = w.moment JOIN label l ON l.id = m.type WHERE w.data->>'kind' = ? AND w.sorted", kind)).map((x) => x.key));
  const alike = (p: { type: string; title: string }) => learnt.has(normal(p.type)) || sameSport(p, kind, families);

  const { items } = await week(store, day);
  const told = (await store.entries(day, day)).filter((e) => e.kind === "activity" && !filled.has(e.id) && !items.some((p) => p.id === e.id)).map(({ id, type, title }) => ({ id, type, title, start: day, end: day }));
  const free = items.filter((p) => p.kind === "activity" && !filled.has(p.id) && !["cancelled", "missed", "paused"].includes(p.state));
  const sessions = free.filter((p) => !undecided(p) && alike(p));
  const open = [...sessions, ...told.filter(alike)];
  const found = [
    open.filter((p) => p.start === day && p.end === day),
    open.filter((p) => p.start !== p.end && p.start <= day && p.end >= day),
    // Nobody chose its day: another one of those the program leaves does too.
    sessions.filter((p) => p.laid && [...(p.agreed?.days ?? []), ...(p.agreed?.or_days ?? [])].includes(dayNumber(day))),
  ].find((some) => some.length) ?? [];
  if (found.length === 1 && !twins) return { moment: found[0]!.id };
  const thatDay = [...free, ...told].some((p) => p.start === day && p.end === day);
  return found.length || thatDay ? "unsure" : "alone";
}
