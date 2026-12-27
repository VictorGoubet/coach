import type { Row } from "../data/load.ts";
import type { Author } from "../data/model.ts";
import { A_FACT, ITS_OWN, WRITTEN, codeOf, normal } from "../data/vocabulary.ts";
import type { Fresh, Label } from "./fresh.ts";
import type { Journal } from "./journal.ts";
import { type About, type Names, ownMeasure } from "./names.ts";

/** What life brought: a moment that lasts, with its pain as figures and its feeling as a label. */
export function events(c: Fresh): Map<number, number> {
  const found = new Map<number, number>();
  for (const e of c.old.event) {
    const type = e.type ? c.label("event", e.type) : c.own("event", "other");
    const moment = c.add("moment", {
      type: type.id, routine: null, title: e.title, start_day: e.start_day, end_day: e.end_day, status: "planned", text: e.note, effect: e.effect === "none" ? null : e.effect, back_on: e.ask_on, ask: e.ask,
    });
    found.set(e.id, moment);
    const tags = [...(e.feeling ? [c.own("feeling", e.feeling)] : []), ...areasOf(c, e.about)];
    if (e.pain) {
      const { place: name, side, levels } = e.pain;
      const whole = c.label("place", name, { area: "body" });
      const place = side ? c.label("place", `${name} ${c.words.pain.sides[side]}`, { area: "body", card: { side } }) : whole;
      c.inside(place, whole, true);
      const { measure: pain } = ownMeasure(c, "pain", c.words.labels.pain, { unit: "/10", daily: "max", area: "body" });
      for (const l of levels) c.add("value", { measure: pain.id, of: place.id, moment, routine: null, day: l.day, part: null, value: l.level, low: null, high: null, trust: "told", source: null });
      if (!levels.length) tags.push(place);
    }
    tag(c, tags, { moment });
  }
  return found;
}

const areasOf = (c: Fresh, about: "sport" | "nutrition" | "both" | null): Label[] => [
  ...(about === "sport" || about === "both" ? [c.own("topic", "sport", { area: "sport" })] : []),
  ...(about === "nutrition" || about === "both" ? [topicOf(c, "nutrition", { area: "food" })] : []),
];
const tag = (c: Fresh, labels: Label[], owner: { moment?: number; note?: number }) => {
  for (const label of new Set(labels)) c.rows.tag.push({ label: label.id, moment: null, note: null, ...owner });
};
/** The kinds of document are subjects the application knows. */
const topicOf = (c: Fresh, kind: string, more: Partial<Label> = {}): Label =>
  c.label("topic", (c.words.kinds as Record<string, string>)[kind] ?? kind, { ...(kind in c.words.kinds ? { code: kind } : {}), ...more });

/** "My goals": a title that adds nothing to where it stands. */
const SAYS_NOTHING = /^(?:(?:mes|tes|mon|ton|les?|my|your|the) )?(?:objectifs?|buts?|goals?)$/;

/** What is true, what was written, and the reviews of the morning. */
export function notes(c: Fresh): { document: Map<number, { kind: "note" | "goal"; ref: number }> } {
  const { old } = c;
  const taken = new Set(c.rows.note.map((n) => `${n.topic} ${n.key}`));
  const write = (topic: Label, title: string, row: Row): number => {
    let name = title;
    if (row.ended === null) {
      for (let n = 2; taken.has(`${topic.id} ${normal(name)}`); n++) name = `${title} (${n})`;
      taken.add(`${topic.id} ${normal(name)}`);
    }
    return c.add("note", { topic: topic.id, title: name, key: normal(name), from_day: null, to_day: null, back_on: null, to_check: false, ...row });
  };
  for (const t of old.trait) {
    const code = codeOf("topic", t.topic);
    const kept = [...WRITTEN, ...ITS_OWN].includes(code ?? "");
    c.leave("the subject of a fact, that of a text the application shows in a place of its own", kept ? 1 : 0);
    const note = write(t.topic && !kept ? c.label("topic", t.topic, code ? { code } : {}) : c.own("topic", "other"), t.name, { text: t.value, recall: "session", ended: null });
    tag(c, areasOf(c, t.about), { note });
    c.log(c.save(t.at, t.author), "note", note, null);
  }

  const document = new Map<number, { kind: "note" | "goal"; ref: number }>();
  const versions = Map.groupBy(old.document_version, (v) => v.document_id);
  // What they want in words goes with what they want.
  const wanted = old.document.filter((d) => d.kind === "goal" && d.active);
  if (wanted.length && !c.rows.goal.length) {
    const goal = c.add("goal", { rank: 0, title: wanted[0]!.title, text: "" });
    for (const t of c.rows.target) if (t.per === null) t.goal = goal;
  }
  for (const d of old.document) {
    const all = versions.get(d.id) ?? [];
    const text = all.at(-1)?.body ?? "";
    const last = all.length ? c.dayOf(all.at(-1)!.at) : c.today;
    const goal = wanted.includes(d);
    let ref = 1;
    if (goal) {
      const first = c.rows.goal[0]!;
      const named = normal(first.title as string) !== normal(d.title) && !SAYS_NOTHING.test(normal(d.title));
      first.text = [first.text, named && `## ${d.title}`, text].filter(Boolean).join("\n\n");
      c.leave("when to look at the goals in words again", d.review_on ? 1 : 0);
      c.leave("the days the goals in words hold", d.from_day || d.to_day ? 1 : 0);
      c.leave("goals in words marked as to write again", d.to_rewrite ? 1 : 0);
    } else ref = write(topicOf(c, d.kind), d.title, { text, recall: WRITTEN.includes(codeOf("topic", d.kind) ?? "") || text.length > A_FACT ? d.load : "always", from_day: d.from_day, to_day: d.to_day, back_on: d.review_on, ended: d.active ? null : last, to_check: d.to_rewrite });
    const kind = goal ? "goal" : "note";
    document.set(d.id, { kind, ref });
    for (const [i, v] of all.entries()) c.log(c.save(v.at, v.author as Author), kind, ref, i === 0 && !goal ? null : { row: { ...c.rows[kind][ref - 1]!, text: all[i - 1]?.body ?? "" } });
  }

  for (const m of old.morning) {
    const save = c.save(m.at, "coach");
    if (m.undone) c.rows.save[save - 1]!.undone = true;
    // An idea waits until the program changes.
    const settled = old.program.find((p) => p.at > m.at)?.at;
    if (m.text) c.log(save, "note", write(c.own("topic", "morning"), m.day, { text: m.text, recall: "search", from_day: m.day, to_day: m.day, ended: null }), null);
    if (m.idea) c.log(save, "note", write(c.own("topic", "idea", { area: "sport" }), m.day, { text: m.idea, recall: "session", from_day: m.day, ended: settled ? c.dayOf(settled) : null }), null);
  }
  return { document };
}

/** Where they want to get, next to why. */
export function goals(c: Fresh, names: Names): void {
  const { old } = c;
  const left = new Map(old.target.map((t) => [t.measure_id, t]));
  const put = (goal: number | null, about: About, more: Row) => {
    const [measure, of] = [about.measure.id, about.of?.id ?? null];
    if (c.rows.target.some((t) => t.goal === goal && t.measure === measure && t.of === of && t.per === (more.per ?? null))) return c.leave("a second target of the same measure");
    c.add("target", { goal, measure, of, low: null, high: null, better: null, per: null, by_day: null, start_day: c.today, ...more });
  };
  const figures = (about: About, t: (typeof old.target)[number]): Row => ({ low: t.value * about.factor, high: (t.max ?? t.value) * about.factor, per: t.per, by_day: t.by_day, start_day: t.start_day });
  for (const [rank, g] of (old.person[0]?.goals ?? []).entries()) {
    const goal = c.add("goal", { rank, title: g.title, text: "" });
    for (const { id, better } of g.measures) {
      const about = names.about.get(id);
      if (!about) continue;
      const target = old.target.find((t) => t.measure_id === id && t.per === null);
      if (target) left.delete(id);
      if (target || better) put(goal, about, { ...(target ? figures(about, target) : {}), better });
      else c.leave("a measure of a goal, without a target nor a direction");
    }
    if (g.strength) {
      const load = c.coded("measure", "exercise_load") ?? c.label("measure", c.words.watch.measures.exercise_load, { code: "exercise_load", unit: "kg", daily: "max" });
      put(goal, { measure: load, of: null, factor: 1, muscle: false, part: null }, { better: "up" });
    }
  }
  for (const [id, target] of left) {
    const about = names.about.get(id);
    if (about) put(null, about, figures(about, target));
  }
}

/** What belongs to a day or to a thing, and to no moment. */
export function facts(c: Fresh, names: Names): void {
  const { old } = c;
  const value = (row: Row) => c.add("value", { of: null, moment: null, routine: null, day: null, part: null, low: null, high: null, trust: "told", source: null, ...row });
  const height = old.person[0]?.height;
  if (height) {
    const { measure, times } = ownMeasure(c, "height", c.words.labels.height, { unit: "cm", daily: "last", area: "body" });
    value({ measure: measure.id, day: [c.today, ...old.message.map((m) => c.dayOf(m.at)), ...old.entry.map((e) => e.day)].sort()[0]!, value: height * times });
  }
  for (const d of old.day_coverage) {
    if (normal(d.domain) !== "nutrition") c.leave("how complete a day was, outside of food");
    else value({ measure: ownMeasure(c, "told", c.words.labels.told, { unit: "%", daily: "last", area: "food" }).measure.id, day: d.day, value: d.state === "complete" ? 100 : 50 });
  }
  for (const { name, data } of old.dish)
    for (const m of data.measures ?? []) {
      const about = names.find(m.name, m.subject);
      if (!about) {
        c.leave("a figure of a dish, of an unknown measure");
        continue;
      }
      value({ measure: about.measure.id, of: names.dish(name).id, value: m.value * about.factor, low: m.low === undefined ? null : m.low * about.factor, high: m.high === undefined ? null : m.high * about.factor, trust: "estimated" });
    }
}

/** What they said, and what came of it. */
export function messages(c: Fresh, journal: Journal, event: Map<number, number>, document: ReturnType<typeof notes>["document"]): void {
  const { old } = c;
  const links = Map.groupBy(old.message_link, (l) => l.message_id);
  const made = new Set<string>();
  const saves = new Map<string, number>();
  const refOf = (kind: string, ref: number) => {
    if (kind === "document") return document.get(ref);
    const moment = kind === "event" ? event.get(ref) : journal[kind as "entry" | "planned"].get(ref);
    return moment === undefined ? undefined : ({ kind: "moment", ref: moment } as const);
  };
  for (const m of old.message) {
    if (m.source === "watch") continue;
    const refs = [...new Map((links.get(m.id) ?? []).flatMap((l) => { const r = refOf(l.kind, l.ref); return r ? [[`${r.kind} ${r.ref}`, r] as const] : []; }))];
    // Messages that gave the same things were filed together.
    const key = refs.map(([k]) => k).sort().join();
    let save = key ? saves.get(key) : undefined;
    if (key && save === undefined) {
      saves.set(key, (save = c.save(m.at, "coach")));
      for (const [k, r] of refs) c.log(save, r.kind, r.ref, r.kind === "moment" && !made.has(k) ? null : {});
    }
    for (const [k] of refs) made.add(k);
    c.rows.message.push({ id: m.id, uid: m.uid, at: m.at, session: m.session, source: m.source, text: m.text, state: m.state, saves: save === undefined ? [] : [save] });
  }
}

export function photos(c: Fresh, journal: Journal): void {
  for (const p of c.old.photo) c.rows.photo.push({ id: p.id, mime: p.mime, day: p.day, caption: p.caption, moment: p.entry_id === null ? null : (journal.entry.get(p.entry_id) ?? null), created_at: p.created_at });
}
