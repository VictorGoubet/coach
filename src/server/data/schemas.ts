import { z } from "zod";
import type { ErrorCode } from "../../languages/index.ts";
import { isDay } from "../time.ts";

export const BODY_PARTS = ["shoulders", "chest", "belly", "hips", "arms", "legs"] as const;
export type BodyPart = (typeof BODY_PARTS)[number];
export type BodyShape = Partial<Record<BodyPart, number>>;

export const day = z.string().refine(isDay, "expected a date written YYYY-MM-DD");
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "expected a time written HH:MM");
export const id = z.number().int().positive().max(2_147_483_647);
export const label = z.string().trim().min(1).max(200);
export const text = z.string().max(50_000);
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

export type MessageInput = z.input<typeof messageSchema>;
export type StatsInput = z.input<typeof statsSchema>;
export type SearchInput = z.input<typeof searchSchema>;
export type LayoutItem = z.infer<typeof layoutItem>;
export type LayoutSpec = z.infer<typeof layoutSpec>;
export type Reduction = z.infer<typeof reduction>;
export type Bucket = z.infer<typeof bucket>;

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
