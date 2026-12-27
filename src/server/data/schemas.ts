import { TOPICS, type Topic } from "./model.ts";
import { z } from "zod";
import { type ErrorCode, LANGUAGE_CODES } from "../../languages/index.ts";
import { isDay, isTimeZone } from "../time.ts";

export const BODY_PARTS = ["shoulders", "chest", "belly", "hips", "arms", "legs"] as const;
export type BodyPart = (typeof BODY_PARTS)[number];
export type BodyShape = Partial<Record<BodyPart, number>>;

export const day = z.string().refine(isDay, "expected a date written YYYY-MM-DD");
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected a time written HH:MM");
export const id = z.number().int().positive().max(2_147_483_647);
export const label = z.string().trim().min(1).max(200);
export const text = z.string().max(50_000);
const aim = z.string().max(1000);

const measureKey = { name: label, subject: label.optional() };

const measureValue = z
  .strictObject({
    ...measureKey,
    value: z.number(),
    low: z.number().optional(),
    high: z.number().optional(),
    group: z.number().int().optional(),
  })
  .refine((v) => (v.low ?? v.value) <= v.value && v.value <= (v.high ?? v.value), {
    message: "the range must contain the value",
  });

export const reduction = z.enum(["sum", "mean", "min", "max", "last"]);
const bucket = z.enum(["total", "day", "week", "month"]);

export const span = z.union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive()]).refine(([a, b]) => a <= b, "the range goes from the smaller to the larger")], "expected a number, or [from, to]");
/** Anything nobody planned for: a tempo, a feeling, a setting of the machine. */
export const extras = z.record(label, z.union([z.string().trim().min(1).max(200), z.number()])).refine((r) => Object.keys(r).length <= 12, "12 at most");
export const dose = {
  sets: span.optional(),
  reps: span.optional(),
  /** What `reps` counts when it is not repetitions: "s", "m", "min", "km". */
  unit: z.string().min(1).max(20).optional(),
  /** In kilograms. */
  load: span.optional(),
  /** Whether the load is the one in each hand. */
  per_hand: z.boolean().optional(),
  /** Machine, bar, dumbbells, pulley, and which one: the same load on two machines says nothing. */
  gear: label.optional(),
  /** How hard, in free words: a grade, a pace, what is left in the tank. */
  effort: label.optional(),
  /** In seconds, after each set. */
  rest: span.optional(),
  note: z.string().max(500).optional(),
  more: extras.optional(),
};
/** What to do of one thing, in any sport: sets of squats, hangs on a board, a warm-up, 6 times 400 m. */
export const exercise = z.strictObject({
  name: label,
  ...dose,
  /** Any of these does as well. */
  or: z.array(z.union([label, z.strictObject({ name: label, ...dose })], "expected a name, or { name, load, ... }")).min(1).max(12).optional(),
  /** How many to do of the whole choice, when it is more than one. */
  pick: z.number().int().min(2).max(12).optional(),
  /** Those that share this name follow one another without rest. The rest of the last one is theirs. */
  circuit: label.optional(),
});
const exercises = z.array(exercise).max(40);
export type Exercise = z.output<typeof exercise>;
export const parseExercises = (value: unknown): Exercise[] => parse(exercises, value);

/** Null removes a field. */
export const nullable = <T extends z.ZodRawShape>(shape: T) => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v as z.ZodType).nullable()])) as unknown as { [K in keyof T]: z.ZodNullable<T[K]> };
/** An exercise done or written otherwise. Null when it goes away. */
const changed = { was: label.optional(), is: z.strictObject({ ...nullable(exercise.shape), name: label.optional() }).nullable() };
export type Changed = z.output<z.ZodObject<typeof changed>>;
/** One exercise of a session, without sending the others. */
const adjustment = z.strictObject({
  session: label.optional(),
  planned_id: id.optional(),
  was: changed.was,
  is: changed.is.optional(),
  /** What changes of the session itself: its day, its length, its aim. */
  set: z.lazy(() => z.strictObject({ ...nullable(sessionFields), title: label.optional() })).optional(),
  after: label.optional(),
  why: z.string().trim().min(1).max(500).optional(),
  /** Whether the sessions to come follow a change of the program. */
  upcoming: z.boolean().default(true),
}).refine((a) => (a.session === undefined) !== (a.planned_id === undefined), "give session, for the program, or planned_id, for one day")
  .refine((a) => (a.is === undefined) !== (a.set === undefined), "give `is`, for one exercise, or `set`, for the session itself")
  .refine((a) => a.set === undefined || (a.session !== undefined && a.was === undefined), "`set` goes with `session` alone. For one day, change the planned item");
export type Adjustment = z.output<typeof adjustment>;

const cardFields = {
  /** Other names the person gives it. */
  also: z.array(label).max(20),
  /** The one it works most comes first. */
  muscles: z.array(label).min(1).max(8),
  gear: label,
  load: span,
  per_hand: z.boolean(),
  /** What it is usually called in English, to find its pictures. */
  picture: label,
  note: z.string().max(1000),
  more: extras,
};
const card = z.strictObject({ name: label, rename: label.optional(), remove: z.boolean().optional(), ...z.object(nullable(cardFields)).partial().shape });
export type CardInput = z.output<typeof card>;
export type CardData = Partial<z.output<z.ZodObject<typeof cardFields>>>;

const dishFields = {
  /** Other names they give it. */
  also: z.array(label).max(20),
  /** What one portion is, in their words. */
  portion: label,
  /** For one portion. */
  measures: z.array(measureValue).max(12),
  note: z.string().max(1000),
};
const dish = z.strictObject({ name: label, rename: label.optional(), remove: z.boolean().optional(), ...z.object(nullable(dishFields)).partial().shape });
export type DishInput = z.output<typeof dish>;
export type DishData = Partial<z.output<z.ZodObject<typeof dishFields>>>;

const correction = z.strictObject({
  entry_id: id.optional(),
  was: label.optional(),
  /** Null when it did not take place. */
  is: label.nullable().optional(),
  muscle: label.nullable().optional(),
  sets: z.number().positive().optional(),
  reps: z.number().positive().optional(),
  load: z.number().positive().optional(),
  gear: label.optional(),
});
export type Correction = z.output<typeof correction>;

/** One way it can go, when it depends on how they are that day. */
const choice = z.strictObject({
  if: label,
  title: label,
  /** Nothing to do then. */
  rest: z.boolean().optional(),
  duration: label.optional(),
  aim: aim.optional(),
  content: text.optional(),
  exercises: exercises.optional(),
  measures: z.array(measureValue).optional(),
});
export type Choice = z.output<typeof choice>;

const plannedFields = {
  title: label,
  type: label,
  start: day,
  end: day.optional(),
  time: time.nullable().optional(),
  duration: label.nullable().optional(),
  aim: aim.nullable().optional(),
  content: text.nullable().optional(),
  exercises: exercises.nullable().optional(),
  silence: z.enum(["done", "optional", "unknown"]),
  said: z.enum(["confirmed", "not_done", "cancelled"]).nullable().optional(),
  /** Why this week is not like the program, in a few words for the person. */
  why: z.string().max(200).nullable().optional(),
  /** The session of the program it takes the place of, by its title. */
  instead_of: label.nullable().optional(),
  measures: z.array(measureValue).optional(),
  choices: z.array(choice).min(2).max(6).nullable().optional(),
  /** Which one it was, from 1. */
  choose: z.number().int().positive().optional(),
};

export const plannedItem = z.strictObject(plannedFields);

/** Where a note shows on their page. */
const about = z.enum(["sport", "nutrition", "both"]);

const eventFields = {
  title: label,
  type: label.optional(),
  start: day.optional(),
  /** Null while nobody knows when it ends. */
  end: day.nullable().optional(),
  /** What it does to the sessions it covers: none is expected, less is, or something else is. */
  effect: z.enum(["pause", "lighter", "adapt", "none"]),
  /** How they feel, or expect to: what makes it a signal, and not only a date. */
  feeling: z.enum(["good", "low"]).nullable().optional(),
  note: z.string().max(2000).optional(),
  /** When to ask how it went. */
  ask_on: day.nullable().optional(),
  /** The question they get on their phone that day. */
  ask: z.string().max(120).optional(),
  about: about.optional(),
  pain: z
    .strictObject({
      place: label.optional(),
      side: z.enum(["left", "right", "both"]).nullable().optional(),
      /** Out of ten, that day. */
      level: z.number().min(0).max(10).optional(),
      day: day.optional(),
    })
    .nullable()
    .optional(),
};
const eventNew = z.strictObject(eventFields);
const eventChange = z.strictObject({ id, remove: z.boolean().optional(), ...z.object(eventFields).partial().shape });

/** Like a union, but the keys present choose the shape, so errors name the field to fix. */
export function either<T extends z.ZodType>(choose: (value: object) => T) {
  const schema = z.unknown().transform((value, ctx) => {
    if (typeof value !== "object" || value === null) return ctx.addIssue({ code: "custom", message: "expected an object" });
    const result = choose(value).safeParse(value);
    if (result.success) return result.data;
    for (const { message, path } of result.error.issues) ctx.addIssue({ code: "custom", message, path: [...path] });
  });
  return schema as unknown as z.ZodType<z.output<T>, z.input<T>>;
}

const documentFields = {
  kind: label,
  title: label,
  body: text,
  load: z.enum(["always", "session", "search"]),
  active: z.boolean().optional(),
  from: day.nullable().optional(),
  to: day.nullable().optional(),
  review_on: day.nullable().optional(),
};

const viewSpec = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("calendar"), title: label, weeks: z.number().int().min(1).max(53) }),
  z.strictObject({
    type: z.literal("list"),
    title: label,
    items: z.array(z.string().max(500)).max(50).optional(),
    entry_type: label.optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }),
  z.strictObject({ type: z.literal("text"), title: label, body: text }),
]);

/** A figure of the activity, by the name of its measure, or one divided by another: a pace, a speed, a rate. */
const layoutItem = z.union([
  label,
  z.strictObject({ title: label, divide: label, by: label, times: z.number().positive().optional(), unit: z.string().max(40) }),
], "expected the name of a measure, or { title, divide, by, times?, unit }");
const layoutItems = z.array(layoutItem).min(1).max(12);

export const layoutSpec = z.strictObject({
  card: z.array(layoutItem).min(1).max(4).optional(),
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({ type: z.literal("figures"), measures: layoutItems }),
        z.strictObject({ type: z.literal("list"), measures: layoutItems }),
        z.strictObject({ type: z.literal("table"), title: label.optional(), measures: z.array(label).min(1).max(5) }),
        z.strictObject({ type: z.literal("bars"), title: label.optional(), measure: label }),
        z.strictObject({ type: z.literal("text") }),
      ]),
    )
    .min(1)
    .max(8),
});

const plannedChange = z.strictObject({ id, ...z.object(plannedFields).partial().shape });
const plannedChanges = z.strictObject({
  ids: z.array(id).min(1),
  ...z.object(plannedFields).omit({ start: true, end: true }).partial().shape,
});
const plannedNew = z.strictObject({ ...plannedFields, repeat_weeks: z.number().int().min(1).max(26).optional() });
const documentChange = z.strictObject({
  id,
  ...z.object(documentFields).partial().shape,
  /** Passages, each found once as it is written, instead of the whole body. */
  replace: z.array(z.strictObject({ old: z.string().min(1), new: z.string() })).min(1).max(20).optional(),
  purge_history: z.boolean().optional(),
  read_version: id.optional(),
}).refine((d) => d.body === undefined || d.replace === undefined, "give `body` or `replace`, not both");
const documentNew = z.strictObject(documentFields);

export const measureSchema = z.strictObject({
  ...measureKey,
  unit: z.string().max(40),
  description: z.string().max(1000).optional(),
  aliases: z.array(label).optional(),
  daily: reduction.optional(),
  domain: label.nullable().optional(),
});

const weekdays = z.array(z.number().int().min(1).max(7)).min(1).max(7);
const sessionFields = {
  title: label,
  type: label.optional(),
  /** Free words, when days of the week do not say it. */
  when: label.optional(),
  days: weekdays.optional(),
  /** Days it can move to, or choose from when none is usual. */
  or_days: weekdays.optional(),
  /** How many times a week, when the days do not say it. */
  times: z.number().int().min(1).max(21).optional(),
  duration: label.optional(),
  group: label.optional(),
  aim: aim.optional(),
  content: text.optional(),
  exercises: exercises.optional(),
  /** Done now and then: nothing is expected. */
  optional: z.boolean().optional(),
};
/** Everything but the title is optional: a program can be a strict week, a loose rhythm, or something nobody thought of. */
const programFields = {
  title: label,
  summary: z.string().max(1000).nullable().optional(),
  from: day.nullable().optional(),
  to: day.nullable().optional(),
  sessions: z
    .array(z.strictObject(sessionFields))
    .max(60)
    .nullable()
    .optional(),
  phases: z.array(z.strictObject({ title: label, from: day.optional(), to: day.optional(), text: z.string().max(2000).optional() })).max(24).nullable().optional(),
  blocks: z
    .array(
      z.discriminatedUnion("type", [
        z.strictObject({ type: z.literal("text"), title: label, body: text }),
        z.strictObject({ type: z.literal("list"), title: label, items: z.array(z.string().max(500)).min(1).max(50) }),
        z.strictObject({ type: z.literal("table"), title: label, columns: z.array(z.string().max(60)).min(1).max(8), rows: z.array(z.array(z.string().max(200)).max(8)).min(1).max(60) }),
      ]),
    )
    .max(20)
    .nullable()
    .optional(),
};
const programInput = z.strictObject({
  ...z.object(programFields).partial().shape,
  why: z.string().trim().max(500).optional(),
  purge_history: z.boolean().optional(),
});
export type ProgramInput = z.output<typeof programInput>;
type Given<T> = { [K in keyof T]: NonNullable<T[K]> | Extract<undefined, T[K]> };
export type ProgramSpec = Given<z.output<z.ZodObject<typeof programFields>>>;

const morningDone = z.strictObject({ text: z.string().trim().min(1).max(300), idea: z.string().trim().max(300).default("") });
const morningUndone = z.strictObject({ undo: z.literal(true) });

const saveSchema = z.strictObject({
  messages: z.array(id).default([]),
  nothing: z.array(id).default([]),
  person: z
    .strictObject({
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
    })
    .optional(),
  /** The review of the day, or taking back what it changed. */
  morning: either<typeof morningDone | typeof morningUndone>((v) => ("undo" in v ? morningUndone : morningDone)).optional(),
  measures: z
    .array(measureSchema)
    .default([]),
  merge_measures: z.array(z.strictObject({ from: id, into: id })).default([]),
  entries: z
    .array(
      z.strictObject({
        type: label,
        title: label,
        day: day.optional(),
        end_day: day.optional(),
        time: time.optional(),
        text: text.optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        estimated: z.boolean().optional(),
        planned_id: id.nullable().optional(),
        replaces: id.optional(),
        measures: z.array(measureValue).default([]),
        /** Its exercises are those planned, but for the exceptions. */
        as_planned: z.boolean().optional(),
        except: z.array(z.strictObject(changed)).max(40).default([]),
        /** What they ate, when a dish says what it is worth. */
        dishes: z.array(z.strictObject({ name: label, portions: z.number().positive().max(50).default(1) })).max(20).default([]),
      }).refine((e) => e.as_planned || !e.except.length, "`except` goes with `as_planned: true`"),
    )
    .default([]),
  planned: z
    .array(
      either<typeof plannedChange | typeof plannedChanges | typeof plannedNew>((v) =>
        "ids" in v ? plannedChanges : "id" in v ? plannedChange : plannedNew,
      ),
    )
    .default([]),
  documents: z
    .array(
      either<typeof documentChange | typeof documentNew>((v) => ("id" in v ? documentChange : documentNew)),
    )
    .default([]),
  events: z.array(either<typeof eventChange | typeof eventNew>((v) => ("id" in v ? eventChange : eventNew))).default([]),
  exercises: z.array(correction).default([]),
  /** Whether an effort was given in full. */
  efforts: z.array(z.strictObject({ entry_id: id, full: z.boolean() })).default([]),
  adjust: z.array(adjustment).default([]),
  exercise_cards: z.array(card).default([]),
  dishes: z.array(dish).default([]),
  coverage: z
    .array(z.strictObject({ day, domain: label, state: z.enum(["complete", "partial", "unknown"]) }))
    .default([]),
  views: z
    .array(z.strictObject({ id: id.optional(), position: z.number().optional(), spec: viewSpec }))
    .default([]),
  remove_views: z.array(id).default([]),
  targets: z
    .array(z.strictObject({ ...measureKey, value: z.number().nullable(), max: z.number().nullable().optional(), per: z.enum(["day", "week", "month"]).nullable().optional(), by: day.nullable().optional() }))
    .default([]),
  goals: z
    .array(z.strictObject({ title: label, measures: z.array(z.strictObject({ ...measureKey, better: z.enum(["up", "down"]).optional() })).max(8).default([]), strength: z.boolean().default(false) }))
    .max(8)
    .optional(),
  program: programInput.optional(),
  traits: z
    .array(z.strictObject({ name: label, value: z.string().trim().min(1).max(2000).nullable(), topic: label.optional(), about: about.nullable().optional(), was: z.string().optional() }))
    .default([]),
  layouts: z.array(z.strictObject({ type: label, spec: layoutSpec.nullable() })).default([]),
  photos: z
    .array(
      z.strictObject({
        id,
        caption: z.string().max(1000).optional(),
        day: day.optional(),
        entry_id: id.nullable().optional(),
      }),
    )
    .default([]),
});

export const messageSchema = z.strictObject({
  uid: z.string().min(8).max(100),
  session: z.string().max(200),
  text: z.string().max(2_000_000),
  at: z.iso.datetime().optional(),
  source: z.enum(["person", "scheduled"]).default("person"),
});

export const statsSchema = z.strictObject({
  measure: label,
  /** What it is about: a name, or { kind: name } when it names things of several kinds. */
  of: z.union([label, z.record(label, label).refine((x) => Object.keys(x).length === 1, "one kind and its name")], "expected a name, or { kind: name }").optional(),
  /** The way the measure sums up a day otherwise. */
  agg: reduction.optional(),
  by: bucket.default("total"),
  from: day.optional(),
  to: day.optional(),
});

export const searchSchema = z.strictObject({
  query: z.string().max(500).optional(),
  from: day.optional(),
  to: day.optional(),
  kind: z.enum(["moment", "note", "message"]).optional(),
  type: label.optional(),
  limit: z.coerce.number().int().min(1).max(5000).default(30),
});

export const forgetSchema = z.strictObject({
  entries: z.array(id).default([]),
  messages: z.array(id).default([]),
  documents: z.array(id).default([]),
  planned: z.array(id).default([]),
  events: z.array(id).default([]),
  photos: z.array(id).default([]),
  measures: z.array(id).default([]),
});

export type SaveInput = z.input<typeof saveSchema>;
export type MessageInput = z.input<typeof messageSchema>;
export type StatsInput = z.input<typeof statsSchema>;
export type SearchInput = z.input<typeof searchSchema>;
export type ForgetInput = z.input<typeof forgetSchema>;
export type LayoutItem = z.infer<typeof layoutItem>;
export type LayoutSpec = z.infer<typeof layoutSpec>;
export type ViewSpec = z.infer<typeof viewSpec>;
export type Reduction = z.infer<typeof reduction>;
export type Bucket = z.infer<typeof bucket>;
export type MeasureValueInput = z.infer<typeof measureValue>;

type Status = 400 | 401 | 404 | 409 | 413 | 415 | 429 | 503;

/** An error whose message is meant for whoever made the request. With a code, the page says it in the person's language. */
export class UserError extends Error {
  readonly status: Status;
  readonly code: ErrorCode | undefined;
  constructor(message: string, status: Status = 400, code?: ErrorCode) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new UserError(`Invalid request.\n${z.prettifyError(result.error)}`);
}

/** A tool that does not know a key yet sends its content as text. */
export function unpacked(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function parseSave(input: SaveInput) {
  const given = input !== null && typeof input === "object" && !Array.isArray(input);
  return parse(saveSchema, given ? Object.fromEntries(Object.entries(input).map(([key, value]) => [key, unpacked(value)])) : input);
}

export type Save = ReturnType<typeof parseSave>;
