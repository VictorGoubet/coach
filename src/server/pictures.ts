import { CATALOG } from "./catalog.ts";
import { UserError } from "./schemas.ts";

/** One commit of the collection, so that a picture never changes. */
const HOME = "https://cdn.jsdelivr.net/gh/yuhonas/free-exercise-db@a304abf2afcf2d2e89db658431f2a1ae52b5ebf1/exercises";

const words = (name: string) => name.normalize("NFD").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").map((w) => (w.length > 3 && !w.endsWith("ss") ? w.replace(/s$/, "") : w));
/** What nobody says when they mean the plain exercise. */
const PLAIN: Record<string, number> = { medium: 0, grip: 0, barbell: 0.5, dumbbell: 1, standing: 1, machine: 1, cable: 1, seated: 1 };
/** Common names the collection words differently. */
const COMMON: Record<string, string> = {
  "lat pulldown": "Wide-Grip_Lat_Pulldown", "triceps pressdown": "Triceps_Pushdown", "lateral raise": "Side_Lateral_Raise", fly: "Butterfly", flye: "Butterfly",
  "chest fly": "Butterfly", "pec fly": "Butterfly", "pec deck": "Butterfly", "dumbbell fly": "Dumbbell_Flyes", crunch: "Crunches", "kettlebell swing": "One-Arm_Kettlebell_Swings",
  "incline dumbbell bench press": "Incline_Dumbbell_Press", dip: "Dips_-_Triceps_Version", "back extension": "Hyperextensions_Back_Extensions", "leg raise": "Hanging_Leg_Raise",
  core: "Plank", hyperextension: "Hyperextensions_Back_Extensions", "box jump": "Front_Box_Jump",
  "barbell row": "Bent_Over_Barbell_Row", "back squat": "Barbell_Squat", "front squat": "Front_Barbell_Squat", "calf raise": "Standing_Calf_Raises",
};

export interface Picture {
  id: string;
  /** As the sources write it, empty when it is not one of those followed. */
  muscle: string;
}
const ALL = Object.entries(CATALOG).flatMap(([muscle, ids]) => ids.split(" ").map((id) => ({ id, muscle, words: words(id) })));
const USUAL = new Map(Object.entries(COMMON).map(([name, id]) => [words(name).join(" "), id]));
const BY_ID = new Map(ALL.map((p) => [p.id, p]));

/** The picture whose name holds every word asked, with as little else as possible. */
export function pictureOf(asked: string): Picture | null {
  const wanted = words(asked);
  const exact = BY_ID.get(asked) ?? BY_ID.get(USUAL.get(wanted.join(" ")) ?? "");
  if (exact) return exact;
  const joined = wanted.join("");
  if (joined.length < 3) return null;
  let best: { picture: Picture; extra: number } | null = null;
  for (const p of ALL) {
    const left = wanted.every((w) => p.words.includes(w)) ? p.words.filter((w) => !wanted.includes(w)) : p.words.join("") === joined ? [] : null;
    if (!left) continue;
    const extra = left.reduce((sum, w) => sum + (PLAIN[w] ?? 3), 0);
    // One word alone names the exercise only when it comes last: a "hang" is not a "hang snatch".
    if (wanted.length === 1 && p.words.filter((w) => PLAIN[w] !== 0).at(-1) !== wanted[0] && p.words.join("") !== joined) continue;
    if (!best || extra < best.extra) best = { picture: p, extra };
  }
  return best && best.extra <= 3 ? best.picture : null;
}

/** Names close to what was asked, for the coach to choose from. */
export function closePictures(asked: string): string[] {
  const wanted = words(asked);
  return ALL.map((p) => ({ id: p.id, hits: wanted.filter((w) => p.words.includes(w)).length - p.words.length / 20 }))
    .filter((p) => p.hits > 0.5).sort((a, b) => b.hits - a.hits).slice(0, 6).map((p) => p.id);
}

/** Read through the platform: nobody else learns what this person trains. */
export async function readPicture(id: string, frame: string, get: typeof fetch): Promise<ArrayBuffer> {
  if (!BY_ID.has(id) || !["0", "1"].includes(frame)) throw new UserError("Unknown picture.", 404);
  const found = await get(`${HOME}/${id}/${frame}.jpg`, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!found?.ok) throw new UserError("The pictures do not answer.", 503);
  return found.arrayBuffer();
}
