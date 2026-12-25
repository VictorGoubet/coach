import { longDay, localTime } from "../time.ts";
import { LIST_UNITS, SET_UNITS, UNITS } from "./garmin-units.ts";

type Row = Record<string, unknown>;

/** Other people, links, exact positions and inner numbers: nothing a coach needs. */
const LEFT_OUT =
  /^(owner|user|activityLike|numberOfActivity|requestor|has[A-Z]|is(?!PR)[A-Z]|device|manufacturer|privacy|accessControl|metadata|comments|video|multiDay|beginTimestamp|sportTypeId|parentId|typeId|parentTypeId|eventId|createdBy|updateD|id$|uuid|decoDive|qualifyingDive|manualActivity|autoCalc|elevationCorrected|excludeFrom|favorite|parent$|pr$|feature|timeZoneUnit)|(Latitude|Longitude|UUID|Url|ProfilePk|ProfilePK|ProfileId|DisplayUnitsDTO)|(likedBy|commentedBy)User/;

const figure = (n: number, digits = 2) => String(Number(n.toFixed(digits)));

/** The figure as Garmin gives it, and in the unit people use. */
function withUnit(value: number, unit: string): string {
  const raw = `${figure(value)} ${unit}`;
  const minutes = (s: number) => `${figure(s / 60, 1)} min`;
  switch (unit) {
    case "s": return value >= 60 ? `${raw} (${minutes(value)})` : raw;
    case "ms": return value >= 60_000 ? minutes(value / 1000) : value >= 1000 ? `${figure(value / 1000, 1)} s` : raw;
    case "m": return value >= 1000 ? `${raw} (${figure(value / 1000)} km)` : raw;
    case "cm": return value >= 100 ? `${figure(value / 100)} m` : raw;
    case "g": return value >= 1000 ? `${figure(value / 1000, 1)} kg` : raw;
    case "cm/ms": return withUnit(value * 10, "m/s");
    case "m/s": {
      if (value <= 0.3) return raw;
      const pace = Math.round(1000 / value);
      return `${raw} (${figure(value * 3.6, 1)} km/h, ${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, "0")} /km)`;
    }
    default: return raw;
  }
}

/** Two years after the year 2000 and long before 2100, in milliseconds: an instant, never a measure. */
const isInstant = (value: unknown): value is number => typeof value === "number" && value > 1e12 && value < 4e12;

const POINTS = 96;

/** Any answer of Garmin, without what is empty or useless, with units, and with long curves thinned out. */
export function readable(value: unknown, units: Map<string, string>, timezone: string, name = ""): unknown {
  if (Array.isArray(value)) {
    const step = value.length > POINTS ? Math.ceil(value.length / POINTS) : 1;
    const kept = value.filter((_, i) => i % step === 0).map((v) => readable(v, units, timezone, name)).filter((v) => v !== undefined);
    return kept.length ? kept : undefined;
  }
  if (value !== null && typeof value === "object") {
    const inner = name === "summarizedExerciseSets" ? SET_UNITS : units;
    const kept = Object.entries(value)
      .filter(([key]) => !LEFT_OUT.test(key))
      .map(([key, v]) => [key, readable(v, inner, timezone, key)] as const)
      .filter(([, v]) => v !== undefined);
    return kept.length ? Object.fromEntries(kept) : undefined;
  }
  if (value === null || value === undefined || value === "" || value === false) return undefined;
  // "Local" instants already carry the local hour, written as if it were UTC.
  if (isInstant(value)) return localTime(new Date(value), /local/i.test(name) ? "UTC" : timezone);
  if (typeof value !== "number") return value;
  const unit = units.get(name);
  return unit ? withUnit(value, unit) : Number(value.toFixed(3));
}

const type = (a: Row) => String((a.activityType as Row | undefined)?.typeKey ?? "unknown");
const FIRST = ["duration", "distance", "elevationGain", "averageHR", "maxHR", "calories", "totalSets", "totalReps", "aerobicTrainingEffect", "anaerobicTrainingEffect", "activityTrainingLoad"];

/** One activity in words, whatever the sport: everything the watch measured, and nothing about what it means. */
export function describeActivity(a: Row, timezone: string): string {
  const [day = "", time = ""] = String(a.startTimeLocal ?? "").split(/[ T]/);
  const { activityName, activityId, description, activityType, eventType, startTimeLocal, startTimeGMT, endTimeGMT, summarizedExerciseSets, ...rest } = a;
  const facts = readable(rest, LIST_UNITS, timezone) as Row | undefined;
  const event = (eventType as Row | undefined)?.typeKey;
  const names = Object.keys(facts ?? {}).filter((k) => facts![k] !== 0);
  const ordered = [...FIRST.filter((k) => names.includes(k)), ...names.filter((k) => !FIRST.includes(k))];
  const show = (v: unknown) => (typeof v === "object" ? JSON.stringify(v) : String(v));
  return [
    `Garmin activity ${activityId} "${activityName || "unnamed"}", type ${type(a)}${event && event !== "uncategorized" ? ` (${event})` : ""}, on ${longDay(day)} (${day}) at ${time.slice(0, 5)}.`,
    description ? `Note written in Garmin: ${description}` : "",
    ordered.map((k) => `${k}: ${show(facts![k])}`).join("; "),
  ].filter(Boolean).join("\n");
}

/** The exercises the watch recognised, often wrongly. */
export function describeSets({ summarizedExerciseSets }: Row, timezone: string): string {
  const facts = readable({ summarizedExerciseSets }, LIST_UNITS, timezone);
  return facts ? `Exercises recognised by the watch, often wrong: ${JSON.stringify((facts as Row).summarizedExerciseSets)}` : "";
}

/** Many activities: one short line each, and totals the coach must not work out in its head. */
export function describeActivities(rows: Row[], shown = 150) {
  const number = (v: unknown) => (typeof v === "number" ? v : 0);
  const sum = (items: Row[]) => ({
    activities: items.length,
    hours: Number((items.reduce((s, a) => s + number(a.duration), 0) / 3600).toFixed(1)),
    km: Number((items.reduce((s, a) => s + number(a.distance), 0) / 1000).toFixed(1)),
    climbed_m: Math.round(items.reduce((s, a) => s + number(a.elevationGain), 0)),
  });
  const grouped = (items: Row[]) => Object.fromEntries([...Map.groupBy(items, type)].map(([t, group]) => [t, sum(group)]));
  return {
    totals: grouped(rows),
    by_month: Object.fromEntries([...Map.groupBy(rows, (a) => String(a.startTimeLocal).slice(0, 7))].map(([m, group]) => [m, grouped(group)])),
    activities: rows.slice(0, shown).map((a) => ({
      id: a.activityId,
      start: String(a.startTimeLocal).slice(0, 16),
      name: a.activityName,
      type: type(a),
      minutes: Math.round(number(a.duration) / 60),
      ...(number(a.distance) ? { km: Number((number(a.distance) / 1000).toFixed(2)) } : {}),
      ...(number(a.averageHR) ? { bpm: number(a.averageHR) } : {}),
      ...(number(a.activityTrainingLoad) ? { load: Math.round(number(a.activityTrainingLoad)) } : {}),
    })),
    ...(rows.length > shown ? { not_shown: rows.length - shown } : {}),
  };
}

export const readAny = (value: unknown, timezone: string) => readable(value, UNITS, timezone) ?? null;
