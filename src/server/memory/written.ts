import type { Label, Labels } from "../data/labels.ts";
import type { FigureRow, MomentRow, Reader, RoutineRow } from "../data/moments.ts";
import type { Planned } from "../data/model.ts";
import type { NoteRow, Store } from "../data/store.ts";
import type { Amount } from "./grammar.ts";

type Figure = Pick<FigureRow, "measure" | "value" | "low" | "high">;

/** The words a dose is written with, when they are not the name of the measure. */
const DOSE: Record<string, string> = { exercise_sets: "sets", exercise_reps: "reps", exercise_load: "load" };

/** What says nothing is left out. */
const filled = (value: object) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false && !(typeof v === "object" && !Object.keys(v).length)));
const amountOf = ({ value, low, high }: Figure): Amount => (low === null || high === null ? value : [low, high]);
const each = (total: Amount, sets: number): Amount => (typeof total === "number" ? Math.round((10 * total) / sets) / 10 : [each(total[0], sets) as number, each(total[1], sets) as number]);

/** What is kept, in the words `save` takes: what the coach reads can be sent back. */
export class Written {
  private readonly labels: Labels;
  private readonly reader: Reader;
  private readonly routines: Map<number, RoutineRow>;

  constructor(labels: Labels, reader: Reader, routines: RoutineRow[]) {
    this.labels = labels;
    this.reader = reader;
    this.routines = new Map(routines.map((r) => [r.id, r]));
  }

  moment(m: MomentRow, options: MomentRow[], planned: Planned | undefined): Record<string, unknown> {
    const { kind, code, name } = this.labels.get(m.type);
    const [event, expected, told] = [kind === "event", m.figures.filter((v) => v.trust === "planned"), m.figures.filter((v) => v.trust !== "planned")];
    const [routine, status] = [m.routine === null ? undefined : this.routines.get(m.routine)?.title, event || m.status === "unsorted" ? null : m.status];
    const levels = told.filter((v) => v.day !== null && v.of !== null).toSorted((a, b) => a.day!.localeCompare(b.day!) || a.id - b.id);
    return {
      id: m.id, [kind]: code === "other" ? "" : name,
      ...filled({
        title: m.name === name || m.name === routine ? null : m.name, routine, ...this.days(m, event), time: m.time, status, state: event || m.state === status ? null : m.state, optional: m.optional,
        aim: planned?.aim ?? m.aim, how: planned?.content ?? m.how, steps: planned?.exercises ?? this.reader.exercises(m.steps), planned: this.figures(expected.filter((v) => v.of === null)),
        figures: this.figures(told.filter((v) => v.of === null)), of: this.of(told.filter((v) => v.of !== null && !levels.includes(v))), ...(levels.length ? { of: this.of(levels), over_time: levels.map((v) => ({ day: v.day, value: v.value })) } : {}),
        estimated: told.some((v) => v.trust === "estimated"), to_confirm: [...new Set(told.filter((v) => v.trust === "guessed" && v.of !== null).map((v) => this.labels.get(v.of!).name))],
        text: m.text, why: m.why, effect: m.effect, back_on: m.back_on, ask: m.ask, tags: this.tags(m.tags),
        choices: options.map((o) => ({ ...this.moment(o, [], undefined), if: o.condition, day: undefined, status: undefined, state: undefined, ...(o.status === "done" ? { chosen: true } : {}) })),
      }),
      ...(event && m.end_day === null ? { end: null } : {}),
    };
  }

  routine(r: RoutineRow): Record<string, unknown> {
    const { name } = this.labels.get(r.type);
    const { days, or_days, times, when, group, optional, aim, content: how, exercises: steps } = this.reader.session(r);
    return { ...filled({ title: r.title, activity: name, days, or_days, times, when, group, optional, aim, how, steps, figures: this.figures(r.figures) }), ...(r.every === 1 ? {} : { every: r.every }) };
  }

  /** `read` goes with a change of what the person wrote themselves. */
  note(n: NoteRow): Record<string, unknown> {
    return { id: n.id, ...filled({ topic: n.code === "other" ? "" : (n.code ?? n.topic), title: n.title, text: n.text, recall: n.recall, from: n.from_day, to: n.to_day, back_on: n.back_on, ended: n.ended, tags: this.tags(n.tags), ...(n.author === "person" ? { written_by: "the person", read: n.version } : {}) }) };
  }

  /** `worth`: what one of it gives, such as a portion of a dish. */
  label(l: Label, worth: Figure[] = []): Record<string, unknown> {
    const { on: _on, side: _side, ...shown } = l.card;
    const parents = Map.groupBy(l.parents.map((p) => this.labels.get(p.id)), (p) => p.kind);
    return { id: l.id, kind: l.kind, name: l.name, ...filled({ also: l.aliases, area: l.area, unit: l.unit, daily: l.daily, in: Object.fromEntries([...parents].map(([kind, all]) => [kind, all.map((p) => p.name)])), card: shown, figures: this.figures(worth) }) };
  }

  /** A session free within the week has both once it is done: when it could be, and when it was. */
  private days({ start_day, end_day, on_day, done_on }: MomentRow, event: boolean): object {
    if (event) return { start: start_day, ...(end_day === start_day ? {} : { end: end_day }) };
    return start_day === end_day ? { day: on_day } : { ...(done_on ? { day: done_on } : {}), start: start_day, end: end_day };
  }

  private figures(rows: Figure[]): Record<string, Amount> {
    return Object.fromEntries(rows.map((v) => [this.labels.get(v.measure).name, amountOf(v)]));
  }

  /** By the name of the exercise, the dish or the part of the body, set by set when they differ. */
  private of(rows: FigureRow[]): Record<string, unknown> {
    const detail = (all: FigureRow[]) => {
      const named = Object.fromEntries(all.filter((v) => !this.reader.oneSet(v)).map((v) => [DOSE[this.labels.get(v.measure).code ?? ""] ?? this.labels.get(v.measure).name, amountOf(v)]));
      return named.reps !== undefined && typeof named.sets === "number" && named.sets > 1 ? { ...named, reps: each(named.reps, named.sets) } : named;
    };
    return Object.fromEntries([...Map.groupBy(rows, (v) => v.of!)].map(([of, all]) => {
      const parts = [...Map.groupBy(all, (v) => v.part)];
      return [this.labels.get(of).name, parts.some(([part]) => part !== null) ? parts.map(([, one]) => detail(one)) : detail(all)];
    }));
  }

  private tags(ids: number[]): Record<string, string[]> {
    return Object.fromEntries([...Map.groupBy(ids.map((id) => this.labels.get(id)), (l) => l.kind)].map(([kind, all]) => [kind, all.map((l) => l.name)]));
  }
}

export const written = async (store: Store) => new Written(await store.labels(), await store.reader(), await store.routines());
