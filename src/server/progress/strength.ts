import type { Store } from "../data/store.ts";
import { allDone } from "../training/cards.ts";
import { addDays } from "../time.ts";
import { LIFTS, type Lift } from "./norms.ts";

/** Strength is what was lifted lately, not years ago. */
const DAYS = 90;
/** Beyond, repetitions say little of a maximum. */
export const MOST_REPS = 12;

/** The most they could lift once, from several repetitions: Epley, 1985. */
export const oneRep = (load: number, reps: number | null) => (reps === null || reps <= 1 ? load : load * (1 + reps / 30));

/** What the lift moves in all, or null when the load says nothing sure. */
function moved({ hands, body }: Lift, load: number | null, perHand: boolean, weight: number): number | null {
  if (body) return weight + (load ?? 0);
  if (load === null || (hands === 1 && perHand)) return null;
  return hands === 2 && !perHand ? load / 2 : load;
}

/** Pushing, pulling and legs, each by its best lift, as times their own weight on a bench press. Null when nothing comparable was lifted lately. */
export async function strengthOf(store: Store, weight: number, sex: "female" | "male"): Promise<number | null> {
  const since = addDays(await store.today(), -DAYS);
  const best = new Map<Lift["part"], number>();
  for (const { picture, per_hand, sets } of await allDone(store)) {
    const lift = LIFTS[picture ?? ""];
    if (!lift) continue;
    for (const { day, load, reps, guessed } of sets) {
      if (guessed || day < since || (reps ?? 1) > MOST_REPS || (load === null && reps === null)) continue;
      const kilos = moved(lift, load, per_hand === true, weight);
      if (kilos !== null) best.set(lift.part, Math.max(best.get(lift.part) ?? 0, oneRep(kilos, reps) / lift.bench[sex] / weight));
    }
  }
  return best.size ? [...best.values()].reduce((a, x) => a + x, 0) / best.size : null;
}
