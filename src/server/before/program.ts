import { isDeepStrictEqual } from "node:util";
import type { Row } from "../data/load.ts";
import type { Exercise } from "../data/schemas.ts";
import { normal } from "../data/vocabulary.ts";
import { addDays, dayNumber, weekStart } from "../time.ts";
import type { Fresh } from "./fresh.ts";
import { type Names, ownMeasure } from "./names.ts";
import type { OldProgram, OldSession } from "./read.ts";

/** A session of the program, from the day it was decided to the last day it held. */
export interface Routine {
  id: number;
  /** The first of its versions: its place in a week keeps the number of that one. */
  root: number;
  session: OldSession;
  type: number;
  from: string;
  to: string | null;
}

/** "45 min", "1 h 15", "45 à 60 min": from and to, in minutes. Null when it says anything else. */
export function minutesOf(words: string): [number, number] | null {
  const parts = normal(words).replace(/^(environ|about|around|~|≈) ?/, "").split(/ ?(?:-|–|\ba\b|\bto\b|\bou\b|\bor\b) ?/);
  const one = (part: string, hours: boolean): number | null => {
    const found = /^(?:(\d+(?:[.,]\d+)?) ?(?:h|heures?|hours?|hr?s?) ?)?(?:(\d+) ?(min|mn|minutes?|')?)?$/.exec(part);
    if (!found || !part) return null;
    const [, h, m, unit] = found;
    if (h === undefined && !unit && hours) return Number(m) * 60;
    return Number((h ?? "0").replace(",", ".")) * 60 + Number(m ?? 0);
  };
  const last = parts.at(-1)!;
  if (parts.length > 2 || !/[a-z']/.test(last)) return null;
  const inHours = /^\d+(?:[.,]\d+)? ?(?:h|heures?|hours?|hr?s?)$/.test(last);
  const found = parts.map((p) => one(p, inHours));
  if (found.some((x) => x === null)) return null;
  const [low, high] = [found[0]!, found.at(-1)!];
  return low > 0 && low <= high ? [low, high] : null;
}

/** "10 km", "8 à 10 km": from and to, in kilometres. */
function kilometresOf(words: string): [number, number] | null {
  const found = /^(?:(\d+(?:[.,]\d+)?) ?(?:km)? ?(?:-|–|a|to) ?)?(\d+(?:[.,]\d+)?) ?km$/.exec(normal(words));
  const [low, high] = [found?.[1] ?? found?.[2], found?.[2]].map((n) => Number(n?.replace(",", "."))) as [number, number];
  return low > 0 && low <= high ? [low, high] : null;
}

/** How long in words is a planned figure when it can be read, in time or in distance, and otherwise stays in the instructions. */
export function durationOf(c: Fresh, names: Names, words: string | null | undefined): { figure: Row | null; words: string | null } {
  if (!words) return { figure: null, words: null };
  const [span, far] = [minutesOf(words), kilometresOf(words)];
  const [code, unit, read] = span ? (["duration", "min", span] as const) : (["distance", "km", far] as const);
  if (!read) return { figure: null, words };
  const { measure, times } = ownMeasure(c, code, c.words.watch.measures[code], { unit, daily: "sum", card: span ? {} : { apart: true } });
  const [low, high] = read.map((x) => x * times) as [number, number];
  return { figure: { measure: measure.id, of: null, value: (low + high) / 2, low: low < high ? low : null, high: low < high ? high : null, trust: "planned" }, words: null };
}

export const stepsOf = (names: Names, exercises: Exercise[]): Row[] =>
  exercises.flatMap(({ or = [], ...first }, rank) =>
    [first, ...or.map((o) => (typeof o === "string" ? { name: o } : o))].map(({ name, ...dose }, choice) => ({ rank, choice, thing: names.exercise(name, dose.gear).id, dose })));

const paragraphs = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join("\n\n");
export const howOf = (content: string | null | undefined, duration: string | null) => paragraphs(duration, content);

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
/** A program in words: what it is, then one title for each thing it says. */
function wordsOf(c: Fresh, { summary, blocks, phases }: OldProgram): string {
  const loose = (phases ?? []).filter((p) => !p.from && !p.to);
  return paragraphs(
    summary,
    ...(loose.length ? [`## ${c.words.labels.phases}\n\n${loose.map((p) => `- ${[p.title, p.text].filter(Boolean).join(" : ").replaceAll("\n", " ")}`).join("\n")}`] : []),
    ...(blocks ?? []).map((b) => `## ${b.title}\n\n${
      b.type === "text" ? b.body.replace(/^## /gm, "### ")
      : b.type === "list" ? b.items.map((i) => `- ${i.replaceAll("\n", " ")}`).join("\n")
      : [b.columns, b.columns.map(() => "---"), ...b.rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n")}`),
  );
}

/** Each version of the program closes the sessions it changed and opens the new ones. What did not change goes on. */
export function program(c: Fresh, names: Names): { inForce: (title: string, day: string) => Routine | undefined; phases: Row[] } {
  const routines: Routine[] = [];
  const open = new Map<string, Routine>();
  let note: { id: number; row: Row } | undefined;
  for (const [i, { spec, why, at }] of c.old.program.entries()) {
    const decided = c.dayOf(at);
    const day = i === 0 && spec.from && spec.from < decided ? spec.from : decided;
    const save = c.save(at, "coach");
    const now = new Set<string>();
    const met = new Map<string, number>();
    for (const [rank, session] of (spec.sessions ?? []).entries()) {
      // Two sessions of one title are two: from now on, a title names only one.
      const nth = met.get(normal(session.title)) ?? 0;
      met.set(normal(session.title), nth + 1);
      const key = `${normal(session.title)}/${nth}`;
      const before = open.get(key);
      now.add(key);
      if (before && isDeepStrictEqual(before.session, session)) {
        c.rows.routine[before.id - 1]!.rank = rank;
        continue;
      }
      const { figure, words } = durationOf(c, names, session.duration);
      const type = names.type(session.type ?? "");
      const row: Row = {
        was: before?.id ?? null, type: type.id, title: nth ? `${session.title} (${nth + 1})` : session.title, aim: session.aim ?? "", how: howOf(session.content, words), days: session.days ?? [], other_days: session.or_days ?? [],
        times: session.times ?? null, every: session.group ? null : 1, turn: 0, rhythm: session.when ?? "", part: session.group ?? "", optional: session.optional ?? false, rank, why, from_day: day, to_day: null,
      };
      const own = (id: number) => {
        for (const step of stepsOf(names, session.exercises ?? [])) c.add("step", { routine: id, moment: null, ...step });
        // From tomorrow on: the days before never counted it.
        if (figure) c.add("value", { ...figure, moment: null, routine: id, day: addDays(c.today, 1), part: null, source: null });
      };
      // Changed the day it was decided, it was never of use: the last one is the good one.
      if (before?.from === day) {
        const id = before.id;
        c.log(save, "routine", id, { row: { ...c.rows.routine[id - 1]! } });
        for (const table of ["step", "value"] as const) c.rows[table].splice(0, Infinity, ...c.rows[table].filter((x) => x.routine !== id).map((x, n) => ({ ...x, id: n + 1 })));
        c.rows.routine[id - 1] = { id, ...row, was: c.rows.routine[id - 1]!.was };
        own(id);
        Object.assign(before, { session, type: type.id });
        continue;
      }
      if (before) close(before, day, save);
      const id = c.add("routine", row);
      own(id);
      c.log(save, "routine", id, null);
      const routine = { id, root: before?.root ?? id, session, type: type.id, from: day, to: null };
      routines.push(routine);
      open.set(key, routine);
    }
    for (const [key, routine] of open)
      if (!now.has(key)) {
        close(routine, day, save);
        if (why) c.rows.routine[routine.id - 1]!.why = why;
        open.delete(key);
      }
    const row: Row = {
      topic: c.own("topic", "program").id, title: spec.title, key: normal(spec.title), text: wordsOf(c, spec), recall: "session",
      from_day: spec.from ?? null, to_day: spec.to ?? null, back_on: null, ended: null, to_check: false,
    };
    if (!note) {
      note = { id: c.add("note", row), row };
      c.log(save, "note", note.id, null);
    } else if (!isDeepStrictEqual(note.row, row)) {
      c.log(save, "note", note.id, { row: note.row });
      note.row = row;
      c.rows.note[note.id - 1] = { id: note.id, ...row };
    }
  }
  const given = new Set([...c.rows.routine.map((r) => r.why), ...c.rows.change.filter((x) => x.kind === "routine").map((x) => (x.was as { row: Row } | null)?.row.why)]);
  c.leave("a reason to change the words of the program", new Set(c.old.program.map((p) => p.why).filter((why) => why && !given.has(why))).size);

  const last = c.old.program.at(-1)?.spec;
  const phases = (last?.phases ?? []).filter((p) => p.from || p.to).map((p) => {
    const start = p.from ?? last!.from ?? c.dayOf(c.old.program[0]!.at);
    return { type: c.own("event", "phase", { area: "sport" }).id, title: p.title, start_day: p.to && p.to < start ? p.to : start, end_day: p.to ?? null, status: "planned", text: p.text ?? "" };
  });

  const dated = new Set(c.old.program.slice(0, -1).flatMap((p) => (p.spec.phases ?? []).filter((x) => x.from || x.to).map((x) => JSON.stringify([x.title, x.from, x.to]))));
  for (const p of last?.phases ?? []) dated.delete(JSON.stringify([p.title, p.from, p.to]));
  c.leave("a phase of an earlier version of the program", dated.size);

  function close(routine: Routine, day: string, save: number) {
    const row = c.rows.routine[routine.id - 1]!;
    c.log(save, "routine", routine.id, { row: { ...row } });
    row.to_day = routine.to = addDays(day, -1);
  }
  return {
    phases,
    inForce: (title, day) => {
      const all = routines.filter((r) => normal(r.session.title) === normal(title));
      const live = all.filter((r) => r.from <= day && (r.to === null || r.to >= day));
      return live.find((r) => r.session.days?.includes(dayNumber(day))) ?? live[0] ?? all.findLast((r) => r.from <= day) ?? all[0];
    },
  };
}

/** The places a session of the program has in a week, in order. */
export function placesOf({ session }: Routine, day: string): { start: string; end: string }[] {
  const monday = weekStart(day);
  if (session.group) return [];
  if (session.days?.length) return session.days.map((n) => ({ start: addDays(monday, n - 1), end: addDays(monday, n - 1) }));
  return Array.from({ length: session.times ?? 1 }, () => ({ start: monday, end: addDays(monday, 6) }));
}
