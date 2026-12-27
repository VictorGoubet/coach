import { type DishData, type DishInput, type MeasureValueInput, UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { label, normal, withoutNulls } from "../data/vocabulary.ts";
import { named } from "../progress/stats.ts";

/** What a dish they often eat is worth, for one portion. */
type Dish = DishData & { name: string };

export const dishes = async (store: Store): Promise<Dish[]> => (await shownDishes(store)).map(({ figures: _, ...dish }) => dish);

const dishOf = (all: Dish[], name: string) => all.find((d) => normal(d.name) === normal(name)) ?? all.find((d) => d.also?.some((n) => normal(n) === normal(name)));
const write = (store: Store, was: string, { name, ...data }: Dish) => store.db.all("UPDATE dish SET name = ?, data = ? WHERE person_id = ? AND name = ?", name, JSON.stringify(data), store.personId, was);

export async function saveDish(store: Store, { name, rename, remove, ...change }: DishInput): Promise<void> {
  const all = await dishes(store);
  const old = dishOf(all, name);
  if (remove) {
    if (!old) throw new UserError(`No dish is called "${name}".`, 404);
    await store.db.all("DELETE FROM dish WHERE person_id = ? AND name = ?", store.personId, old.name);
    return;
  }
  const taken = rename && dishOf(all, rename);
  if (taken && taken !== old) throw new UserError(`Another dish is already called "${rename}".`);
  for (const m of change.measures ?? []) await store.findMeasure(m.name, m.subject);
  const dish = { ...withoutNulls({ ...old, ...change }), name: rename ?? old?.name ?? name } as Dish;
  if (old) await write(store, old.name, dish);
  else await store.db.all("INSERT INTO dish (person_id, name, data) VALUES (?, ?, ?)", store.personId, dish.name, JSON.stringify({ ...dish, name: undefined }));
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The figures of what was eaten, dish by dish, added up. */
export async function eaten(store: Store, served: { name: string; portions: number }[]): Promise<MeasureValueInput[]> {
  const all = await dishes(store);
  const totals = new Map<number, Required<Pick<MeasureValueInput, "name" | "value" | "low" | "high">> & { subject?: string }>();
  for (const { name, portions } of served) {
    const dish = dishOf(all, name);
    if (!dish) throw new UserError(`No dish is called "${name}". There are: ${all.map((d) => d.name).join(", ") || "none"}. Create it in \`dishes\`, in the same save.`);
    for (const m of dish.measures ?? []) {
      const measure = await store.findMeasure(m.name, m.subject);
      const sum = totals.get(measure.id) ?? { ...named(measure), value: 0, low: 0, high: 0 };
      totals.set(measure.id, { ...sum, value: sum.value + m.value * portions, low: sum.low + (m.low ?? m.value) * portions, high: sum.high + (m.high ?? m.value) * portions });
    }
  }
  return [...totals.values()].map((x) => ({ ...x, value: round(x.value), low: round(x.low), high: round(x.high) }));
}

/** A figure they no longer want to see leaves the dishes too. */
export async function forgetInDishes(store: Store, measure: number): Promise<void> {
  for (const dish of await dishes(store)) {
    const kept = [];
    for (const m of dish.measures ?? []) if ((await store.findMeasure(m.name, m.subject)).id !== measure) kept.push(m);
    if (kept.length !== (dish.measures?.length ?? 0)) await write(store, dish.name, { ...dish, measures: kept });
  }
}

export type ShownDish = Dish & { figures: { name: string; subject: string | null; unit: string; value: number; low: number; high: number }[] };

/** With the unit of each figure. */
export async function shownDishes(store: Store): Promise<ShownDish[]> {
  const labels = await store.labels();
  const rows = Map.groupBy(await store.db.all<{ of: number; measure: number; value: number; low: number | null; high: number | null }>(
    "SELECT v.of, v.measure, v.value, v.low, v.high FROM value v JOIN label d ON d.id = v.of AND d.kind = 'dish' WHERE num_nonnulls(v.moment, v.routine, v.day) = 0 ORDER BY v.id",
  ), (v) => v.of);
  return labels.ofKind("dish").toSorted((a, b) => a.name.localeCompare(b.name)).map(({ id, name, aliases, card: { portion, note } }) => {
    const own = (rows.get(id) ?? []).map(({ measure, value, low, high }) => ({ name: labels.get(measure).name, unit: labels.get(measure).unit!, value, low, high }));
    return {
      name, ...(aliases.length ? { also: aliases } : {}), ...(portion ? { portion } : {}), ...(note ? { note } : {}),
      ...(own.length ? { measures: own.map(({ unit: _, low, high, ...m }) => ({ ...m, ...(low === null || high === null ? {} : { low, high }) })) } : {}),
      figures: own.map((m) => ({ ...m, subject: null, low: m.low ?? m.value, high: m.high ?? m.value })),
    };
  });
}

export const describeDish = ({ name, portion, figures, note }: ShownDish) =>
  `- ${name}${portion ? ` (${portion})` : ""}: ${figures.map((m) => `${label(m)} ${m.low < m.high ? `${m.low} to ${m.high}` : m.value} ${m.unit}`.trim()).join(", ") || "no figure yet"}${note ? `. ${note}` : ""}`;
