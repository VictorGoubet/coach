import { type Language, LANGUAGES, LANGUAGE_CODES } from "../../languages/index.ts";
import type { Card, Kind, Label, Labels } from "../data/labels.ts";
import { type LayoutSpec, UserError } from "../data/schemas.ts";
import { MEASURES, codeOf, normal, subjectName, wordOf } from "../data/vocabulary.ts";
import { renamed } from "../page/layout.ts";
import { muscleKey, picture } from "../training/cards.ts";
import { kindOf, near, same } from "../training/names.ts";
import { closePictures } from "../training/pictures.ts";
import { putFigures } from "./figures.ts";
import type { LabelInput } from "./grammar.ts";
import { USED, type Write, add, erase, final, log, put, relabel, set } from "./history.ts";

type Given = Partial<Pick<Label, "code" | "aliases" | "area" | "unit" | "daily" | "card">> & { in?: Label[] };

export const known = async (w: Write): Promise<Labels> => (w.known ??= await w.store.labels());
/** Tells the coach something, once. */
export function tell(w: Write, what: string, item: unknown): void {
  const all = w.tell.get(what) ?? [];
  if (!all.some((x) => JSON.stringify(x) === JSON.stringify(item))) w.tell.set(what, [...all, item]);
}

const AREAS: Partial<Record<Kind, Label["area"]>> = { activity: "sport", meal: "food", exercise: "sport", dish: "food", food: "food", muscle: "body", place: "body" };
const TOPIC_AREAS: Record<string, Label["area"]> = { sport: "sport", nutrition: "food" };
const coded = (kind: Kind, name: string) => {
  if (kind !== "activity" && kind !== "exercise" && kind !== "muscle") return codeOf(kind, name);
  const own = codeOf(kind, name);
  const code = kindOf(name);
  return own ?? (code in LANGUAGES.en.watch.subjects && code.startsWith("muscle_") === (kind === "muscle") ? code : null);
};

/** By its name, by another one, or by what the application calls it. */
export async function find(w: Write, kind: Kind, name: string): Promise<Label | undefined> {
  const labels = await known(w);
  const code = coded(kind, name);
  return labels.find(kind, name) ?? (code ? labels.coded(kind, code) : undefined);
}

async function create(w: Write, kind: Kind, name: string, { in: parents = [], ...given }: Given): Promise<Label> {
  const labels = await known(w);
  const code = given.code === undefined ? coded(kind, name) : given.code;
  const area = given.area ?? (kind === "measure" ? MEASURES[code ?? ""]?.area : kind === "topic" ? TOPIC_AREAS[code ?? ""] : AREAS[kind]) ?? null;
  if (w.author === "coach") {
    const close = labels.ofKind(kind).filter((l) => near(l.name, name) && !parents.some((p) => p.id === l.id)).map((l) => l.name);
    if (close.length) tell(w, "close_names", { created: name, kind, close: close.slice(0, 5) });
  }
  const id = await add(w, "label", {
    kind, name, key: normal(name), code: code && !labels.coded(kind, code) ? code : null, aliases: given.aliases ?? [], area, unit: given.unit ?? null, daily: given.daily ?? null,
    card: { ...(kind === "measure" && MEASURES[code ?? ""]?.apart ? { apart: true } : {}), ...given.card },
  });
  for (const [i, p] of parents.entries()) await put(w, "label_in", { label: id, parent: p.id, main: i === 0 });
  w.known = undefined;
  return (await known(w)).get(id);
}

/** What goes by this name, made if it is new. What the application calls it takes the word of the person. */
export async function named(w: Write, kind: Kind, name: string, given: Given = {}): Promise<Label> {
  const code = kind === "measure" ? null : codeOf(kind, name);
  return (await find(w, kind, name)) ?? (code === normal(name) ? own(w, kind, code) : create(w, kind, name, given));
}
/** Something the application knows, in the words of the person. */
export async function own(w: Write, kind: Kind, code: string): Promise<Label> {
  const labels = await known(w);
  const found = labels.coded(kind, code);
  if (found) return found;
  const name = wordOf(kind, code, (await w.store.person()).language);
  const given = { code, ...(kind === "measure" ? { unit: MEASURES[code]!.unit, daily: MEASURES[code]!.daily } : {}) };
  return labels.find(kind, name) ?? create(w, kind, name, given);
}

/** A measure has its unit before its first figure, unless the application knows it. */
export async function measure(w: Write, name: string): Promise<Label> {
  const found = await find(w, "measure", name);
  if (found) return found;
  const code = codeOf("measure", name);
  if (code && code in MEASURES) return own(w, "measure", code);
  const all = (await known(w)).ofKind("measure");
  const words = new Set(normal(name).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length > 2));
  const close = all.filter((m) => normal([m.name, ...m.aliases].join(" ")).split(/[^\p{L}\p{N}]+/u).some((x) => words.has(x)));
  const list = (close.length ? close : all).slice(0, 20).map((m) => m.name).join(", ");
  throw new UserError(`Unknown measure: "${name}". ${list ? `${close.length ? "Close" : "Existing"} measures: ${list}. ` : ""}Use an existing one, or declare it in "labels" in the same save, with its unit and \`daily\`.`);
}

/** The exercise, which works a muscle. On another machine than the usual one, it is one of its own next to it: the same load on two machines says nothing. */
export async function exercise(w: Write, name: string, gear?: string): Promise<Label> {
  const labels = await known(w);
  let usual = await find(w, "exercise", name);
  if (!usual) {
    const muscle = muscleKey({ name });
    usual = await create(w, "exercise", name, { in: muscle ? [await ownMuscle(w, muscle)] : [] });
    if (!muscle && w.author !== "source") tell(w, "muscle_unknown", name);
  }
  if (!gear) return usual;
  if (usual.card.on) usual = labels.find("exercise", usual.card.on) ?? usual;
  if (!usual.card.gear) await set(w, "label", usual.id, { card: { ...usual.card, gear } });
  if (same(usual.card.gear ?? gear, gear)) return usual;
  const other = `${usual.name} (${gear})`;
  const [main] = (await known(w)).parents(usual, "muscle");
  const there = labels.find("exercise", other);
  if (there) return there;
  const made = await create(w, "exercise", other, { code: null, card: { gear, on: usual.name }, in: main ? [main] : [] });
  await put(w, "label_in", { label: made.id, parent: usual.id, main: false });
  w.known = undefined;
  return (await known(w)).get(made.id);
}
/** The muscle of that code, in the words of the person. */
export const ownMuscle = async (w: Write, code: string) => (await known(w)).coded("muscle", code) ?? create(w, "muscle", subjectName(code, (await w.store.person()).language), { code });

/** A part of the body, on its side when they say which. */
async function place(w: Write, name: string): Promise<Label> {
  const found = await find(w, "place", name);
  if (found) return found;
  for (const l of LANGUAGE_CODES)
    for (const [side, said] of Object.entries(LANGUAGES[l].pain.said) as ["left" | "right" | "both", string[]][])
      for (const words of said) {
        const [all, one] = [normal(name).split(" "), normal(words).split(" ")];
        const at = all.findIndex((_, i) => one.every((x, n) => all[i + n] === x));
        if (at < 0 || all.length === one.length) continue;
        const whole = await named(w, "place", name.trim().split(/\s+/).toSpliced(at, one.length).join(" "));
        const labels = await known(w);
        return labels.ofKind("place").find((p) => p.card.side === side && p.parents.some((x) => x.id === whole.id)) ?? create(w, "place", name, { card: { side }, in: [whole] });
      }
  return create(w, "place", name, {});
}

const THINGS = ["exercise", "dish", "place", "food", "activity", "muscle"] as const satisfies Kind[];
/** What a figure is of: a name keeps the kind it has, a new one takes the usual kind there. */
export async function thing(w: Write, name: string, usual: "exercise" | "dish" | "place"): Promise<Label> {
  for (const kind of [usual, ...THINGS.filter((k) => k !== usual)]) {
    const found = await find(w, kind, name);
    if (found) return found;
  }
  return usual === "exercise" ? exercise(w, name) : usual === "place" ? place(w, name) : named(w, "dish", name);
}

/** The labels given by kind. The kinds not named stay as they are. */
export async function tagged(w: Write, tags: Record<string, string[]>): Promise<{ kinds: string[]; ids: number[] }> {
  const ids: number[] = [];
  for (const [kind, names] of Object.entries(tags)) for (const name of names) ids.push((kind === "place" ? await place(w, name) : kind === "exercise" ? await exercise(w, name) : await named(w, kind, name)).id);
  return { kinds: Object.keys(tags), ids: [...new Set(ids)] };
}
export async function putTags(w: Write, owner: "moment" | "note", id: number, tags: Record<string, string[]>): Promise<void> {
  const { kinds, ids } = await tagged(w, tags);
  await w.db.all(`DELETE FROM tag USING label l WHERE l.id = tag.label AND tag.${owner} = ? AND l.kind IN (SELECT jsonb_array_elements_text(?::jsonb))`, id, JSON.stringify(kinds));
  for (const label of ids) await put(w, "tag", { label, [owner]: id });
}

/** The key `labels`: what a name stands for, and what is true of it whatever the day. */
export async function saveLabel(w: Write, input: LabelInput): Promise<void> {
  const kind = input.kind;
  const name = input.name;
  let label = await find(w, kind, name);
  if (input.remove) {
    if (!label) throw new UserError(`No ${kind} is called "${name}".`, 404);
    if (await w.db.get(`SELECT 1 FROM label WHERE id = ? AND ${USED}`, label.id)) throw new UserError(`"${label.name}" still names something of theirs, so it stays. \`rename\` it, or \`merge\` it into another one.`);
    return erase(w, "label", label.id);
  }
  const builtIn = kind === "measure" ? MEASURES[codeOf(kind, name) ?? ""] : undefined;
  if (!label) {
    if (kind === "measure" && !(input.daily ?? builtIn?.daily)) throw new UserError(`New measure "${name}": say in "daily" how to sum up a day with several values. sum for a distance or calories, mean for a body weight, max for a load.`);
    if (kind === "measure" && input.unit === undefined && !builtIn) throw new UserError(`New measure "${name}": give its \`unit\`, "" when it has none.`);
    label = kind === "exercise" && !input.in?.muscle ? await exercise(w, name) : kind === "place" ? await place(w, name)
      : await create(w, kind, name, kind === "measure" ? { unit: input.unit ?? builtIn!.unit, daily: input.daily ?? builtIn!.daily } : {});
  } else if (kind === "measure" && input.unit !== undefined && input.unit !== label.unit) throw new UserError(`"${label.name}" is already followed in "${label.unit}". Convert the values to this unit.`);
  if (kind !== "measure" && (input.unit !== undefined || input.daily !== undefined)) throw new UserError(`"${name}": only a measure has a \`unit\` and a \`daily\`.`);

  const labels = await known(w);
  const taken = input.rename === undefined ? undefined : labels.find(kind, input.rename);
  if (taken && taken.id !== label.id) throw new UserError(`Another ${kind} is already called "${taken.name}". To make them one: \`merge\`.`);
  const title = input.rename ?? label.name;
  const aliases = input.also === null ? [] : [...label.aliases, ...(input.also ?? []), ...(input.rename === undefined ? [] : [label.name])];
  const { layout, ...facts } = input.card ?? {};
  const card = Object.fromEntries(Object.entries({ ...label.card, ...facts }).filter(([, v]) => v !== null)) as Card;
  if (layout !== undefined) card.layout = layout && (await laidOut(w, layout));
  await set(w, "label", label.id, {
    name: title, key: normal(title), aliases: [...new Set(aliases)].filter((a) => normal(a) !== normal(title)), card, area: input.area === undefined ? label.area : input.area, ...(input.daily ? { daily: input.daily } : {}),
  });
  if (kind === "measure" && title !== label.name) await inLayouts(w, (n) => (normal(n) === label.key ? title : n));
  if (input.in) await inside(w, label, input.in);
  if (input.figures) await putFigures(w, { of: label.id }, input.figures, "estimated");
  for (const other of input.merge ?? []) await merge(w, kind, other, label.id);
  if (kind === "exercise" && (facts.picture !== undefined || !label.card.picture)) {
    const found = picture({ name: title, ...(card.picture ? { picture: card.picture } : {}) });
    if (found) tell(w, "pictures_chosen", { name: title, picture: found.id });
    else if (card.picture) tell(w, "pictures_not_found", { name: title, close: closePictures(card.picture) });
  }
}

/** The names of a layout as the measures go by them. Those the application knows need no figure yet. */
async function laidOut(w: Write, layout: LayoutSpec): Promise<LayoutSpec> {
  const names = new Map<string, string>();
  renamed(layout, (name) => { names.set(name, name); return name; });
  for (const name of names.keys()) names.set(name, (await measure(w, name)).name);
  return renamed(layout, (name) => names.get(name)!);
}

/** What it counts for, among the kinds given. The first is the main one, unless nothing counts for it that way. */
async function inside(w: Write, label: Label, parents: Record<string, string[]>): Promise<void> {
  await log(w, "label", label.id);
  for (const [kind, names] of Object.entries(parents)) {
    await w.db.all("DELETE FROM label_in USING label p WHERE p.id = label_in.parent AND label_in.label = ? AND p.kind = ?", label.id, kind);
    for (const [i, name] of names.entries()) {
      const parent = kind === "muscle" ? await muscle(w, name) : await named(w, kind, name);
      if (parent.id === label.id || (await known(w)).within(label.id).has(parent.id)) throw new UserError(`"${label.name}" cannot be in "${parent.name}": that one is already in it.`);
      await w.db.all("INSERT INTO label_in (label, parent, main) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", label.id, parent.id, i === 0);
    }
  }
  w.known = undefined;
}
async function muscle(w: Write, name: string): Promise<Label> {
  const code = kindOf(name);
  return code.startsWith("muscle_") ? ownMuscle(w, code) : named(w, "muscle", name);
}

/** Two names of one thing: all that went by the first goes by the second. */
async function merge(w: Write, kind: Kind, name: string, into: number): Promise<void> {
  const labels = await known(w);
  const [from, kept] = [labels.find(kind, name), labels.get(into)];
  if (!from || from.id === into) throw new UserError(`Cannot merge: no other ${kind} is called "${name}".`);
  if (from.unit !== kept.unit) throw new UserError(`Cannot merge: different units (${from.unit}, ${kept.unit}).`);
  await final(w, "label", into);
  await relabel(w.db, from.id, into);
  await w.db.all("DELETE FROM change WHERE kind = 'label' AND ref = ? AND was IS NOT NULL", from.id);
  for (const [table, column] of [["value", "measure"], ["value", "of"], ["moment", "type"], ["routine", "type"], ["step", "thing"], ["note", "topic"]] as const) await w.db.all(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`, into, from.id);
  for (const column of ["measure", "of"] as const)
    await w.db.all(`UPDATE target t SET ${column} = ? WHERE ${column} = ? AND NOT EXISTS (SELECT 1 FROM target o WHERE o.goal IS NOT DISTINCT FROM t.goal AND o.per IS NOT DISTINCT FROM t.per AND o.measure = ${column === "measure" ? "?" : "t.measure"} AND o.of IS NOT DISTINCT FROM ${column === "of" ? "?" : "t.of"})`, into, from.id, into);
  await w.db.all("INSERT INTO tag (label, moment, note) SELECT ?, moment, note FROM tag WHERE label = ? ON CONFLICT DO NOTHING", into, from.id);
  await w.db.all("UPDATE label_in i SET parent = ? WHERE parent = ? AND label <> ? AND NOT EXISTS (SELECT 1 FROM label_in o WHERE o.label = i.label AND o.parent = ?)", into, from.id, into, into);
  if (kind === "measure") await inLayouts(w, (n) => (normal(n) === from.key ? kept.name : n));
  await w.db.all("DELETE FROM label WHERE id = ?", from.id);
  w.known = undefined;
  const aliases = [...kept.aliases, from.name, ...from.aliases].filter((a, i, list) => normal(a) !== kept.key && list.indexOf(a) === i);
  await set(w, "label", into, { aliases, ...(kept.code ? {} : { code: from.code }) });
}
/** The ways to show an activity name measures: they follow when one changes its name. */
async function inLayouts(w: Write, name: (n: string) => string): Promise<void> {
  for (const l of (await known(w)).all) if (l.card.layout) await set(w, "label", l.id, { card: { ...l.card, layout: renamed(l.card.layout, name) } });
}

/** What the application knows takes its name in the new language, unless they gave it another. The name of before still works. */
export async function translate(w: Write, language: Language): Promise<void> {
  const nameIn = (l: Label, to: Language) => (codeOf(l.kind, l.code!) || l.kind === "measure" ? wordOf(l.kind, l.code!, to) : subjectName(l.code!, to));
  const words = new Map<string, string>();
  for (const l of (await known(w)).all) {
    if (!l.code || !LANGUAGE_CODES.some((x) => normal(nameIn(l, x)) === l.key)) continue;
    const name = nameIn(l, language);
    const labels = await known(w);
    if (normal(name) === l.key || labels.ofKind(l.kind).some((o) => o.id !== l.id && o.key === normal(name))) continue;
    if (l.kind === "measure") words.set(l.key, name);
    await set(w, "label", l.id, { name, key: normal(name), aliases: [...new Set([...l.aliases.filter((a) => normal(a) !== normal(name)), l.name])] });
  }
  if (words.size) await inLayouts(w, (n) => words.get(normal(n)) ?? n);
}
