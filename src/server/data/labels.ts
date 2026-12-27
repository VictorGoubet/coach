import { LANGUAGES, type WatchKey } from "../../languages/index.ts";
import { same } from "../training/names.ts";
import type { MeasureRow } from "./model.ts";
import type { LayoutSpec, Reduction } from "./schemas.ts";
import { normal } from "./vocabulary.ts";

/** Those the application reads. The coach can make any other: "shoes", "partner". */
type KnownKind = "activity" | "meal" | "event" | "log" | "measure" | "exercise" | "muscle" | "dish" | "food" | "place" | "topic" | "feeling" | "effort";
export type Kind = KnownKind | (string & {});
export type Area = "sport" | "food" | "body" | "life";

/** What is true of a label whatever the moment: how to show it, or what an exercise or a dish is. */
export interface Card {
  layout?: LayoutSpec | null;
  description?: string;
  /** A measure that is never added up from one sport to another. */
  apart?: boolean;
  gear?: string;
  /** The usual exercise of which this one is the same on another machine. */
  on?: string;
  load?: number | [number, number];
  per_hand?: boolean;
  picture?: string;
  note?: string;
  more?: Record<string, string | number>;
  portion?: string;
  side?: "left" | "right" | "both";
}
/** A name the person uses, of any kind. */
export interface Label {
  id: number;
  kind: Kind;
  name: string;
  key: string;
  code: string | null;
  aliases: string[];
  area: Area | null;
  unit: string | null;
  daily: Reduction | null;
  card: Card;
  /** What it counts for, the main ones first. */
  parents: { id: number; main: boolean }[];
}

export const LABELS_QUERY = `
  SELECT l.id, l.kind, l.name, l.key, l.code, l.aliases, l.area, l.unit, l.daily, l.card,
         (SELECT coalesce(json_agg(json_build_object('id', i.parent, 'main', i.main) ORDER BY i.main DESC, i.parent), '[]'::json) FROM label_in i WHERE i.label = l.id) AS parents
  FROM label l ORDER BY l.id`;

/** Every name there is, read once. */
export class Labels {
  readonly all: Label[];
  private readonly numbered: Map<number, Label>;
  private readonly children: Map<number, number[]>;
  private readonly families = new Map<number, Set<number>>();

  constructor(all: Label[]) {
    this.all = all;
    this.numbered = new Map(all.map((l) => [l.id, l]));
    this.children = new Map();
    for (const l of all) for (const p of l.parents) if (p.main) this.children.set(p.id, [...(this.children.get(p.id) ?? []), l.id]);
  }
  get(id: number): Label {
    return this.numbered.get(id)!;
  }
  coded(kind: Kind, code: string): Label | undefined {
    return this.all.find((l) => l.kind === kind && l.code === code);
  }
  ofKind(kind: Kind): Label[] {
    return this.all.filter((l) => l.kind === kind);
  }
  /** By its name, whatever the case, the accents and the plural, or by another one it goes by. */
  find(kind: Kind, name: string): Label | undefined {
    const all = this.ofKind(kind);
    const key = normal(name);
    return all.find((l) => l.key === key) ?? all.find((l) => l.aliases.some((a) => normal(a) === key)) ?? all.find((l) => [l.name, ...l.aliases].some((n) => same(n, name)));
  }
  /** Itself, and all that counts for it. */
  within(id: number): Set<number> {
    let found = this.families.get(id);
    if (!found) {
      found = new Set([id]);
      for (const one of found) for (const child of this.children.get(one) ?? []) found.add(child);
      this.families.set(id, found);
    }
    return found;
  }
  /** What it counts for, among that kind. */
  parents(label: Label, kind: Kind): Label[] {
    return label.parents.map((p) => this.get(p.id)).filter((p) => p.kind === kind);
  }
}

/** A measure, of something when it says of what: what a figure is asked by. */
export const measureId = (measure: number, of: number | null) => (of === null ? String(measure) : `${measure}-${of}`);
export const refOf = (id: string): { measure: number; of: number | null } => {
  const [measure, of] = id.split("-").map(Number);
  return { measure: measure!, of: of ?? null };
};

/** The sets of a muscle go by a name of their own: they come from those of its exercises. */
export function measureRow(labels: Labels, measure: Label, of: Label | null, language: keyof typeof LANGUAGES): MeasureRow {
  const muscle = of?.kind === "muscle" && measure.code === "exercise_sets";
  const code = muscle ? "muscle_sets" : measure.code;
  const works = of?.kind === "exercise" && measure.code === "exercise_sets" ? labels.parents(of, "muscle")[0] : undefined;
  return {
    id: measureId(measure.id, of?.id ?? null), code: code as WatchKey | null, name: muscle ? LANGUAGES[language].watch.measures.muscle_sets : measure.name, subject: of?.name ?? null, unit: measure.unit!,
    description: measure.card.description ?? "", aliases: (of ?? measure).aliases, daily: measure.daily!, area: measure.area, part: works?.code ?? works?.name ?? null,
  };
}
