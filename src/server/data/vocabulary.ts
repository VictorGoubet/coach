import { type Language, type WatchKey, LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { MeasureRow } from "./model.ts";

export const normal = (value: string) =>
  value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** What the full-text index sees: plain words, no accents. Its size limit is far above any real text. */
export const indexable = (value: string) => normal(value.slice(0, 200_000)).replace(/[^\p{L}\p{N}]+/gu, " ");

export const label = (m: { name: string; subject?: string | null | undefined }) =>
  m.subject ? `${m.name} / ${m.subject}` : m.name;

export interface WatchName {
  name: string;
  subject: string | undefined;
}

export const watchName = ({ key, subject, of }: { key: WatchKey; subject?: string | undefined; of?: string }, language: Language, suffixed = false): WatchName => {
  const { measures, suffix } = LANGUAGES[language].watch;
  return { name: suffixed ? `${measures[key]} ${suffix}` : measures[key], subject: subject && subjectName(subject, language, of) };
};

/** A sport in the person's language when it is a common one, otherwise in the words of the source. */
export const subjectName = (kind: string, language: Language, of?: string) => {
  const { subjects, compose } = LANGUAGES[language].watch;
  return subjects[kind] ?? (of === undefined ? kind.replaceAll("_", " ") : compose(kind, of, subjects));
};

/** What an activity is made of. It follows the activity when the coach files it, without having to be copied. */
export const DETAILS: (WatchKey | null)[] = ["muscle_sets", "exercise_load", "exercise_sets", "exercise_reps"];

/** Without one of these, the watch was not worn at night: its resting heart rate comes from the day and is often far too high. */
export const NIGHT: (WatchKey | null)[] = ["sleep", "sleep_score", "hrv"];

/** Means nothing when the watch is only worn for sport. The rest comes from the activities, or from a scale. */
export const ALL_DAY: (WatchKey | null)[] = [...NIGHT, "resting_heart_rate", "body_battery", "steps", "pushes", "energy", "stress"];

/** Which of the watch's figures one of these names stands for, in whatever language. */
export const watchCode = (names: string[]): WatchKey | null => {
  const found = names.flatMap((name) => RANKS.get(normal(name)) ?? []);
  return found.length ? WATCH_KEYS[Math.min(...found)]! : null;
};
/** Which of them a measure holds. */
export const watchKey = ({ code }: Pick<MeasureRow, "code">): WatchKey | null => (code !== null && code in LANGUAGES.en.watch.measures ? (code as WatchKey) : null);
const WATCH_KEYS = Object.keys(LANGUAGES.en.watch.measures) as WatchKey[];
/** Every name of each figure, the first one that claims a name keeping it. */
const RANKS = new Map(WATCH_KEYS.flatMap((key, i) => LANGUAGE_CODES.flatMap((l) => [false, true].map((suffixed) => [normal(watchName({ key }, l, suffixed).name), i] as const))).toReversed());

/** Lengths of a body that hardly move: kept together on Me, and drawn nowhere. */
export const ofTheTape = (m: Pick<MeasureRow, "area" | "code">) => m.area === "body" && !HEALTH.includes(watchKey(m));

/** A figure the person erased: it stops coming from the watch until they connect it again. */
export const unwanted = (m: { name: string; subject?: string | null | undefined }) => `measure-${normal(label(m))}`;

const MEALS = LANGUAGE_CODES.map((l) => normal(LANGUAGES[l].nutrition.meal));
/** A meal is no session, however it was planned. */
export const isMeal = ({ type }: { type: string }) => MEALS.includes(normal(type));

const wordsOf = (key: "asides" | "recalled") => new Set(LANGUAGE_CODES.flatMap((l) => LANGUAGES[l].week[key].map(normal)));
const says = (text: string, words: Set<string>) => normal(text).split(/[^\p{L}]+/u).some((word) => words.has(word));
const ASIDES = wordsOf("asides");
const RECALLED = wordsOf("recalled");
/** Something to think of, next to the sessions: a photo to take, a tape measure, an order to place. */
export const isNote = ({ type }: { type: string }) => says(type, ASIDES);
/** Figures given from memory, and not what was done that day. */
export const isRecalled = ({ type, title }: { type: string; title: string }) => says(`${type} ${title}`, RECALLED);

/** It depends on how they are, and nobody said yet. */
export const undecided = ({ choices, chosen }: { choices: unknown[]; chosen: number | null }) => choices.length > 0 && chosen === null;

/** Null removes a field. */
export const withoutNulls = (value: object) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined));

/** What a tape follows, from top to bottom. The page says where to put it. */
export const GIRTHS = ["neck", "shoulders", "chest", "waist", "hips", "arm", "flexed_arm", "thigh", "calf"] as const satisfies WatchKey[];

/** What says how they are, in the order it is read. */
export const HEALTH: (WatchKey | null)[] = ["weight", "body_fat", "muscle_mass", "body_water", "bone_mass", "visceral_fat", ...GIRTHS, "vo2_max", "resting_heart_rate", "hrv", "sleep", "sleep_score", "body_battery", "stress", "steps", "pushes", "energy"];

export const NUTRIENTS = ["calories", "protein", "carbs", "fat", "fibre"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

/** Which one these names stand for, in whatever language. */
export const nutrientCode = (names: string[]): Nutrient | null => {
  const said = names.map(normal);
  return NUTRIENTS.find((key) => LANGUAGE_CODES.some((l) => LANGUAGES[l].nutrition.names[key].some((n) => said.includes(normal(n))))) ?? null;
};
export const nutrientOf = ({ code }: Pick<MeasureRow, "code">): Nutrient | null => NUTRIENTS.find((key) => key === code) ?? null;

const KINDS = Object.keys(LANGUAGES.en.kinds);
/** The subjects that always hold a text to read. Food, like any other, holds facts in a few words too. */
export const WRITTEN = KINDS.filter((kind) => kind !== "nutrition");
/** The subjects of what the application shows in a place of its own. */
export const ITS_OWN = ["program", "morning", "idea"];
/** The longest a fact in a few words can be. */
export const A_FACT = 200;

/** Units of one thing, by how much each is worth. */
const DIMENSIONS: Record<string, number>[] = [
  { km: 1000, m: 1, cm: 0.01, mm: 0.001, mi: 1609.344, miles: 1609.344 },
  { h: 60, heure: 60, heures: 60, hour: 60, hours: 60, min: 1, mn: 1, minute: 1, minutes: 1, s: 1 / 60, sec: 1 / 60, seconde: 1 / 60, secondes: 1 / 60, second: 1 / 60, seconds: 1 / 60 },
  { kg: 1, g: 0.001, lb: 0.45359237, lbs: 0.45359237 },
];
/** From one unit to another. Null when nothing leads there. */
export function factor(from: string, to: string): number | null {
  if (from === to) return 1;
  const all = DIMENSIONS.find((d) => from in d && to in d);
  return all ? all[from]! / all[to]! : null;
}
/** What the application reads by itself: its unit, how to sum up a day, what it is about, and whether each sport has its own. */
export const MEASURES: Record<string, { unit: string; daily: "sum" | "mean" | "min" | "max" | "last"; area?: "food" | "body"; apart?: boolean }> = {
  duration: { unit: "min", daily: "sum" }, distance: { unit: "km", daily: "sum", apart: true }, climb: { unit: "m", daily: "sum", apart: true }, activity_heart_rate: { unit: "bpm", daily: "mean", apart: true },
  activity_energy: { unit: "kcal", daily: "sum" }, felt_effort: { unit: "/10", daily: "mean" }, sets: { unit: "", daily: "sum", apart: true }, repetitions: { unit: "", daily: "sum", apart: true },
  exercise_sets: { unit: "", daily: "sum" }, exercise_reps: { unit: "", daily: "sum" }, exercise_load: { unit: "kg", daily: "max" },
  ...Object.fromEntries(NUTRIENTS.map((code) => [code, { unit: code === "calories" ? "kcal" : "g", daily: "sum", area: "food" }])), portions: { unit: "", daily: "sum", area: "food" }, told: { unit: "%", daily: "last", area: "food" },
  pain: { unit: "/10", daily: "max", area: "body" }, height: { unit: "cm", daily: "last", area: "body" }, weight: { unit: "kg", daily: "mean", area: "body" }, body_fat: { unit: "%", daily: "mean", area: "body" },
  muscle_mass: { unit: "kg", daily: "mean", area: "body" }, body_water: { unit: "%", daily: "mean", area: "body" }, bone_mass: { unit: "kg", daily: "mean", area: "body" }, visceral_fat: { unit: "", daily: "mean", area: "body" },
  ...Object.fromEntries(GIRTHS.map((code) => [code, { unit: "cm", daily: "mean", area: "body" }])), vo2_max: { unit: "ml/kg/min", daily: "last", area: "body" }, resting_heart_rate: { unit: "bpm", daily: "mean", area: "body" },
  sleep: { unit: "h", daily: "sum", area: "body" }, steps: { unit: "", daily: "sum", area: "body" },
  grip: { unit: "kg", daily: "max" }, jump: { unit: "cm", daily: "max" }, long_jump: { unit: "cm", daily: "max" }, sprint: { unit: "s", daily: "min" }, chair_rises: { unit: "s", daily: "min" },
  ankle_reach: { unit: "cm", daily: "max" }, toes_reach: { unit: "cm", daily: "max" }, back_reach: { unit: "cm", daily: "max" }, hip_opening: { unit: "cm", daily: "min" }, wrist_bend: { unit: "°", daily: "max" },
};

/** The code of a name the application knows, for each kind of name, in whatever language. */
const CODES: Record<string, (keyof (typeof LANGUAGES)["en"]["labels"])[]> = {
  activity: ["rest", "other"], meal: ["other"], log: ["other"], event: ["pain", "phase", "other"], feeling: ["low", "good"], effort: ["full", "easy"], measure: ["told", "portions", "height", "pain"], topic: ["sport", "program", "morning", "idea", "other"],
};
export function codeOf(kind: string, name: string): string | null {
  const key = normal(name);
  const own = CODES[kind]?.find((code) => code === key || LANGUAGE_CODES.some((l) => normal(LANGUAGES[l].labels[code]) === key));
  if (own) return own;
  if (kind === "topic") return KINDS.find((code) => code === key || LANGUAGE_CODES.some((l) => normal((LANGUAGES[l].kinds as Record<string, string>)[code]!) === key)) ?? null;
  return kind === "measure" ? (watchCode([name]) ?? nutrientCode([name]) ?? (key in MEASURES ? key : null)) : null;
}
/** What the application calls something it knows, in the language of the person. */
export function wordOf(kind: string, code: string, language: Language): string {
  const { labels, kinds, watch, nutrition } = LANGUAGES[language];
  const own = CODES[kind]?.find((c) => c === code);
  if (own) return labels[own];
  if (kind === "topic") return (kinds as Record<string, string>)[code]!;
  return code in watch.measures ? watch.measures[code as WatchKey] : nutrition.names[code as Nutrient][0]!;
}
