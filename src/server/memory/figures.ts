import type { Label } from "../data/labels.ts";
import type { Trust } from "../data/moments.ts";
import { UserError } from "../data/schemas.ts";
import { FIGURES } from "../training/names.ts";
import type { Amount, Detail } from "./grammar.ts";
import { type Write, add, erase, put, set } from "./history.ts";
import { exercise, known, measure, own, thing } from "./names.ts";

/** What a figure belongs to: a moment, a day of it, a session of the program, or what one of something is worth. */
export interface Owner {
  moment?: number;
  routine?: number;
  day?: string | null;
  of?: number | null;
}
interface Value {
  id: number;
  measure: number;
  of: number | null;
  part: number | null;
  value: number;
  low: number | null;
  high: number | null;
  trust: Trust;
}
/** The words a dose is written with. The repetitions are those of one set. */
const DOSE: Record<string, string> = { sets: FIGURES.sets.key, load: FIGURES.load.key };

const where = ({ moment, routine, of }: Owner) => `v.moment IS NOT DISTINCT FROM ${moment ?? null}::int AND v.routine IS NOT DISTINCT FROM ${routine ?? null}::int AND v.of IS NOT DISTINCT FROM ${of ?? null}::int`;
const kindOf = (trust: Trust) => (trust === "planned" ? "v.trust = 'planned'" : "v.trust <> 'planned'");
const middle = (a: Amount): Pick<Value, "value" | "low" | "high"> => (typeof a === "number" ? { value: a, low: null, high: null } : { value: (a[0] + a[1]) / 2, low: a[0], high: a[1] });

/** One figure takes the place of the one before, whoever gave it. Null takes it away. */
async function putOne(w: Write, owner: Owner, of: Label, amount: Amount | null, trust: Trust, part: number | null = null): Promise<void> {
  if (part === null) await w.db.all(`DELETE FROM value v WHERE ${where(owner)} AND v.measure = ? AND v.day IS NOT DISTINCT FROM ? AND ${kindOf(trust)}`, of.id, owner.day ?? null);
  if (amount !== null) await put(w, "value", { measure: of.id, moment: owner.moment ?? null, routine: owner.routine ?? null, of: owner.of ?? null, day: owner.day ?? null, part, ...middle(amount), trust: trust === "told" && typeof amount !== "number" ? "estimated" : trust });
}
export async function putFigures(w: Write, owner: Owner, figures: Record<string, Amount | null>, trust: Trust): Promise<void> {
  for (const [name, amount] of Object.entries(figures)) await putOne(w, owner, await measure(w, name), amount, trust);
}

const valuesOf = (w: Write, moment: number, of: number): Promise<Value[]> => w.db.all<Value>("SELECT id, measure, of, part, value, low, high, trust FROM value WHERE moment = ? AND of = ? AND trust <> 'planned' ORDER BY id", moment, of);

/** What was counted for one thing counts for another: where both had a figure they make one. */
async function move(w: Write, moment: number, from: Label, to: Label): Promise<void> {
  if (from.id === to.id) return;
  const [there, labels] = [await valuesOf(w, moment, to.id), await known(w)];
  for (const v of await valuesOf(w, moment, from.id)) {
    const twin = v.part === null ? there.find((x) => x.measure === v.measure && x.part === null) : undefined;
    if (twin) {
      await w.db.all("UPDATE value SET value = ?, trust = 'told' WHERE id = ?", labels.get(v.measure).daily === "sum" ? twin.value + v.value : Math.max(twin.value, v.value), twin.id);
      await w.db.all("DELETE FROM value WHERE id = ?", v.id);
    } else await w.db.all("UPDATE value SET of = ?, trust = CASE WHEN trust = 'guessed' THEN 'told' ELSE trust END WHERE id = ?", to.id, v.id);
  }
}

/** What one exercise, dish or part of the body gave. A list replaces all that was known of it. */
export async function putDetail(w: Write, { moment, day = null }: { moment: number; day?: string | null }, name: string, detail: Detail | Detail[] | null, usual: "exercise" | "dish" | "place"): Promise<Label> {
  const all = detail === null ? [] : [detail].flat();
  const gear = all.find((d) => d.gear)?.gear;
  const lifted = all.some((d) => "sets" in d || "reps" in d || "load" in d || d.gear);
  const base = await thing(w, name, lifted ? "exercise" : usual);
  const of = gear && base.kind === "exercise" ? await exercise(w, base.name, gear) : base;
  if (of !== base) await move(w, moment, base, of);
  const nothing = async (name: string, kind: string): Promise<never> => {
    const there = await w.db.all<{ name: string }>("SELECT DISTINCT l.name FROM value v JOIN label l ON l.id = v.of WHERE v.moment = ? AND v.trust <> 'planned' AND l.kind = ?", moment, kind);
    throw new UserError(`Nothing is noted under "${name}" there. There are: ${there.map((x) => x.name).join(", ") || "none"}.`);
  };
  // Confirmed as it is, or taken away: it has to be there.
  if (all.every((d) => !Object.keys(d).length) && !(await valuesOf(w, moment, of.id)).length) await nothing(name, of.kind);
  if (detail === null) {
    await w.db.all("DELETE FROM value WHERE moment = ? AND of = ? AND trust <> 'planned'", moment, of.id);
    return of;
  }
  const from = all.find((d) => d.instead_of)?.instead_of;
  if (from) {
    const was = await thing(w, from, usual);
    if (!(await valuesOf(w, moment, was.id)).length) await nothing(from, was.kind);
    await move(w, moment, was, of);
  }
  if (Array.isArray(detail)) await w.db.all("DELETE FROM value WHERE moment = ? AND of = ? AND trust <> 'planned' AND day IS NOT DISTINCT FROM ?", moment, of.id, day);
  for (const [i, { gear: _gear, instead_of: _from, reps, ...given }] of all.entries()) {
    const part = Array.isArray(detail) ? i + 1 : null;
    // Each line of a list is a set, unless it says how many.
    const figures = part !== null && of.kind === "exercise" && !("sets" in given) && (reps !== undefined || "load" in given) ? { sets: 1, ...given } : given;
    const owner = { moment, day, of: of.id };
    for (const [key, amount] of Object.entries(figures) as [string, Amount][]) await putOne(w, owner, await measure(w, DOSE[key] ?? key), amount, "told", part);
    if (typeof reps === "number" || Array.isArray(reps)) {
      const sets = (await own(w, "measure", FIGURES.sets.key)).id;
      const times = (await valuesOf(w, moment, of.id)).find((v) => v.measure === sets && v.part === part)?.value ?? 1;
      await putOne(w, owner, await own(w, "measure", FIGURES.reps.key), typeof reps === "number" ? reps * times : [reps[0] * times, reps[1] * times], "told", part);
    }
  }
  await w.db.all("UPDATE value SET trust = 'told' WHERE moment = ? AND of = ? AND trust = 'guessed'", moment, of.id);
  return of;
}

const round = (n: number) => Math.round(n * 10) / 10;
type Sum = Pick<Value, "value" | "trust"> & { low: number; high: number };
/** What the dishes of a meal are worth together. */
export async function dishesOf(w: Write, moment: number): Promise<Map<number, Sum>> {
  const portions = (await own(w, "measure", "portions")).id;
  const sums = new Map<number, Sum>();
  for (const v of await w.db.all<Value>("SELECT v.id, v.measure, v.of, v.part, v.value, v.low, v.high, v.trust FROM value v JOIN label d ON d.id = v.of AND d.kind = 'dish' WHERE v.moment = ? AND v.trust <> 'planned' AND v.measure <> ? ORDER BY v.id", moment, portions)) {
    const sum = sums.get(v.measure) ?? { value: 0, low: 0, high: 0, trust: "told" };
    sums.set(v.measure, { value: round(sum.value + v.value), low: round(sum.low + (v.low ?? v.value)), high: round(sum.high + (v.high ?? v.value)), trust: v.trust === "estimated" ? "estimated" : sum.trust });
  }
  return sums;
}

/** So much of a dish: what its card says of one portion, unless they gave the figure. It stays as it is when the card changes. */
export async function putDish(w: Write, moment: number, name: string, given: Detail | Detail[] | null): Promise<void> {
  if (given === null) return void (await putDetail(w, { moment }, name, null, "dish"));
  if (Array.isArray(given)) throw new UserError(`"${name}": say how many \`portions\` they had, in one go.`);
  const { portions: said, ...figures } = given as Record<string, Amount>;
  const labels = await known(w);
  const dish = labels.find("dish", name);
  const had = dish && (await valuesOf(w, moment, dish.id)).find((v) => labels.get(v.measure).code === "portions");
  const portions: Amount = said ?? (had ? (had.low === null || had.high === null ? had.value : [had.low, had.high]) : 1);
  const worth = dish ? await w.db.all<Value>("SELECT id, measure, of, part, value, low, high, trust FROM value WHERE of = ? AND num_nonnulls(moment, routine, day) = 0 ORDER BY id", dish.id) : [];
  if (!dish && !Object.keys(figures).length)
    throw new UserError(`No dish is called "${name}". There are: ${labels.ofKind("dish").map((d) => d.name).join(", ") || "none"}. Give what it was worth, { "calories": [low, high] }, or declare it in \`labels\`, in the same save.`);
  const { id } = await putDetail(w, { moment }, name, { ...figures, portions }, "dish");
  const told = new Set((await valuesOf(w, moment, id)).filter((v) => Object.keys(figures).length && v.trust !== "estimated").map((v) => v.measure));
  for (const name of Object.keys(figures)) told.add((await measure(w, name)).id);
  const [low, high] = typeof portions === "number" ? [portions, portions] : portions;
  for (const v of worth)
    if (!told.has(v.measure)) await putOne(w, { moment, of: id }, (await known(w)).get(v.measure), [round((v.low ?? v.value) * low), round((v.high ?? v.value) * high)], "estimated");
}

/** A meal is worth the sum of its dishes, unless they gave a figure for all of it. */
export async function addUp(w: Write, moment: number, before: Map<number, Sum>): Promise<void> {
  const [now, labels] = [await dishesOf(w, moment), await known(w)];
  for (const id of new Set([...before.keys(), ...now.keys()])) {
    const whole = await w.db.get<Value>("SELECT id, value FROM value WHERE moment = ? AND measure = ? AND of IS NULL AND trust <> 'planned' LIMIT 1", moment, id);
    if (whole && round(whole.value) !== before.get(id)?.value) continue;
    const sum = now.get(id);
    await putOne(w, { moment }, labels.get(id), sum ? [sum.low, sum.high] : null, sum?.trust ?? "told");
  }
}

/** A figure of a day that no moment gave: a height, how much of the day was told. */
export async function putDay(w: Write, code: string, day: string, value: number | null): Promise<void> {
  const of = await own(w, "measure", code);
  const old = await w.db.get<{ id: number }>("SELECT id FROM value WHERE measure = ? AND day = ? AND num_nonnulls(moment, routine, of) = 0", of.id, day);
  if (value === null) return void (old && (await erase(w, "value", old.id)));
  if (old) await set(w, "value", old.id, { value, trust: "told", source: null });
  else await add(w, "value", { measure: of.id, day, value, trust: "told" });
}
