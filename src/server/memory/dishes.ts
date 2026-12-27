import type { Store } from "../data/store.ts";
import { label } from "../data/vocabulary.ts";

/** What a dish they often eat is worth, for one portion. */
export interface Dish {
  name: string;
  /** What one portion is, in their words. */
  portion?: string;
  note?: string;
  figures: { name: string; subject: null; unit: string; value: number; low: number; high: number }[];
}

export async function dishes(store: Store): Promise<Dish[]> {
  const labels = await store.labels();
  const rows = Map.groupBy(await store.db.all<{ of: number; measure: number; value: number; low: number | null; high: number | null }>(
    "SELECT v.of, v.measure, v.value, v.low, v.high FROM value v JOIN label d ON d.id = v.of AND d.kind = 'dish' WHERE num_nonnulls(v.moment, v.routine, v.day) = 0 ORDER BY v.id",
  ), (v) => v.of);
  return labels.ofKind("dish").toSorted((a, b) => a.name.localeCompare(b.name)).map(({ id, name, card: { portion, note } }) => ({
    name, ...(portion ? { portion } : {}), ...(note ? { note } : {}),
    figures: (rows.get(id) ?? []).map(({ measure, value, low, high }) => ({ name: labels.get(measure).name, subject: null, unit: labels.get(measure).unit!, value, low: low ?? value, high: high ?? value })),
  }));
}

export const describeDish = ({ name, portion, figures, note }: Dish) =>
  `- ${name}${portion ? ` (${portion})` : ""}: ${figures.map((m) => `${label(m)} ${m.low < m.high ? `${m.low} to ${m.high}` : m.value} ${m.unit}`.trim()).join(", ") || "no figure yet"}${note ? `. ${note}` : ""}`;
