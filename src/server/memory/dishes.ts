import type { DishData } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { label } from "../data/vocabulary.ts";

/** What a dish they often eat is worth, for one portion. */
type Dish = DishData & { name: string };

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
