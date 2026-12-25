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

/** VO2 max at the 40th, 60th, 80th and 95th percentiles, by decade from 20 to 79. The Cooper Institute, as printed in Garmin's manuals. */
const VO2_MAX: Record<Sex, number[][]> = {
  male: [[41.7, 45.4, 51.1, 55.4], [40.5, 44, 48.3, 54], [38.5, 42.4, 46.4, 52.5], [35.6, 39.2, 43.4, 48.9], [32.3, 35.5, 39.5, 45.7], [29.4, 32.3, 36.7, 42.1]],
  female: [[36.1, 39.5, 43.9, 49.6], [34.4, 37.8, 42.4, 47.4], [33, 36.3, 39.7, 45.3], [30.1, 33, 36.7, 41.1], [27.5, 30, 33, 37.8], [25.9, 28.1, 30.9, 36.7]],
};
export function vo2Percentile(value: number, age: number, sex: Sex): number {
  const [p40, p60, p80, p95] = VO2_MAX[sex][Math.min(5, Math.max(0, Math.floor(age / 10) - 2))] as [number, number, number, number];
  // Outside the table, the spread between the 40th and the 60th goes on.
  const step = p60 - p40;
  return Math.round(between([[p40 - 2 * step, 5], [p40 - step, 20], [p40, 40], [p60, 60], [p80, 80], [p95, 95], [p95 + step, 99]], value));
}

/** Healthy share of fat, from Gallagher et al., 2000. */
export const healthyFat = (age: number, sex: Sex): [number, number] =>
  sex === "male" ? (age < 40 ? [8, 20] : age < 60 ? [11, 22] : [13, 25]) : age < 40 ? [21, 33] : age < 60 ? [23, 34] : [24, 36];

/** Median fat-free mass over height squared, from Schutz et al., 2002. */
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

/** Points out of 100. The body gets them all in the leaner half of what is healthy, and loses them below as well as above. */
export function fatScore(fat: number, [low, high]: [number, number]): number {
  return between([[low - 6, 0], [low - 2, 60], [low, 100], [(low + high) / 2, 100], [high, 65], [high + 8, 25], [high + 18, 0]], fat);
}
export const leanScore = (index: number, sex: Sex) => between([[0.8, 5], [0.9, 28], [1, 50], [1.1, 75], [1.2, 92], [1.3, 100]], index / LEAN_INDEX[sex]);
/** Minutes a week. The World Health Organization asks for 150 to 300. */
export const activityScore = (minutes: number) => between([[0, 0], [75, 28], [150, 50], [300, 80], [450, 95], [600, 100]], minutes);
export const sleepScore = (hours: number) => between([[4, 0], [5, 25], [6, 60], [7, 95], [7.5, 100], [9, 100], [10.5, 60]], hours);
export const heartScore = (beats: number) => between([[45, 100], [52, 88], [60, 70], [70, 48], [80, 28], [95, 0]], beats);
