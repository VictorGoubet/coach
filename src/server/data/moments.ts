import { LANGUAGES, type Language } from "../../languages/index.ts";
import type { Agreed, AgreedSession, Entry, LifeEvent, NamedValue, Planned, State } from "./model.ts";
import type { Exercise } from "./schemas.ts";
import { type Area, type Labels, measureRow } from "./labels.ts";
import { believed } from "./schema.ts";

export type Trust = "told" | "measured" | "estimated" | "guessed" | "planned";
export interface FigureRow {
  id: number;
  measure: number;
  of: number | null;
  part: number | null;
  value: number;
  low: number | null;
  high: number | null;
  trust: Trust;
  day: string | null;
}
export interface StepRow {
  rank: number;
  choice: number;
  thing: number;
  dose: Omit<Exercise, "name" | "or">;
}
export interface MomentRow {
  id: number;
  type: number;
  routine: number | null;
  /** Its own, or the one of its session, or of its type. */
  name: string;
  /** It is the session of the program, as it is. */
  as_is: boolean;
  laid: boolean;
  start_day: string;
  end_day: string | null;
  done_on: string | null;
  on_day: string;
  time: string | null;
  status: "planned" | "done" | "missed" | "cancelled" | "unsorted";
  state: "planned" | "done" | "assumed" | "missed" | "cancelled" | "unsorted" | "paused" | "open" | "unknown" | "option";
  planned: boolean;
  optional: boolean;
  aim: string | null;
  how: string | null;
  text: string;
  why: string;
  one_of: number | null;
  condition: string;
  effect: "pause" | "lighter" | "adapt" | null;
  back_on: string | null;
  ask: string;
  figures: FigureRow[];
  steps: StepRow[];
  tags: number[];
  /** What a source gave of it, and whether the coach looked at it. */
  seen: { uid: string; sorted: boolean }[];
}
export interface RoutineRow {
  id: number;
  was: number | null;
  type: number;
  title: string;
  aim: string;
  how: string;
  days: number[];
  other_days: number[];
  times: number | null;
  every: number | null;
  turn: number;
  rhythm: string;
  part: string;
  optional: boolean;
  rank: number;
  why: string;
  from_day: string;
  to_day: string | null;
  figures: FigureRow[];
  steps: StepRow[];
}

const figuresOf = (owner: "moment" | "routine", row: string) => `
  (SELECT coalesce(json_agg(json_build_object('id', v.id, 'measure', v.measure, 'of', v.of, 'part', v.part, 'value', v.value, 'low', v.low, 'high', v.high, 'trust', v.trust, 'day', v.day) ORDER BY v.id), '[]'::json)
   FROM value v WHERE v.${owner} = ${row}.id AND ${believed("v")}) AS figures`;
const stepsOf = (owner: "moment" | "routine", row: string) => `
  (SELECT coalesce(json_agg(json_build_object('rank', x.rank, 'choice', x.choice, 'thing', x.thing, 'dose', x.dose) ORDER BY x.rank, x.choice), '[]'::json) FROM step x WHERE x.${owner} = ${row}.id) AS steps`;

/** The program put it there, and nobody changed it since. */
export const LAID = "(m.slot IS NOT NULL AND m.status = 'planned' AND NOT EXISTS (SELECT 1 FROM change c JOIN save w ON w.id = c.save WHERE c.kind = 'moment' AND c.ref = m.id AND NOT w.undone))";

/** The first argument is the day it is. */
export const MOMENT_QUERY = `
  SELECT m.id, m.type, m.routine, s.name, m.title IS NULL AS as_is, ${LAID} AS laid, m.start_day, m.end_day, m.done_on, s.on_day, m.time, m.status, s.state, m.planned, m.optional, m.aim, m.how, m.text, m.why, m.one_of, m.condition, m.effect, m.back_on, m.ask,
         ${figuresOf("moment", "m")}, ${stepsOf("moment", "m")},
         ARRAY(SELECT label FROM tag WHERE moment = m.id ORDER BY label) AS tags,
         (SELECT coalesce(json_agg(json_build_object('uid', w.uid, 'sorted', w.sorted) ORDER BY w.uid), '[]'::json) FROM seen w WHERE w.moment = m.id) AS seen
  FROM moments(?) s JOIN moment m ON m.id = s.id`;
export const ROUTINE_QUERY = `SELECT r.*, ${figuresOf("routine", "r")}, ${stepsOf("routine", "r")} FROM routine r ORDER BY r.rank, r.id`;

/** The first version of a session: it stays the same one, whatever changed since. */
export function rootsOf(routines: RoutineRow[]): (id: number) => number {
  const was = new Map(routines.map((r) => [r.id, r.was]));
  const root = (id: number): number => { const before = was.get(id) ?? null; return before === null ? id : root(before); };
  return root;
}

/** What the application counts for itself, never shown among the figures. */
export const APART = ["height", "told", "pain", "portions"];

/** The day it took place, kept when the plan left the choice or said another one. */
export const doneOn = ({ start_day, end_day }: { start_day: string; end_day: string | null }, day: string): string | null => (start_day === end_day && day === end_day ? null : day);

/** Something was said or measured of it, more than that it was done. */
export const TOLD = "(NOT m.planned OR m.text <> '' OR EXISTS (SELECT 1 FROM value t WHERE t.moment = m.id AND t.trust <> 'planned') OR EXISTS (SELECT 1 FROM seen t WHERE t.moment = m.id))";
const told = (m: MomentRow) => !m.planned || m.text !== "" || m.seen.length > 0 || m.figures.some((v) => v.trust !== "planned");
const happened = (m: MomentRow) => (m.state === "done" || m.state === "unsorted") && told(m);

/** Lengthens the figures of a time in minutes, from its unit. */
const MINUTES: Record<string, number> = { min: 1, h: 60 };

/** The rows of the tables, as the page and the coach read them. */
export class Reader {
  private readonly labels: Labels;
  private readonly language: Language;
  private readonly routines: Map<number, RoutineRow>;

  constructor(labels: Labels, language: Language, routines: RoutineRow[]) {
    this.labels = labels;
    this.language = language;
    this.routines = new Map(routines.map((r) => [r.id, r]));
  }

  exercises(steps: StepRow[]): Exercise[] {
    return [...Map.groupBy(steps, (s) => s.rank).values()].map((all) => {
      const [first, ...or] = all.map(({ thing, dose }) => ({ name: this.exerciseName(thing), ...dose })) as [Exercise, ...Exercise[]];
      return { ...first, ...(or.length ? { or: or.map((o) => (Object.keys(o).length === 1 ? o.name : o)) } : {}) };
    });
  }
  /** The same exercise on another machine goes by its usual name, next to the machine. */
  private exerciseName(id: number): string {
    const { name, card } = this.labels.get(id);
    return card.on ?? name;
  }

  /** In words, from the time it is planned to take, or else how far it goes. */
  duration(figures: FigureRow[]): string | null {
    const planned = (code: string) => figures.find((v) => v.trust === "planned" && v.of === null && this.labels.get(v.measure).code === code);
    const { watch, range } = LANGUAGES[this.language];
    const [found, far] = [planned("duration"), planned("distance")];
    if (!found) {
      if (!far) return null;
      const [last, first] = [`${(far.high ?? far.value).toLocaleString(this.language)} ${this.labels.get(far.measure).unit}`, (far.low ?? far.value).toLocaleString(this.language)];
      return far.low !== null && far.low < far.high! ? range(first, last) : last;
    }
    const times = MINUTES[this.labels.get(found.measure).unit!] ?? 1;
    const say = (minutes: number, short = false) => {
      const [h, m] = [Math.floor(minutes / 60), Math.round(minutes % 60)];
      return h && m ? watch.hours(h, String(m).padStart(2, "0")) : h && minutes >= 60 ? `${h} h` : short ? String(m) : `${m} min`;
    };
    const [low, high] = [found.low ?? found.value, found.high ?? found.value].map((v) => v * times) as [number, number];
    return low < high ? range(say(low, high < 60), say(high)) : say(low);
  }

  /** Figures as they are named. Those of a sport say which, when it changes what they mean. */
  named(figures: FigureRow[], type: number | null): NamedValue[] {
    return figures.map((v) => {
      const measure = this.labels.get(v.measure);
      const of = v.of ?? (measure.card.apart ? type : null);
      const { id, name, subject, unit, daily } = measureRow(this.labels, measure, of === null ? null : this.labels.get(of), this.language);
      return { measure_id: id, name, subject, unit, daily, value: v.value, low: v.low, high: v.high, group: v.part, guessed: v.trust === "guessed" };
    });
  }
  /** The sets of each muscle, from those of its exercises. */
  private muscles(figures: FigureRow[]): FigureRow[] {
    const sets = figures.filter((v) => v.of !== null && this.labels.get(v.measure).code === "exercise_sets");
    const found = new Map<number, FigureRow>();
    for (const v of sets) {
      const of = this.labels.get(v.of!);
      const muscle = of.kind === "muscle" ? of : this.labels.parents(of, "muscle").find((_, i) => i === 0);
      if (!muscle) continue;
      const before = found.get(muscle.id);
      found.set(muscle.id, { ...v, of: muscle.id, part: null, low: null, high: null, value: (before?.value ?? 0) + v.value, trust: before?.trust === "guessed" ? "guessed" : v.trust });
    }
    return [...found.values()];
  }

  session(r: RoutineRow): AgreedSession {
    const exercises = this.exercises(r.steps);
    const duration = this.duration(r.figures);
    const type = this.labels.get(r.type);
    return {
      id: r.id, title: r.title, ...(type.code === "other" ? {} : { type: type.name }), ...(r.rhythm ? { when: r.rhythm } : {}), ...(r.days.length ? { days: r.days } : {}), ...(r.other_days.length ? { or_days: r.other_days } : {}),
      ...(r.times === null ? {} : { times: r.times }), ...(duration ? { duration } : {}), ...(r.part ? { group: r.part } : {}), ...(r.aim ? { aim: r.aim } : {}), ...(r.how ? { content: r.how } : {}),
      ...(exercises.length ? { exercises } : {}), ...(r.optional ? { optional: true } : {}),
    };
  }

  private place(r: RoutineRow): Agreed {
    const { content: _content, exercises: _exercises, aim: _aim, ...agreed } = this.session(r);
    return agreed;
  }

  planned(m: MomentRow, options: MomentRow[], today: string, pause?: LifeEvent): Planned {
    const routine = m.routine === null ? undefined : this.routines.get(m.routine);
    const agreed = m.as_is ? routine : undefined;
    const kind = this.labels.get(m.type).kind;
    const end = m.end_day ?? m.start_day;
    const chosen = options.findIndex((o) => o.status === "done");
    const open = options.length > 0 && chosen < 0;
    const own = this.duration(m.figures);
    const usual = agreed ? this.duration(agreed.figures) : null;
    const differs = agreed !== undefined && ((m.how !== null && m.how !== agreed.how) || m.steps.length > 0);
    const state = m.state === "open" ? (end >= today ? "planned" : "unknown") : m.state as State;
    return {
      id: m.id, title: m.name, type: this.typeName(m.type), kind, laid: m.laid, start: m.start_day, end, time: m.time, content: open ? (m.how ?? "") : (m.how ?? agreed?.how ?? ""), exercises: open || m.steps.length ? this.exercises(m.steps) : this.exercises(agreed?.steps ?? []),
      optional: m.optional, state, told: happened(m), done_on: happened(m) ? m.on_day : m.done_on, agreed: routine ? this.place(routine) : null,
      aim: m.aim ?? (open || differs ? null : (agreed?.aim || null)), duration: own ?? (open || differs ? null : usual), why: m.why || (state === "paused" ? (pause?.title ?? "") : state === "missed" ? m.text : ""),
      adapted: agreed !== undefined && !open && ((differs && Boolean(agreed.how || agreed.steps.length)) || (own !== null && own !== usual)),
      measures: open ? [] : this.named(m.figures.filter((v) => v.trust === "planned"), m.type),
      choices: options.map((o) => ({
        id: o.id, if: o.condition, title: o.name, ...(this.labels.get(o.type).code === "rest" ? { rest: true } : {}), ...(this.duration(o.figures) ? { duration: this.duration(o.figures)! } : {}), ...(o.aim ? { aim: o.aim } : {}), ...(o.how ? { content: o.how } : {}),
        ...(o.steps.length ? { exercises: this.exercises(o.steps) } : {}),
        ...(o.figures.length ? { measures: this.named(o.figures, m.type).map(({ name, subject, value, low, high, group }) => ({ name, ...(subject === null ? {} : { subject }), value, ...(low === null || high === null ? {} : { low, high }), ...(group === null ? {} : { group }) })) } : {}),
      })),
      chosen: chosen < 0 ? null : chosen + 1,
    };
  }

  entry(m: MomentRow): Entry {
    const figures = m.figures.filter((v) => v.trust !== "planned" && !APART.includes(this.labels.get(v.measure).code ?? ""));
    const end = m.end_day ?? m.start_day;
    return {
      id: m.id, type: this.typeName(m.type), kind: this.labels.get(m.type).kind, title: m.name, day: m.on_day, end_day: !m.planned && end > m.on_day ? end : null, time: m.time, text: m.text,
      estimated: figures.some((v) => v.trust === "estimated"), planned: m.planned, auto: m.seen.some((s) => !s.sorted) ? "waiting" : m.seen.length && !m.text && !figures.some((v) => v.trust === "told" || v.trust === "estimated") ? "activity" : null,
      measures: this.named([...figures.filter((v) => !this.oneSet(v)), ...this.muscles(figures)], m.type),
    };
  }
  /** A line of its own is one set, which goes without saying. */
  oneSet = (v: FigureRow): boolean => v.part !== null && v.value === 1 && this.labels.get(v.measure).code === "exercise_sets";

  event(m: MomentRow): LifeEvent {
    const about = [m.type, ...m.tags].map((id) => this.labels.get(id));
    const pains = m.figures.filter((v) => v.day !== null && v.of !== null && this.labels.get(v.measure).code === "pain");
    const place = pains.length ? this.labels.get(pains[0]!.of!) : about.find((l) => l.kind === "place");
    const side = place?.card.side ?? null;
    const feeling = about.find((l) => l.kind === "feeling")?.code;
    return {
      id: m.id, title: m.name, type: this.typeName(m.type), start: m.start_day, end: m.end_day, effect: m.effect ?? "none", feeling: feeling === "low" || feeling === "good" ? feeling : null, note: m.text, ask_on: m.back_on, ask: m.ask,
      pain: place ? { place: side ? (this.labels.parents(place, "place")[0]?.name ?? place.name) : place.name, side, levels: pains.map((v) => ({ day: v.day!, level: v.value })) } : null,
      about: whereOf(about.map((l) => l.area)) ?? (place ? "sport" : "both"),
    };
  }

  /** The one of what has no type says nothing. */
  private typeName(id: number): string {
    const { code, name } = this.labels.get(id);
    return code === "other" ? "" : name;
  }
}

/** Where something shows, from what it is about. Null when nothing says it. */
export function whereOf(areas: (Area | null)[]): "sport" | "nutrition" | "both" | null {
  const [sport, food] = [areas.includes("sport"), areas.includes("food")];
  return sport && food ? "both" : sport ? "sport" : food ? "nutrition" : null;
}
