import type { Language, WatchKey } from "../../languages/index.ts";
import type { Figure } from "../page/layout.ts";
import type { Area, Kind } from "./labels.ts";
import type { BodyShape, Exercise, Reduction } from "./schemas.ts";

export type Author = "coach" | "person";
/** `assumed`: nobody said a word of it. `unknown`: it could not be assumed. `paused`: something in their life holds it. */
export type State = "planned" | "done" | "assumed" | "unknown" | "missed" | "cancelled" | "paused";
export interface Person {
  name: string;
  timezone: string;
  /** The one the page is in and the coach speaks. */
  language: Language;
  born: string | null;
  sex: "female" | "male" | null;
  height: number | null;
  shape: BodyShape | null;
  body: boolean;
  watch: "always" | "sport";
  /** Without it, what a watch recognised of the exercises is kept, and shown nowhere. */
  watch_exercises: boolean;
  /** What starts the review of the morning. Null until they were asked. */
  morning: "scheduled" | "talk" | null;
  /** Where each subject of the first meeting stands. Null when it never began. */
  meeting: Partial<Record<Topic, "done" | "skipped">> | null;
  /** What they want, the most important first, with what tells whether it comes. */
  goals: { title: string; /** Why, in their words. */ text: string; measures: { id: string; better: "up" | "down" | null }[]; /** The loads of the program tell it too. */ strength: boolean }[];
}
/** The subjects of the first meeting, in the order they are talked about. */
export const TOPICS = ["you", "sport", "goal", "health", "week", "food", "recovery", "together"] as const;
export type Topic = (typeof TOPICS)[number];
export interface Meeting {
  topics: { key: Topic; state: "done" | "skipped" | null }[];
  count: number;
}
/** What the coach decided for today. */
export interface Morning {
  text: string;
  /** What it would change in the program, for them to decide. */
  idea: string;
  /** The write to undo, to put back what it changed. */
  save: number | null;
  undone: boolean;
  can_undo: boolean;
}
export interface Target {
  measure: MeasureRow;
  value: number;
  /** With it, the target is a range to stay in. */
  max: number | null;
  per: "day" | "week" | "month" | null;
  by: string | null;
  start_day: string;
}
/** Where a note shows. */
export type About = "sport" | "nutrition" | "both";
export interface Trait {
  id: number;
  topic: string;
  name: string;
  value: string;
  /** Null: only with what the coach knows. */
  about: About | null;
  author: Author;
  at: string;
}
export interface LifeEvent {
  id: number;
  title: string;
  type: string;
  start: string;
  /** Null while it goes on without a known end. */
  end: string | null;
  effect: "pause" | "lighter" | "adapt" | "none";
  feeling: "good" | "low" | null;
  note: string;
  ask_on: string | null;
  /** What to ask that day, on their phone. */
  ask: string;
  pain: Pain | null;
  about: About;
}
export interface Pain {
  place: string;
  side: "left" | "right" | "both" | null;
  /** Out of ten, one a day, the oldest first. */
  levels: { day: string; level: number }[];
}
export interface MeasureRow {
  /** Of the measure, then of what it is about. */
  id: string;
  /** The word the application knows it by. */
  code: string | null;
  name: string;
  subject: string | null;
  unit: string;
  description: string;
  aliases: string[];
  daily: Reduction;
  area: Area | null;
  /** The muscle an exercise works most. */
  part: string | null;
}
export interface NamedValue {
  measure_id: string;
  name: string;
  subject: string | null;
  unit: string;
  daily: Reduction;
  value: number;
  low: number | null;
  high: number | null;
  group: number | null;
  /** A source recognised it by itself, and nobody checked. */
  guessed: boolean;
}
/** One way it can go, when it depends on how they are that day. */
export interface Way {
  id: number;
  if: string;
  title: string;
  /** Nothing to do then. */
  rest?: boolean;
  duration?: string;
  aim?: string;
  content?: string;
  exercises?: Exercise[];
  measures?: { name: string; subject?: string; value: number; low?: number; high?: number }[];
}
export interface Planned {
  id: number;
  title: string;
  type: string;
  /** What its type is: a session, a meal, or the rest of a day. */
  kind: Kind;
  /** The program put it there, and nobody changed it since. */
  laid: boolean;
  start: string;
  end: string;
  time: string | null;
  content: string;
  exercises: Exercise[];
  /** Nobody waits for it: it only counts once they say they did it. */
  optional: boolean;
  state: State;
  /** How it went was told or measured: ticking it would say nothing more. */
  told: boolean;
  /** The day it was done, when the plan left the choice or said another one. */
  done_on: string | null;
  /** The session of the program it is, or takes the place of. */
  agreed: Agreed | null;
  /** From the session of the same name in the program. */
  aim: string | null;
  duration: string | null;
  /** Why it is not as in the program, or what puts it on hold. */
  why: string;
  /** Its content is not the one of the program. */
  adapted: boolean;
  measures: NamedValue[];
  /** What it depends on. */
  choices: Way[];
  /** Which one it was, from 1. */
  chosen: number | null;
}
export interface Entry {
  id: number;
  type: string;
  /** What its type is: a session, a meal, or the rest of a day. */
  kind: Kind;
  title: string;
  day: string;
  end_day: string | null;
  time: string | null;
  text: string;
  estimated: boolean;
  /** It was in the plan before it was done. */
  planned: boolean;
  /** From a source, and the coach did not look at it yet: an activity, or one that could be several of those planned. */
  auto: "activity" | "waiting" | null;
  measures: NamedValue[];
}
export interface Doc {
  id: number;
  kind: string;
  title: string;
  load: "always" | "session" | "search";
  active: boolean;
  from: string | null;
  to: string | null;
  review_on: string | null;
  to_rewrite: boolean;
  body: string;
  author: Author;
  version: number;
  updated_at: string;
}
export interface Message {
  id: number;
  at: string;
  session: string;
  source: "person" | "scheduled";
  text: string;
  state: "pending" | "handled" | "nothing";
}
/** What a source gave and the coach still has to look at, with everything it measured. */
export interface Unsorted {
  moment: number;
  day: string;
  text: string;
}
/** The figures of a day that belong to nothing they did. */
export interface WatchedDay {
  day: string;
  text: string;
  measures: NamedValue[];
}
export interface Photo {
  id: number;
  mime: string;
  day: string;
  caption: string;
  moment: number | null;
}
export interface SearchHit {
  kind: string;
  id: number;
  day: string;
  type: string;
  /** Of a moment that is not an event. */
  state: string | null;
  text: string;
}
export interface WatchValue {
  key: WatchKey;
  subject?: string | undefined;
  /** The broader word of the source for this subject, when it has one. */
  of?: string;
  /** What the subject belongs to, in the words of the source. Empty when it has none. */
  part?: string;
  unit: string;
  daily: Reduction;
  description?: string;
  value: number | undefined;
}
export interface WatchSource {
  day: string;
  values: WatchValue[];
  text?: string;
}
/** What a watch says of one day, by origin: one that fails leaves what the others gave. */
export interface WatchDay {
  day: string;
  sources: Record<string, { values: WatchValue[]; text: string }>;
}
/** One activity as a source gives it. `kind` is the source's own word for the sport. */
export interface Activity {
  id: string;
  kind: string;
  name: string;
  day: string;
  time?: string | undefined;
  values: WatchValue[];
  /** Everything the source measured, in words, for the coach. */
  text: string;
  /** The exercises it recognised, in words, apart for those who do not trust them. */
  recognised?: string;
}
/** A day a watch filled, next to what is usual for this person. */
export interface WatchToday {
  day: string;
  text: string;
  values: { key: WatchKey | null; name: string; subject: string | null; unit: string; value: number; usual: number | null; unreliable: boolean }[];
}
/** With the figures its type of activity shows first. */
export interface Carded extends Entry {
  card: Figure[];
}
export interface Journal {
  entries: Carded[];
  types: { type: string; count: number }[];
}
/** One session of the program, by its number. */
export interface AgreedSession {
  id: number;
  title: string;
  type?: string;
  /** Free words, when days of the week do not say it. */
  when?: string;
  /** 1 is Monday. */
  days?: number[];
  /** Days it can move to, or choose from when none is usual. */
  or_days?: number[];
  /** How many times a week, when the days do not say it. */
  times?: number;
  duration?: string;
  group?: string;
  aim?: string;
  content?: string;
  exercises?: Exercise[];
  /** Done now and then: nothing is expected. */
  optional?: boolean;
}
/** Its place in the week, without what it holds. */
export type Agreed = Omit<AgreedSession, "content" | "exercises" | "aim">;
