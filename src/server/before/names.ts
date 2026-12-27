import { LANGUAGES, type WatchKey } from "../../languages/index.ts";
import type { Row } from "../data/load.ts";
import type { Exercise } from "../data/schemas.ts";
import { HEALTH, factor, isMeal as namedMeal, isNote, isRecalled, normal, nutrientCode, watchCode } from "../data/vocabulary.ts";
import { FIGURES, kindOf, optionsOf, same } from "../training/names.ts";
import type { Fresh, Label } from "./fresh.ts";
import type { OldMeasure } from "./read.ts";

/** Nothing was ever assumed of a meal, whatever its name. */
export const isMeal = ({ type, silence }: { type: string; silence?: string | undefined }) => silence === "unknown" || namedMeal({ type });

/** A measure the application knows: theirs when it goes by the same name and its unit can follow, otherwise one of its own. */
export function ownMeasure(c: Fresh, code: string, name: string, { unit, ...more }: { unit: string; daily: string; area?: Label["area"]; card?: Row }): { measure: Label; times: number } {
  const theirs = c.coded("measure", code) ?? c.ofKind("measure").find((l) => l.key === normal(name));
  const times = theirs ? factor(unit, theirs.unit!) : 1;
  return { measure: c.label("measure", times === null ? `${name} (${unit})` : (theirs?.name ?? name), { code, unit, ...more }), times: times ?? 1 };
}

/** A figure in one of these is what makes a session of an activity. */
const LASTING = ["min", "h", "km", "m"];

/** What is only counted on an exercise, unless it is said of a whole session. */
const LIFTED: (string | null)[] = [...Object.values(FIGURES).map((f) => f.key), "sets", "repetitions"];

/** What a measure of before became: a measure, and what it was about. */
export interface About {
  measure: Label;
  of: Label | null;
  factor: number;
  /** The sets of a muscle now come from those of its exercises. */
  muscle: boolean;
  /** The muscle its sets were counted for. */
  part: Label | null;
}

export interface Names {
  about: Map<number, About>;
  find: (name: string, subject?: string | null) => About | undefined;
  /** Its type decides what something is, for all of that type. */
  type: (type: string, more?: { silence?: "done" | "optional" | "unknown"; title?: string }) => Label;
  exercise: (name: string, gear?: string) => Label;
  muscle: (name: string) => Label;
  dish: (name: string) => Label;
  sets: () => Label;
}

/** Its name when all the others are taken by something else. */
export const aside = (m: OldMeasure) => `${m.name}${m.subject === null ? "" : ` (${m.subject})`} (${[m.unit, m.daily].filter(Boolean).join(", ")})`;

export function names(c: Fresh): Names {
  const { old } = c;
  const known = (key: WatchKey) => c.words.watch.measures[key];

  // --- activities, meals and the rest of a day -----------------------------
  const lasting = new Set(old.measure.filter((m) => LASTING.includes(m.unit)).map((m) => m.id));
  const gave = new Set(old.measure_value.filter((v) => lasting.has(v.measure_id)).map((v) => v.entry_id));
  const sessions = new Set([
    ...old.entry.filter((e) => e.auto !== "day" && gave.has(e.id)),
    ...old.planned.filter((p) => !isMeal(p) && !isNote(p)),
    ...old.program.flatMap((p) => (p.spec.sessions ?? []).map((s) => ({ type: s.type ?? "" }))),
  ].map((x) => normal(x.type)));
  const layouts = new Map(old.layout.map((l) => [normal(l.type), l.spec]));
  const type: Names["type"] = (name, { silence, title = "" } = {}) => {
    const kind = isMeal({ type: name, silence }) ? "meal" : isNote({ type: name }) || isRecalled({ type: name, title }) || !sessions.has(normal(name)) ? "log" : "activity";
    const card = layouts.has(normal(name)) ? { layout: layouts.get(normal(name)) } : {};
    if (!name) return c.own(kind, "other");
    const code = kindOf(name);
    return c.label(kind, name, { area: ({ meal: "food", log: null, activity: "sport" } as const)[kind], card, ...(kind === "activity" && code !== name ? { code } : {}) });
  };
  for (const e of old.entry) if (e.auto !== "day") type(e.type, e);
  for (const p of old.planned) type(p.type, p);
  for (const l of old.layout) type(l.type);

  // --- exercises and muscles -----------------------------------------------
  const muscle: Names["muscle"] = (name) => {
    const code = kindOf(name);
    const said = c.words.watch.subjects[code];
    return code.startsWith("muscle_") && said ? c.label("muscle", said, { code, area: "body" }) : c.label("muscle", name, { area: "body" });
  };
  const base = (name: string): Label => {
    const all = c.ofKind("exercise").filter((l) => l.card.on === undefined);
    const found = all.find((l) => l.key === normal(name)) ?? all.find((l) => [l.name, ...l.aliases].some((n) => same(n, name)));
    if (found) return c.also(found, [name]);
    const code = kindOf(name);
    return c.label("exercise", name, { area: "sport", ...(code in LANGUAGES.en.watch.subjects ? { code } : {}) });
  };
  /** The same load on two machines says nothing: another one than the usual is another exercise, next to it. */
  const exercise: Names["exercise"] = (name, gear) => {
    const usual = base(name);
    if (!gear) return usual;
    usual.card.gear ??= gear;
    if (same(usual.card.gear as string, gear)) return usual;
    const other = c.label("exercise", `${usual.name} (${gear})`, { area: "sport", card: { gear, on: usual.name } });
    c.inside(other, usual, false);
    const part = c.mainOf(usual.id, "muscle");
    if (part) c.inside(other, c.rows.label[part - 1] as unknown as Label, true);
    if (!c.report.other_gear.includes(other.name)) c.report.other_gear.push(other.name);
    return other;
  };
  for (const { name, data: { also = [], muscles = [], ...card } } of old.exercise) {
    const label = c.also(c.label("exercise", name, { area: "sport", card }), also);
    for (const [i, m] of muscles.entries()) c.inside(label, muscle(m), i === 0);
  }
  // The words of the program come before those of a watch.
  for (const s of old.program.at(-1)?.spec.sessions ?? []) for (const o of (s.exercises ?? []).flatMap((e: Exercise) => optionsOf(e))) base(o.name);

  const dish: Names["dish"] = (name) => c.ofKind("dish").find((l) => [l.name, ...l.aliases].some((n) => normal(n) === normal(name))) ?? c.label("dish", name, { area: "food" });
  for (const { name, data: { also = [], portion, note } } of old.dish) c.label("dish", name, { area: "food", aliases: also, card: { ...(portion ? { portion } : {}), ...(note ? { note } : {}) } });

  // --- measures ------------------------------------------------------------
  const about = new Map<number, About>();
  const uses = new Map<number, number>();
  for (const v of old.measure_value) uses.set(v.measure_id, (uses.get(v.measure_id) ?? 0) + 1);
  const keyOf = (m: OldMeasure) => {
    const said = [m.name, ...(m.subject === null ? m.aliases : [])];
    return watchCode(said) ?? nutrientCode(said);
  };
  const setsName = () => [...old.measure].find((m) => watchCode([m.name]) === "exercise_sets")?.name ?? known("exercise_sets");
  const sets: Names["sets"] = () => c.coded("measure", "exercise_sets") ?? c.label("measure", setsName(), { code: "exercise_sets", unit: "", daily: "sum" });

  const groups = [...Map.groupBy(old.measure, (m) => normal(m.name)).values()].map((all) => all.toSorted((a, b) => Number(a.subject !== null) - Number(b.subject !== null) || (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0)));
  // When two names stand for one figure, the usual one speaks for it.
  const usual = ([m]: OldMeasure[]) => { const key = keyOf(m!); return key !== null && key in c.words.watch.measures && normal(known(key as WatchKey)) === normal(m!.name); };
  const areaOf = (m: OldMeasure, key: string | null) => (key && nutrientCode([m.name, ...m.aliases]) ? "food" : m.domain && normal(m.domain) === "nutrition" ? "food" : (m.domain && normal(m.domain) === "body") || HEALTH.includes(key as WatchKey) ? "body" : null);
  for (const group of groups.toSorted((a, b) => Number(usual(b)) - Number(usual(a)))) {
    const [first] = group as [OldMeasure, ...OldMeasure[]];
    const key = keyOf(first);
    if (key === "muscle_sets") c.also(sets(), group.map((m) => m.name));
    for (const m of group) {
      if (m.domain && !["nutrition", "body"].includes(normal(m.domain))) c.leave("the domain of a measure");
      const part = m.part ? muscle(m.part) : null;
      if (key === "muscle_sets") {
        about.set(m.id, { measure: sets(), of: m.subject === null ? null : c.also(muscle(m.subject), m.aliases), factor: 1, muscle: m.subject !== null, part: null });
        continue;
      }
      const { name, code, times } = homeOf(m, first, key);
      const of = m.subject === null ? null : subject(m, key);
      const measure = c.label("measure", name, { unit: m.unit, daily: m.daily, area: areaOf(m, key), card: of?.kind === "activity" ? { apart: true } : {}, ...(code ? { code } : {}), aliases: m.subject === null ? m.aliases : [] });
      const said = m.description && (m.subject === null || group.length === 1 ? m.description : `${m.subject} : ${m.description}`);
      if (said) measure.card.description = [...new Set([measure.card.description, said].filter(Boolean))].join("\n");
      if (times !== 1 && !c.report.converted_units.includes(name)) c.report.converted_units.push(name);
      if (of?.kind === "exercise") {
        c.also(of, m.aliases);
        if (part && c.mainOf(of.id, "muscle") === undefined) c.inside(of, part, true);
      } else if (of) c.also(of, m.aliases);
      if ([...about.values()].some((a) => a.measure === measure && a.of === of && of !== null)) c.report.merged.push(`${name} / ${m.subject}`);
      about.set(m.id, { measure, of, factor: times, muscle: false, part });
    }
  }

  /** The measure it goes with, and by how much its figures change of unit. On its own when nothing leads from one to the other. */
  function homeOf(m: OldMeasure, first: OldMeasure, key: string | null): { name: string; code: string | null; times: number } {
    const own = m.subject === null ? m.name : `${m.name} (${m.subject})`;
    for (const [name, code] of [[first.name, key], [own, null]] as const) {
      const home = (code && c.coded("measure", code)) || c.ofKind("measure").find((l) => l.key === normal(name));
      const times = !home ? 1 : home.daily === m.daily ? factor(m.unit, home.unit!) : null;
      if (times !== null) return { name, code, times };
    }
    return { name: aside(m), code: null, times: 1 };
  }

  /** What a measure was about: a sport, an exercise, something to eat, a part of the body. */
  function subject(m: OldMeasure, key: string | null): Label {
    const name = m.subject!;
    const sport = c.ofKind("activity").find((l) => l.key === normal(name)) ?? c.ofKind("activity").find((l) => l.code !== null && l.code === kindOf(name));
    if (sport && !Object.values(FIGURES).some((f) => f.key === key)) return sport;
    const exercise = c.ofKind("exercise").some((l) => [l.name, ...l.aliases].some((n) => same(n, name)));
    if (exercise || m.unit === "kg" || LIFTED.includes(key)) return base(name);
    if (key !== null && key in LANGUAGES.en.watch.measures && !nutrientCode([m.name, ...m.aliases])) return c.label("activity", name, { area: "sport", ...(kindOf(name) !== name ? { code: kindOf(name) } : {}) });
    if (areaOf(m, key) === "food") return c.label("food", name, { area: "food" });
    if (areaOf(m, key) === "body") return c.label("place", name, { area: "body" });
    return LASTING.includes(m.unit) ? c.label("activity", name, { area: "sport" }) : base(name);
  }

  const find: Names["find"] = (name, subjectName) => {
    const [n, s] = [normal(name), normal(subjectName ?? "")];
    const found = old.measure.find((m) => normal(m.name) === n && normal(m.subject ?? "") === s)
      ?? old.measure.find((m) => (m.subject === null ? !s && m.aliases.some((a) => normal(a) === n) : normal(m.name) === n && m.aliases.some((a) => normal(a) === s)));
    return found && about.get(found.id);
  };
  return { about, find, type, exercise, muscle, dish, sets };
}
