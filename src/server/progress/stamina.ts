import type { WatchKey } from "../../languages/index.ts";
import { UserError } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { addDays } from "../time.ts";
import { STAMINA_BEST, STAMINA_FLOOR } from "./norms.ts";

const DAYS = 365;
/** In minutes: below, speed says more of the engine than of what lasts. */
const [SHORT, LONG] = [6, 40];
/** Two efforts too close in distance say nothing of what fades. */
const APART = 1.8;
/** In metres climbed per kilometre: beyond, the ground explains the speed. */
const HILLIER = 10;
/** Out of ten, as they rated it: up to there, it was not given in full. */
const EASY = 6;
/** Next to the hardest hearts of the year: below, more was left. */
const HARD = 0.87;

const FIGURES = ["distance", "duration", "climb", "activity_heart_rate", "felt_effort"] as const satisfies WatchKey[];

export interface Effort {
  entry: number;
  type: string;
  title: string;
  day: string;
  km: number;
  minutes: number;
  climb: number;
  heart: number | null;
  felt: number | null;
  /** What the person said of it, null as long as nobody knows. */
  full: boolean | null;
  /** The activity it comes from, whoever wrote it since. */
  origin: { source: string; id: string } | null;
}
export interface Stamina {
  /** In percent. */
  share: number;
  /** The two efforts it rests on, the shorter first. */
  efforts: [Effort, Effort];
}

/** How much speed is lost each time an effort lasts longer. It falls with the logarithm of time past six minutes: Emig and Peltonen, 2020. */
function fading(short: Effort, long: Effort): number {
  const faster = short.km / short.minutes / (long.km / long.minutes);
  const [from, to] = [Math.log(short.minutes / SHORT), Math.log(long.minutes / SHORT)];
  return (faster - 1) / (faster * to - from);
}
/** The share of the speed of one hour that is left over two, in percent. */
const kept = (loss: number) => (100 * (1 - loss * Math.log(120 / SHORT))) / (1 - loss * Math.log(60 / SHORT));

/** Every outing of the year with a distance and a time. */
async function outings(store: Store): Promise<Effort[]> {
  const units: Partial<Record<WatchKey, string>> = { distance: "km", duration: "min", climb: "m" };
  const labels = await store.labels();
  const measures = new Map(FIGURES.flatMap((key) => { const m = labels.coded("measure", key); return m && (units[key] ?? m.unit) === m.unit ? [[m.id, key] as const] : []; }));
  if (!measures.size) return [];
  const rows = await store.db.all<{ id: number; type: string; title: string; day: string; data: { source?: string; id?: string } | null; full: boolean | null; measure: number; value: number }>(
    `SELECT s.id, l.name AS type, s.name AS title, s.on_day AS day, v.measure, max(v.value) AS value,
       (SELECT data FROM seen WHERE moment = s.id AND data->>'id' IS NOT NULL ORDER BY uid LIMIT 1) AS data,
       (SELECT bool_or(e.code = 'full') FROM tag t JOIN label e ON e.id = t.label AND e.kind = 'effort' WHERE t.moment = s.id) AS full
     FROM moments(?) s JOIN label l ON l.id = s.type JOIN value v ON v.moment = s.id AND v.trust <> 'planned' AND v.measure IN (${[...measures.keys()].join(", ")})
     WHERE s.kind <> 'event' AND s.state = 'done' AND s.on_day >= ? GROUP BY s.id, l.name, s.name, s.on_day, v.measure ORDER BY s.id`,
    await store.today(), addDays(await store.today(), -DAYS),
  );
  return [...Map.groupBy(rows, (r) => r.id).values()].flatMap((own) => {
    const { id: entry, type, title, day, full, data } = own[0]!;
    const value = (key: WatchKey) => own.find((r) => measures.get(r.measure) === key)?.value ?? null;
    const [km, minutes] = [value("distance"), value("duration")];
    if (!km || !minutes || minutes < SHORT) return [];
    return [{ entry, type, title, day, km, minutes, climb: value("climb") ?? 0, heart: value("activity_heart_rate"), felt: value("felt_effort"), full, origin: data?.source && data.id ? { source: data.source, id: data.id } : null }];
  });
}

/**
 * What is left of their speed when it lasts, from the best they did over two distances of the same activity.
 * An outing nobody spoke of counts unless something says that it was easy. Then the true figure is likely higher.
 */
export async function staminaOf(store: Store): Promise<Stamina | null> {
  const all = await outings(store);
  const top = all.flatMap((x) => x.heart ?? []).sort((a, b) => b - a)[2] ?? 0;
  const given = all.filter((x) => x.full ?? ((x.felt === null || x.felt > EASY) && (x.heart === null || x.heart >= top * HARD)));
  const found = given.filter((x) => x.minutes >= LONG).flatMap((long): Stamina[] => {
    const alike = (x: Effort) => x.type === long.type && long.km >= x.km * APART && x.minutes < long.minutes && Math.abs(x.climb / x.km - long.climb / long.km) <= HILLIER;
    // Better than the best means that the shorter one was not given in full. The best of the others shows the most fading.
    const [least] = given.filter(alike).map((x): Stamina => ({ share: kept(fading(x, long)), efforts: [x, long] })).filter((x) => x.share > 0 && x.share <= STAMINA_BEST).sort((a, b) => a.share - b.share);
    return least && (long.full || least.share >= STAMINA_FLOOR) ? [least] : [];
  });
  const sure = ({ efforts: [short] }: Stamina) => (short.full ? 2 : short.heart ? 1 : 0);
  return found.sort((a, b) => sure(b) - sure(a) || b.share - a.share)[0] ?? null;
}

/** Whether these efforts were given in full, as the person says. */
export async function sayFull(store: Store, efforts: { entry_id: number; full: boolean }[], measure: () => Promise<number>): Promise<void> {
  if (!efforts.length) return;
  const id = await measure();
  for (const { entry_id, full } of efforts) {
    await store.mustExist("entry", entry_id, "Entry");
    const old = await store.db.get<{ replaced_by: number | null }>("SELECT replaced_by FROM entry WHERE id = ?", entry_id);
    if (old?.replaced_by) throw new UserError(`Entry ${entry_id} was already replaced by ${old.replaced_by}. Correct that one.`);
    await store.db.all("DELETE FROM measure_value WHERE entry_id = ? AND measure_id = ?", entry_id, id);
    await store.db.all("INSERT INTO measure_value (measure_id, entry_id, value) VALUES (?, ?, ?)", id, entry_id, full ? 1 : 0);
  }
}
