import { z } from "zod";
import { LANGUAGE_CODES } from "../../languages/index.ts";
import { TOPICS, type Topic } from "../data/model.ts";
import { BODY_PARTS, type BodyPart, UserError, day, either, exercise, extras, id, label, layoutSpec, nullable, parse, reduction, span, text, time, unpacked } from "../data/schemas.ts";
import { codeOf } from "../data/vocabulary.ts";
import { isTimeZone } from "../time.ts";

/** A figure they gave, or a range when it is a guess or a plan. */
const amount = z.union([z.number(), z.tuple([z.number(), z.number()]).refine(([a, b]) => a <= b, "the range goes from the smaller to the larger")], "expected a number, or [from, to]");
export type Amount = z.output<typeof amount>;
/** By the name of the measure. Null takes it away. */
const figures = z.record(label, amount.nullable());
/** What one exercise, dish or part of the body gave: its figures, by their names. */
export type Detail = { gear?: string | undefined; instead_of?: string | undefined } & { [measure: string]: Amount | string | undefined };
const detail = z.object({ gear: label.optional(), instead_of: label.optional() }).catchall(amount) as unknown as z.ZodType<Detail, Detail>;
/** Why these figures are not some, in words that say what to write. */
function wordsIn(input: unknown): string {
  const keys = [input].flat().flatMap((d) => (d && typeof d === "object" ? Object.entries(d) : [])).filter(([k, v]) => !["gear", "instead_of"].includes(k) && !amount.safeParse(v).success).map(([k]) => k);
  if (keys.includes("unit")) return ". Here `reps` are repetitions, without a `unit`: a length or a time is a measure of its own, { \"sets\": 10, \"distance\": 1 }";
  return keys.length ? `. Not a figure: ${[...new Set(keys)].join(", ")}. What is no figure goes in \`text\`` : "";
}
/** A list when its sets or laps differ. Null when it did not take place. */
const of = z.record(label, z.union([detail, z.array(detail).min(1).max(60)], { error: ({ input }) => `expected its figures, by the name of the measure, or a list of them${wordsIn(input)}` }).nullable());
const words = z.string().trim().min(1).max(500);
const short = z.string().max(1000);

const { name: _name, ...dosed } = exercise.shape;
const change = z.strictObject({ ...nullable(dosed), instead_of: label.optional(), after: label.optional() });
export type StepChange = z.output<typeof change>;
/** The whole list, or what changes of it, by the name of the exercise. */
const steps = z.union([z.array(exercise).max(40), z.record(label, change.nullable())], "expected the whole list, or { name: change }");
/** What it is about, by kind: { "feeling": ["low"], "shoes": ["the blue ones"] }. */
const tags = z.record(label, z.array(label).max(20));

const KINDS = { activity: label, meal: label, event: label, log: label };
export type MomentKind = keyof typeof KINDS;
export const MOMENT_KINDS = Object.keys(KINDS) as MomentKind[];
const momentFields = {
  ...KINDS,
  title: label.nullable(),
  aim: short.nullable(),
  how: text.nullable(),
  text,
  why: z.string().max(500).nullable(),
  optional: z.boolean(),
  day,
  start: day,
  /** Null while nobody knows. */
  end: day.nullable(),
  time: time.nullable(),
  status: z.enum(["planned", "done", "missed", "cancelled"]),
  /** The session of the program it is, by its title. */
  routine: label.nullable(),
  figures,
  of,
  /** What is expected of it, next to what was done. */
  planned: figures.nullable(),
  steps: steps.nullable(),
  tags,
  /** Its exercises are those planned, but for what `of` says. */
  as_planned: z.literal(true),
  /** All they ate that day was told, or only a part. */
  whole_day: z.boolean().nullable(),
  effect: z.enum(["pause", "lighter", "adapt"]).nullable(),
  /** When to ask how it went, and the question their phone asks. */
  back_on: day.nullable(),
  ask: z.string().max(120),
};
const optional = z.object(momentFields).partial().shape;
const oneKind = (m: object) => MOMENT_KINDS.filter((k) => k in m).length <= 1;
const ONE_KIND = "only one of `activity`, `meal`, `event`, `log`";
const choices = z.array(z.strictObject({ if: label, ...optional }).refine(oneKind, ONE_KIND)).min(2).max(6);
/** A session free within the week has both once it is done: when it could be, and when it was. */
const oneDay = (m: { day?: unknown; start?: unknown; event?: unknown; status?: unknown }) => m.event !== undefined || m.status === "done" || m.day === undefined || m.start === undefined;
const ONE_DAY = "give `day`, or `start` and `end`";
const made = z.strictObject({ ...optional, choices: choices.optional(), repeat_weeks: z.number().int().min(1).max(26).optional() })
  .refine(oneKind, ONE_KIND)
  .refine((m) => m.routine || MOMENT_KINDS.some((k) => m[k] !== undefined), "say what it is: `activity`, `meal`, `event` or `log`, with its name, or the `routine` of the program it follows")
  .refine(oneDay, ONE_DAY);
const moved = z.strictObject({
  id: id.optional(),
  ids: z.array(id).min(1).optional(),
  ...optional,
  choices: choices.nullable().optional(),
  /** This way it can go is the one. */
  choose: z.literal(true).optional(),
  /** What the watch recognised is right. */
  checked: z.literal(true).optional(),
  /** Others that are the same thing: they become one. */
  absorb: z.array(id).min(1).optional(),
  /** What the watch gave was something else. */
  detach: z.literal(true).optional(),
  remove: z.literal(true).optional(),
}).refine((m) => (m.id === undefined) !== (m.ids === undefined), "give `id`, or `ids`").refine(oneKind, ONE_KIND).refine(oneDay, ONE_DAY);
const moment = either<typeof made | typeof moved>((v) => ("id" in v || "ids" in v ? moved : made));
export type MadeMoment = z.output<typeof made>;
export type MovedMoment = z.output<typeof moved>;
export type MomentInput = Omit<MadeMoment & MovedMoment, "choices" | "id" | "ids"> & { choices?: MovedMoment["choices"]; id?: number | undefined };

const note = z.strictObject({
  id: id.optional(),
  topic: label.optional(),
  title: label.optional(),
  text: text.optional(),
  /** Passages, each found once as it is written, instead of the whole text. */
  replace: z.array(z.strictObject({ old: z.string().min(1), new: z.string() })).min(1).max(20).optional(),
  recall: z.enum(["always", "session", "search"]).optional(),
  from: day.nullable().optional(),
  to: day.nullable().optional(),
  back_on: day.nullable().optional(),
  tags: tags.optional(),
  /** Kept, but no longer true. */
  ended: z.boolean().optional(),
  remove: z.literal(true).optional(),
  /** The version read, to change what the person wrote themselves. */
  read: id.optional(),
  purge_history: z.literal(true).optional(),
}).refine((n) => n.id !== undefined || n.title !== undefined || ofDay(n), "give `id`, or `topic` and `title`").refine((n) => n.text === undefined || n.replace === undefined, "give `text` or `replace`, not both");
export type NoteInput = z.output<typeof note>;
/** The review of the morning and its idea are of today: they need no title. */
export function ofDay({ topic }: { topic?: string | undefined }): "morning" | "idea" | null {
  const code = topic === undefined ? null : codeOf("topic", topic);
  return code === "morning" || code === "idea" ? code : null;
}

const labelInput = z.strictObject({
  kind: label,
  name: label,
  also: z.array(label).max(20).nullable().optional(),
  area: z.enum(["sport", "food", "body", "life"]).nullable().optional(),
  unit: z.string().max(40).optional(),
  daily: reduction.optional(),
  /** What it counts for, by kind, the main one first: { "muscle": ["back"] }, { "activity": ["running"] }. */
  in: z.record(label, z.array(label).max(8)).optional(),
  card: z.strictObject(nullable({
    layout: layoutSpec, description: short, apart: z.boolean(), gear: label, load: span, per_hand: z.boolean(), picture: label, note: short, more: extras, portion: label,
  })).partial().optional(),
  /** What one of it is worth: a portion of a dish. */
  figures: figures.optional(),
  rename: label.optional(),
  /** Other names of the same thing: they become this one. */
  merge: z.array(label).min(1).optional(),
  remove: z.literal(true).optional(),
});
export type LabelInput = z.output<typeof labelInput>;

const weekdays = z.array(z.number().int().min(1).max(7)).max(7);
const routine = z.strictObject({
  title: label,
  why: words.optional(),
  activity: label.optional(),
  days: weekdays.nullable().optional(),
  /** Days it can move to, or choose from when none is usual. */
  or_days: weekdays.nullable().optional(),
  times: z.number().int().min(1).max(21).nullable().optional(),
  when: label.nullable().optional(),
  group: label.nullable().optional(),
  optional: z.boolean().optional(),
  /** 2 is one week out of two. Null when it has no rhythm: it is placed by hand. */
  every: z.number().int().min(1).max(12).nullable().optional(),
  first: day.optional(),
  aim: short.nullable().optional(),
  how: text.nullable().optional(),
  figures: figures.nullable().optional(),
  steps: steps.nullable().optional(),
  rename: label.optional(),
  ended: z.literal(true).optional(),
  /** The sessions already ahead stay as they are. */
  later_only: z.literal(true).optional(),
  purge_history: z.literal(true).optional(),
});
export type RoutineInput = z.output<typeof routine>;

const aimed = { measure: label, of: label.optional(), value: z.number().nullable().optional(), max: z.number().nullable().optional(), by: day.nullable().optional() };
const goal = z.strictObject({
  title: label,
  text: text.optional(),
  /** What tells whether it comes. */
  told_by: z.array(z.strictObject({ ...aimed, better: z.enum(["up", "down"]).optional() })).max(8).optional(),
});
export type GoalInput = z.output<typeof goal>;
const target = z.strictObject({ ...aimed, value: z.number().nullable(), per: z.enum(["day", "week", "month"]).nullable().optional() });
export type TargetInput = z.output<typeof target>;

const person = z.strictObject({
  name: label.optional(),
  timezone: z.string().refine(isTimeZone, "unknown time zone").optional(),
  language: z.enum(LANGUAGE_CODES).optional(),
  born: day.nullable().optional(),
  sex: z.enum(["female", "male"]).nullable().optional(),
  /** In centimetres. */
  height: z.number().min(80).max(250).nullable().optional(),
  /** Proportions seen in photos, next to an average build of 1. */
  shape: z.strictObject(Object.fromEntries(BODY_PARTS.map((part) => [part, z.number().min(0.75).max(1.35).optional()])) as Record<BodyPart, z.ZodOptional<z.ZodNumber>>).nullable().optional(),
  /** Whether the page shows the silhouette and the rank. */
  body: z.boolean().optional(),
  /** When a watch is worn. Only for sport, what it says of the rest of the day means nothing. */
  watch: z.enum(["always", "sport"]).optional(),
  /** Whether the exercises it recognises count, or only the time, the heart rate and the totals. */
  watch_exercises: z.boolean().optional(),
  /** What starts the review of the morning. */
  morning: z.enum(["scheduled", "talk"]).optional(),
  /** The subjects of the first meeting that were just talked about, or left aside. Null of one takes it up again. */
  meeting: z.strictObject(Object.fromEntries(TOPICS.map((key) => [key, z.enum(["done", "skipped"]).nullable().optional()])) as Record<Topic, z.ZodOptional<z.ZodNullable<z.ZodEnum<{ done: "done"; skipped: "skipped" }>>>>).optional(),
});
export type PersonInput = z.output<typeof person>;

const saveSchema = z.strictObject({
  messages: z.array(id).default([]),
  nothing: z.array(id).default([]),
  labels: z.array(labelInput).default([]),
  moments: z.array(moment).default([]),
  notes: z.array(note).default([]),
  routines: z.array(routine).default([]),
  goals: z.array(goal).max(8).optional(),
  targets: z.array(target).default([]),
  person: person.optional(),
  photos: z.array(z.strictObject({ id, caption: short.optional(), day: day.optional(), moment: id.nullable().optional() })).default([]),
  undo: id.optional(),
}).refine((s) => s.undo === undefined || Object.values(s).filter((v) => v !== undefined && !(Array.isArray(v) && !v.length)).length === 1, "`undo` goes alone");
export type SaveInput = z.input<typeof saveSchema>;
export type Save = z.output<typeof saveSchema>;

/** What the tools of before 2.0 wrote in. */
const GONE = ["entries", "planned", "events", "documents", "traits", "program", "adjust", "exercises", "exercise_cards", "dishes", "measures", "merge_measures", "coverage", "views", "remove_views", "layouts", "efforts", "morning"];

export function parseSave(input: SaveInput): Save {
  const given = input !== null && typeof input === "object" && !Array.isArray(input);
  const gone = given ? GONE.filter((key) => key in input) : [];
  if (gone.length) throw new UserError(`Your tools changed: "save" no longer takes ${gone.join(", ")}. Read COACH.md again, "Saving", then send it in the new way. Nothing was saved.`);
  return parse(saveSchema, given ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, unpacked(value)])) : input);
}

const forgetSchema = z.strictObject({
  moments: z.array(id).default([]),
  notes: z.array(id).default([]),
  messages: z.array(id).default([]),
  photos: z.array(id).default([]),
  /** All that goes by a name. With `of`, only what a measure says of that. */
  labels: z.array(z.strictObject({ kind: label, name: label, of: label.optional() })).default([]),
});
export type ForgetInput = z.input<typeof forgetSchema>;
export const parseForget = (input: ForgetInput) => parse(forgetSchema, input);
