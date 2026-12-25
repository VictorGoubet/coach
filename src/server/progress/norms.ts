type Sex = "female" | "male";
type Points = readonly (readonly [number, number])[];

/** A straight line between known points, flat beyond the first and the last. */
function between(points: Points, x: number): number {
  if (x <= points[0]![0]) return points[0]![1];
  for (let i = 1; i < points.length; i++) {
    const [[x0, y0], [x1, y1]] = [points[i - 1]!, points[i]!];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return points.at(-1)![1];
}

/** What a body burns lying still all day, in kcal: Mifflin and St Jeor, 1990. Off by about 10 % for one person. */
export const restingEnergy = (weight: number, height: number, age: number, sex: Sex) => 10 * weight + 6.25 * height - 5 * age + (sex === "male" ? 5 : -161);
/** What a day without sport multiplies it by. */
export const DAILY_LIFE = { "mostly seated": [1.3, 1.5], "mostly on their feet": [1.5, 1.8] } as const;

/** Where someone stands: the share of people they are ahead of, when it is known, and their points out of 100. */
export interface Standing {
  ahead: number | null;
  score: number;
}
/** The same points for the same rarity, whatever is measured: someone in the middle gets 30, one in a hundred gets 70. */
const RARITY: Points = [[0, 0], [5, 6], [25, 20], [50, 30], [75, 42], [90, 52], [95, 60], [99, 70]];
/** `known` goes from the lowest share of people to the highest. Past its end, points climb straight to the best in the world. */
function standing(value: number, known: Points, best: number): Standing {
  const way = Math.sign(best - known[0]![0]);
  const x = value * way;
  const shares: Points = known.map(([v, share]) => [v * way, share]);
  const [last, share] = shares.at(-1)!;
  const ahead = between(shares, x);
  return { ahead: Math.min(99, Math.max(1, Math.round(ahead))), score: x <= last ? between(RARITY, ahead) : between([[last, between(RARITY, share)], [best * way, 100]], x) };
}

/** VO2 max at the 40th, 60th, 80th and 95th percentiles, by decade from 20 to 79. The Cooper Institute, as printed in Garmin's manuals. */
const VO2_MAX: Record<Sex, number[][]> = {
  male: [[41.7, 45.4, 51.1, 55.4], [40.5, 44, 48.3, 54], [38.5, 42.4, 46.4, 52.5], [35.6, 39.2, 43.4, 48.9], [32.3, 35.5, 39.5, 45.7], [29.4, 32.3, 36.7, 42.1]],
  female: [[36.1, 39.5, 43.9, 49.6], [34.4, 37.8, 42.4, 47.4], [33, 36.3, 39.7, 45.3], [30.1, 33, 36.7, 41.1], [27.5, 30, 33, 37.8], [25.9, 28.1, 30.9, 36.7]],
};
/** The best cyclists, skiers and runners, near 90 for men and 75 for women, next to the 95th percentile of their twenties. */
const VO2_BEST: Record<Sex, number> = { male: 1.6, female: 1.5 };
export function vo2Standing(value: number, age: number, sex: Sex): Standing {
  const [p40, p60, p80, p95] = VO2_MAX[sex][Math.min(5, Math.max(0, Math.floor(age / 10) - 2))] as [number, number, number, number];
  // Outside the table, the spread between the 40th and the 60th goes on.
  const step = p60 - p40;
  return standing(value, [[p40 - 2 * step, 5], [p40 - step, 20], [p40, 40], [p60, 60], [p80, 80], [p95, 95], [p95 + step, 99]], p95 * VO2_BEST[sex]);
}

/** Healthy share of fat, from Gallagher et al., 2000. */
export const healthyFat = (age: number, sex: Sex): [number, number] =>
  sex === "male" ? (age < 40 ? [8, 20] : age < 60 ? [11, 22] : [13, 25]) : age < 40 ? [21, 33] : age < 60 ? [23, 34] : [24, 36];

/** The middle of fat-free mass over height squared, from Schutz et al., 2002. */
export const LEAN_INDEX: Record<Sex, number> = { male: 18.9, female: 15.4 };

/** From weight and height alone: Deurenberg et al., 1991. Two people out of three are within 4 points. */
export const fatFromBmi = (bmi: number, age: number, sex: Sex) => 1.2 * bmi + 0.23 * age - (sex === "male" ? 10.8 : 0) - 5.4;

/** From a tape measure, in centimetres: Hodgdon and Beckett, 1984. */
export function fatFromTape({ waist, neck, hips }: { waist?: number | undefined; neck?: number | undefined; hips?: number | undefined }, height: number, sex: Sex): number | null {
  if (!waist || !neck || (sex === "female" && !hips)) return null;
  const around = waist - neck + (sex === "female" ? hips! : 0);
  if (around <= 0) return null;
  const density = sex === "male" ? 1.0324 - 0.19077 * Math.log10(around) + 0.15456 * Math.log10(height) : 1.29579 - 0.35004 * Math.log10(around) + 0.221 * Math.log10(height);
  return 495 / density - 450;
}

/** Share of fat of the leanest 5, 10, 25, 50, 75 and 95 %, before 40, before 60 and after: NHANES 1999-2004, by X-ray (Borrud et al., 2010). */
const FAT: Record<Sex, number[][]> = {
  male: [[15.5, 17.4, 21.2, 26.1, 30.4, 37.2], [19.3, 21.5, 25.2, 28.5, 32.2, 37.7], [22, 24.2, 27.3, 30.7, 34.4, 39.6]],
  female: [[25.8, 28.4, 32.5, 37.8, 42.9, 49.8], [28.5, 31.8, 36.4, 41, 45.1, 50.7], [32.3, 34.9, 38.9, 42.8, 46.2, 50.7]],
};
/** The best is the lean end of what is healthy: leaner than that gains nothing, then costs points. */
export function fatStanding(fat: number, age: number, sex: Sex): Standing {
  const [low] = healthyFat(age, sex);
  const [p5, p10, p25, p50, p75, p95] = FAT[sex][age < 40 ? 0 : age < 60 ? 1 : 2] as [number, number, number, number, number, number];
  const found = standing(fat, [[p95 + 10, 0], [p95, 5], [p75, 25], [p50, 50], [p25, 75], [p10, 90], [p5, 95]], low);
  return fat < low ? { ...found, score: between([[low - 8, 0], [low - 3, 100]], fat) } : found;
}

/** Fat-free mass over height squared (Schutz et al., 2002). The best are open bodybuilders at the level of Mr and Ms Olympia. */
const LEAN: Record<Sex, { known: Points; best: number }> = {
  male: { known: [[14.5, 0], [16.8, 5], [18, 25], [18.9, 50], [19.8, 75], [21.1, 95], [22, 99]], best: 32 },
  female: { known: [[12, 0], [13.8, 5], [15.4, 50], [17.6, 95], [18.5, 99]], best: 26 },
};
export const leanStanding = (index: number, sex: Sex) => standing(index, LEAN[sex].known, LEAN[sex].best);

/** Minutes a week, from the 661,137 adults of Arem et al., 2015, counted as moderate effort. The best train twenty hours. */
export const activityStanding = (minutes: number) => standing(minutes, [[0, 0], [113, 34], [225, 60], [338, 78], [600, 96]], 1200);

/** As a watch sees it: 92,457 people in Quer et al., 2020. The best are endurance champions. */
const HEART: Record<Sex, Points> = {
  male: [[95, 0], [80, 2.5], [72.6, 16], [65, 50], [57.4, 84], [50, 97.5]],
  female: [[97, 0], [82, 2.5], [75, 16], [67.5, 50], [60, 84], [53, 97.5]],
};
export const heartStanding = (beats: number, sex: Sex) => standing(beats, HEART[sex], 38);

/** Weeks with two active days or more, out of the last 52. Only time gives them all. */
export const regularityScore = (weeks: number) => between([[0, 0], [12, 45], [26, 70], [52, 100]], weeks);
/** Hours a night. What is good for people, not what is rare. */
export const sleepScore = (hours: number) => between([[4, 0], [5, 15], [6, 40], [7, 75], [8, 100], [9, 100], [10.5, 60]], hours);
