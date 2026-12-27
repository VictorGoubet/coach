import type { Store, Told } from "../data/store.ts";
import { watchKey } from "../data/vocabulary.ts";
import { addDays, diffDays } from "../time.ts";
import { type Step, known } from "../training/cards.ts";
import { FIGURES, ends, optionsOf, same, topLoad } from "../training/names.ts";
import { describeEnergy, energyOf } from "./energy.ts";

const WEEKS = 4;
const round = (v: number) => Math.round(v * 2) / 2;
const listed = (sets: Map<string, number>) => [...sets].sort((a, b) => b[1] - a[1]).map(([muscle, n]) => `${muscle} ${round(n)}`).join(", ");

/** What `knowledge/` compares with the person's figures, worked out here so that the coach never counts. */
export async function signals(store: Store): Promise<string[]> {
  const today = await store.today();
  const measures = await store.measures();
  const found: string[] = [];

  const muscles = measures.filter((m) => m.subject !== null && watchKey(m) === FIGURES.muscle.key);
  const sets: { muscle: string; done: Told[] }[] = [];
  for (const m of muscles) sets.push({ muscle: m.subject!, done: (await store.figures(m.id, addDays(today, 1 - 7 * WEEKS))).filter((r) => !r.planned) });
  const worked = sets.filter((x) => x.done.length);
  if (worked.length) {
    const all = worked.flatMap((x) => x.done);
    const first = all.map((r) => r.day).sort()[0]!;
    const weeks = Math.min(WEEKS, Math.max(1, Math.ceil((diffDays(first, today) + 1) / 7)));
    found.push(`Sets done per muscle and week, over ${weeks} week${weeks > 1 ? "s" : ""}, ${all.some((r) => r.guessed) ? "partly from the watch" : "from what they told"}, only in the sessions whose exercises were noted, so too low when some were not: ${listed(new Map(worked.map((x) => [x.muscle, x.done.reduce((sum, r) => sum + r.value, 0) / weeks])))}.`);
  }

  const sessions = await store.agreedSessions();
  const step = sessions.some((s) => s.exercises?.length) ? await known(store) : null;
  const planned = new Map<string, number>();
  const ready = new Map<string, Step>();
  const above = new Map<string, Step>();
  let unknown = 0;
  for (const s of sessions.filter((x) => !x.optional))
    for (const e of step ? (s.exercises ?? []) : []) {
      const options = optionsOf(e).map(step!);
      const share = (e.pick ?? 1) / options.length;
      for (const o of options) {
        if (o.sets === undefined || o.unit === "km" || o.unit === "min") continue;
        const [low, high] = ends(o.sets);
        const sets = ((low + high) / 2) * share * (s.times ?? Math.max(1, s.days?.length ?? 1));
        if (!o.muscles.length) unknown += sets;
        // The first muscle takes the whole set, those that help take half.
        o.muscles.forEach((m, i) => planned.set(m, (planned.get(m) ?? 0) + (i ? sets / 2 : sets)));
        const { last, load, reps } = o;
        // Their heaviest sets say nothing of the lighter ones.
        if (load !== undefined && ends(load)[1] < ends(topLoad(s.exercises!.flatMap(optionsOf).filter((x) => same(x.name, o.name)))!)[1]) continue;
        if (last && !last.guessed && last.load && load !== undefined && last.load > ends(load)[1]) above.set(o.name, o);
        else if (last && !last.guessed && last.load && last.reps && load !== undefined && reps !== undefined && last.load >= ends(load)[0] && last.reps >= ends(reps)[1] && (last.sets ?? low) >= low) ready.set(o.name, o);
      }
    }
  if (planned.size) found.push(`Sets the program gives per muscle and week: ${listed(planned)}${unknown ? `; ${round(unknown)} of exercises whose muscle is unknown` : ""}. Helping muscles count for half.`);
  if (above.size) found.push(`Lifted more than the program says, so suggest to update it: ${[...above.values()].map((o) => `${o.name} (${o.last!.load} kg on ${o.last!.day}, ${ends(o.load!).filter((x, i, all) => all.indexOf(x) === i).join(" to ")} in the program)`).join(", ")}.`);
  if (ready.size) found.push(`At the top of their repetitions last time, so ready for the smallest step up: ${[...ready.values()].map((o) => `${o.name} (${o.last!.reps} at ${o.last!.load} kg on ${o.last!.day})`).join(", ")}.`);

  const longest = new Map<string, { day: string; value: number; unit: string }>();
  for (const m of measures.filter((x) => watchKey(x) === "distance"))
    for (const { type, day, value, planned } of await store.figures(m.id, addDays(today, -29)))
      if (type !== null && !planned && value > (longest.get(type)?.value ?? 0)) longest.set(type, { day, value, unit: m.unit });
  if (longest.size) found.push(`Longest in the last 30 days: ${[...longest].sort(([x], [y]) => x.localeCompare(y)).map(([type, r]) => `${type} ${round(r.value * 5) / 5} ${r.unit} (${r.day})`).join(", ")}.`);
  const burned = await energyOf(store, measures);
  if (burned) found.push(describeEnergy(burned));
  return found;
}
