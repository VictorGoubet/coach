import { inflateRawSync } from "node:zlib";

/** The kinds of exercise, in the order of the FIT format. */
const CATEGORIES = [
  "BENCH_PRESS", "CALF_RAISE", "CARDIO", "CARRY", "CHOP", "CORE", "CRUNCH", "CURL", "DEADLIFT", "FLYE", "HIP_RAISE", "HIP_STABILITY", "HIP_SWING", "HYPEREXTENSION",
  "LATERAL_RAISE", "LEG_CURL", "LEG_RAISE", "LUNGE", "OLYMPIC_LIFT", "PLANK", "PLYO", "PULL_UP", "PUSH_UP", "ROW", "SHOULDER_PRESS", "SHOULDER_STABILITY", "SHRUG", "SIT_UP",
  "SQUAT", "TOTAL_BODY", "TRICEPS_EXTENSION", "WARM_UP", "RUN",
];
const SET = 225;
const LARGEST = 40 * 1024 * 1024;

/** One set as the watch saw it. */
export interface WatchSet {
  exercise: string;
  reps?: number;
  kg?: number;
  seconds?: number;
  rest_after?: number;
}

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

/** How dense the session was: true whatever the watch thinks the exercises were. */
export function rhythmOf(sets: WatchSet[]) {
  return {
    sets: sets.length,
    median_seconds_per_set: median(sets.flatMap((s) => s.seconds ?? [])),
    median_seconds_of_rest: median(sets.flatMap((s) => s.rest_after ?? [])),
  };
}

/** The first file of a zip archive. */
function unzipped(zip: Buffer): Buffer {
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0) return zip;
  const entry = zip.readUInt32LE(end + 16);
  const [method, size, local] = [zip.readUInt16LE(entry + 10), zip.readUInt32LE(entry + 20), zip.readUInt32LE(entry + 42)];
  const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const content = zip.subarray(start, start + size);
  return method === 0 ? content : inflateRawSync(content, { maxOutputLength: LARGEST });
}

/** The sets kept in the file of an activity: the only place where Garmin gives them one by one. */
export function setsOf(file: Buffer): WatchSet[] {
  const fit = unzipped(file);
  if (fit.toString("latin1", 8, 12) !== ".FIT") return [];
  const found: WatchSet[] = [];
  const shapes = new Map<number, { global: number; big: boolean; fields: { number: number; size: number }[]; size: number }>();
  const end = Math.min(fit.length, fit[0]! + fit.readUInt32LE(4));
  for (let at = fit[0]!; at < end; ) {
    const header = fit[at++]!;
    const compressed = (header & 0x80) !== 0;
    const type = compressed ? (header >> 5) & 3 : header & 15;
    if (!compressed && header & 0x40) {
      const big = fit[at + 1] === 1;
      const global = big ? fit.readUInt16BE(at + 2) : fit.readUInt16LE(at + 2);
      const read = (from: number) => Array.from({ length: fit[from]! }, (_, i) => ({ number: fit[from + 1 + 3 * i]!, size: fit[from + 2 + 3 * i]! }));
      const fields = read(at + 4);
      at += 5 + 3 * fields.length;
      const own = header & 0x20 ? read(at) : [];
      if (header & 0x20) at += 1 + 3 * own.length;
      shapes.set(type, { global, big, fields, size: [...fields, ...own].reduce((sum, f) => sum + f.size, 0) });
      continue;
    }
    const shape = shapes.get(type);
    if (!shape) return found;
    if (shape.global === SET) {
      const values = new Map<number, number>();
      let place = at;
      for (const { number, size } of shape.fields) {
        const width = number === 0 ? 4 : number === 5 ? 1 : 2;
        const value = size < width ? undefined : width === 1 ? fit[place] : shape.big ? fit.readUIntBE(place, width) : fit.readUIntLE(place, width);
        if (value !== undefined && value !== 2 ** (8 * width) - 1) values.set(number, value);
        place += size;
      }
      const seconds = Math.round((values.get(0) ?? 0) / 1000);
      if (values.get(5) === 1)
        found.push({
          exercise: CATEGORIES[values.get(7) ?? -1] ?? "UNKNOWN",
          ...(values.get(3) ? { reps: values.get(3)! } : {}), ...(values.get(4) ? { kg: Math.round((values.get(4)! / 16) * 10) / 10 } : {}), ...(seconds ? { seconds } : {}),
        });
      else if (seconds && found.length) found.at(-1)!.rest_after = (found.at(-1)!.rest_after ?? 0) + seconds;
    }
    at += shape.size;
  }
  return found;
}
