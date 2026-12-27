import { type Language, type WatchKey, LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { AgreedSession, MeasureRow, Planned } from "./model.ts";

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

/** The one of that name, whatever the case and the accents. */
export const sessionNamed = (sessions: AgreedSession[] | undefined, title: string) => sessions?.find((s) => normal(s.title) === normal(title));

const MEALS = LANGUAGE_CODES.map((l) => normal(LANGUAGES[l].nutrition.meal));
/** A meal is no session, however it was planned. */
export const isMeal = ({ type, silence }: { type: string; silence?: Planned["silence"] }) => silence === "unknown" || MEALS.includes(normal(type));

const wordsOf = (key: "asides" | "recalled") => new Set(LANGUAGE_CODES.flatMap((l) => LANGUAGES[l].week[key].map(normal)));
const says = (text: string, words: Set<string>) => normal(text).split(/[^\p{L}]+/u).some((word) => words.has(word));
const ASIDES = wordsOf("asides");
const RECALLED = wordsOf("recalled");
/** Something to think of, next to the sessions: a photo to take, a tape measure, an order to place. */
export const isNote = ({ type }: { type: string }) => says(type, ASIDES);
/** Figures given from memory, and not what was done that day. */
export const isRecalled = ({ type, title }: { type: string; title: string }) => says(`${type} ${title}`, RECALLED);

/** It depends on how they are, and nobody said yet. */
export const undecided = ({ choices, chosen }: Pick<Planned, "choices" | "chosen">) => choices.length > 0 && chosen === null;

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
