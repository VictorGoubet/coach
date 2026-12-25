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
export const DAILY_LIFE = { seated: [1.3, 1.5], standing: [1.5, 1.8] } as const;

/** Where someone stands: the share of people they are ahead of, and their points out of 100. */
export interface Standing {
  ahead: number;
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

/** The most lifted once on a bench, as times their own weight, by the weakest 5, 20, 40, 60, 80 and 95 %, under 20 then by decade to 60 and more: the Cooper Institute. */
const BENCH: Record<Sex, number[][]> = {
  male: [[0.76, 0.89, 1.06, 1.19, 1.34, 1.76], [0.72, 0.88, 0.99, 1.14, 1.32, 1.63], [0.65, 0.78, 0.88, 0.98, 1.12, 1.35], [0.59, 0.72, 0.8, 0.88, 1, 1.2], [0.53, 0.63, 0.71, 0.79, 0.9, 1.05], [0.49, 0.57, 0.66, 0.72, 0.82, 0.94]],
  female: [[0.41, 0.53, 0.58, 0.65, 0.77, 0.88], [0.44, 0.51, 0.59, 0.7, 0.8, 1.01], [0.39, 0.47, 0.53, 0.6, 0.7, 0.82], [0.35, 0.43, 0.5, 0.54, 0.62, 0.77], [0.31, 0.39, 0.44, 0.48, 0.55, 0.68], [0.26, 0.38, 0.43, 0.47, 0.54, 0.72]],
};
/** Champions without equipment press about 2.6 times their weight, or twice for women, next to the 95th percentile of their twenties. */
const BENCH_BEST: Record<Sex, number> = { male: 1.6, female: 2 };
export function strengthStanding(ratio: number, age: number, sex: Sex): Standing {
  const row = BENCH[sex][Math.min(5, Math.max(0, Math.floor(age / 10) - 1))]!;
  return standing(ratio, [[row[0]! / 2, 0], ...row.map((v, i): [number, number] => [v, [5, 20, 40, 60, 80, 95][i]!])], row[5]! * BENCH_BEST[sex]);
}

export type LiftPart = "push" | "pull" | "legs";
/** The lift each part is said in, and what it is worth for one kilo on the bench. */
export const SAID_IN: Record<LiftPart, Record<Sex, number>> = { push: { male: 1, female: 1 }, pull: { male: 0.9, female: 0.91 }, legs: { male: 1.35, female: 1.53 } };
export interface Lift {
  part: LiftPart;
  /** What the same person lifts, for one kilo on the bench: the middle of what the users of Strength Level lift, men of 80 kg and women of 60 kg. */
  bench: Record<Sex, number>;
  /** Two when the figure is for one dumbbell out of two. */
  hands: 0 | 1 | 2;
  /** Their own weight is lifted too. */
  body?: true;
}
const lift = (part: Lift["part"], male: number, female: number, hands: Lift["hands"] = 1): Lift => ({ part, bench: { male, female }, hands });
/** By the picture of the exercise, so that any name in any language counts. */
export const LIFTS: Record<string, Lift> = {
  "Barbell_Bench_Press_-_Medium_Grip": lift("push", 1, 1), "Bench_Press_-_Powerlifting": lift("push", 1, 1),
  "Barbell_Incline_Bench_Press_-_Medium_Grip": lift("push", 0.89, 0.83),
  Dumbbell_Bench_Press: lift("push", 0.41, 0.4, 2), Incline_Dumbbell_Press: lift("push", 0.4, 0.4, 2),
  Barbell_Shoulder_Press: lift("push", 0.63, 0.66), Standing_Military_Press: lift("push", 0.63, 0.66), Dumbbell_Shoulder_Press: lift("push", 0.32, 0.32, 2),
  "Close-Grip_Barbell_Bench_Press": lift("push", 0.95, 0.98), Decline_Barbell_Bench_Press: lift("push", 1.06, 1.06), Seated_Barbell_Military_Press: lift("push", 0.72, 0.64),
  "Dips_-_Chest_Version": { ...lift("push", 1.35, 1.64), body: true }, "Dips_-_Triceps_Version": { ...lift("push", 1.35, 1.64), body: true },
  Pullups: { ...lift("pull", 1.15, 1.47), body: true }, "Chin-Up": { ...lift("pull", 1.15, 1.47), body: true }, Weighted_Pull_Ups: { ...lift("pull", 1.15, 1.47), body: true },
  Bent_Over_Barbell_Row: lift("pull", 0.9, 0.91), "One-Arm_Dumbbell_Row": lift("pull", 0.44, 0.45, 0),
  "T-Bar_Row_with_Handle": lift("pull", 0.84, 0.89), "Bent_Over_Two-Dumbbell_Row": lift("pull", 0.44, 0.45, 2),
  "Wide-Grip_Lat_Pulldown": lift("pull", 0.87, 0.98), "Close-Grip_Front_Lat_Pulldown": lift("pull", 0.87, 0.98), "V-Bar_Pulldown": lift("pull", 0.87, 0.98), Underhand_Cable_Pulldowns: lift("pull", 0.87, 0.98),
  Seated_Cable_Rows: lift("pull", 0.89, 0.96),
  Goblet_Squat: lift("legs", 0.42, 0.55, 0), Dumbbell_Lunges: lift("legs", 0.31, 0.38, 2), Dumbbell_Rear_Lunge: lift("legs", 0.31, 0.38, 2), Split_Squat_with_Dumbbells: lift("legs", 0.34, 0.43, 2),
  "Stiff-Legged_Dumbbell_Deadlift": lift("legs", 0.45, 0.57, 2), Sumo_Deadlift: lift("legs", 1.78, 1.98),
  Barbell_Squat: lift("legs", 1.35, 1.53), Barbell_Full_Squat: lift("legs", 1.35, 1.53), Front_Barbell_Squat: lift("legs", 1.06, 1.28),
  Barbell_Deadlift: lift("legs", 1.58, 1.83), Romanian_Deadlift: lift("legs", 1.28, 1.43), Barbell_Hip_Thrust: lift("legs", 1.52, 2.13),
};

/** Jump height in centimetres at the 5th, 20th, 40th, 50th, 60th, 80th and 95th percentiles, by decade from 20 to 69, arms free: Hoffmann et al., 2019. */
const JUMP: Record<Sex, number[][]> = {
  male: [[31.5, 40, 45.7, 48, 50.3, 55.3, 61.9], [28.8, 36.3, 41.4, 43.5, 45.5, 50.2, 56.2], [26.2, 32.5, 36.9, 38.8, 40.6, 44.9, 50.5], [23.4, 28.5, 32.3, 33.9, 35.6, 39.3, 44.5], [19.9, 24, 27.1, 28.5, 29.8, 33.1, 37.6]],
  female: [[22.2, 26.5, 29.9, 31.3, 32.8, 36.2, 41], [21, 25.4, 28.7, 30.2, 31.6, 35.1, 40], [19, 23.1, 26.3, 27.7, 29.1, 32.4, 37], [16.4, 20.2, 23.1, 24.4, 25.6, 28.6, 32.7], [14.1, 17.4, 20, 21.1, 22.2, 24.9, 28.5]],
};
/** The best jumpers, near 90 cm for men and 65 for women, next to the 95th percentile of their twenties. */
const JUMP_BEST: Record<Sex, number> = { male: 1.45, female: 1.6 };
const decade = (age: number, rows: number) => Math.min(rows - 1, Math.max(0, Math.floor(age / 10) - 2));
export function jumpStanding(height: number, age: number, sex: Sex): Standing {
  const row = JUMP[sex][decade(age, 5)]!;
  return standing(height, [[row[0]! / 2, 0], ...row.map((v, i): [number, number] => [v, [5, 20, 40, 50, 60, 80, 95][i]!])], row.at(-1)! * JUMP_BEST[sex]);
}

/** The mean and the spread of the grip of one hand, in kilos, by decade from 20 to 64: Kjaer et al., 2016. */
const GRIP: Record<Sex, [number, number][]> = {
  male: [[58, 10.3], [58.8, 9.6], [55.8, 8.1], [53.4, 7.8], [47.9, 9.8]],
  female: [[33.4, 6], [33.8, 6], [33.1, 5.6], [30.7, 6.1], [28.8, 5.2]],
};
/** The strongest hands, close to 100 kg for men and 65 for women. */
const GRIP_BEST: Record<Sex, number> = { male: 100, female: 65 };
export const gripStanding = (kilos: number, age: number, sex: Sex) => bell(kilos, GRIP[sex][decade(age, 5)]!, GRIP_BEST[sex]);

/** From a mean and a spread. */
function bell(value: number, [mean, spread]: [number, number], best: number): Standing {
  return standing(value, [[mean - 3 * spread, 0], ...([[-1.645, 5], [-0.674, 25], [0, 50], [0.674, 75], [1.645, 95], [2.326, 99]] as const).map(([z, share]): [number, number] => [mean + z * spread, share])], best);
}

/** The mean and the spread of two reaches, in centimetres, by decade from 20 to 64: 726 Norwegians, BMC Sports Sci Med Rehabil 8:37, 2016. */
const REACH: Record<"toes" | "back", Record<Sex, [number, number][]>> = {
  // Past the feet, which the paper puts at 23 cm.
  toes: {
    male: [[-2.2, 11], [-1.9, 12.2], [-2.8, 12.6], [-6.5, 11.8], [-6.2, 10.9]],
    female: [[1.4, 14.8], [6, 14.3], [-0.7, 13.1], [0.8, 10.6], [-0.9, 13.1]],
  },
  // How far the fingers overlap behind the back, the mean of both sides.
  back: {
    male: [[-0.2, 8.9], [-3.1, 10], [-7.7, 10.2], [-11, 10], [-16.6, 10.9]],
    female: [[1.1, 7.8], [1.8, 8], [-2.2, 8.7], [-5.2, 7.2], [-5.8, 8]],
  },
};
/** No record is kept of these: folded flat with the forearms past the feet, and one hand well past the other. */
const REACH_BEST = { toes: 50, back: 30 };
/** From there on, more range does nothing for health: the page asks for no more. */
export const REACH_ENOUGH = { toes: 10, back: 5 };
export const reachStanding = (part: "toes" | "back", reach: number, age: number, sex: Sex) => bell(reach, REACH[part][sex][decade(age, 5)]!, REACH_BEST[part]);

/**
 * The share of the speed of one hour kept over two, among 1,022 people who ran a marathon: worked out from how far each was from the time their shorter
 * race promised (Vickers and Vertosick, 2016). The best keep what Emig and Peltonen, 2020, found at the height of training.
 */
const STAMINA: Points = [[80, 0], [86.9, 5], [89.9, 25], [92.4, 50], [94.6, 75]];
export const STAMINA_BEST = 96.6;
/** Nineteen in twenty keep more: below, the long one was likely easy. */
export const STAMINA_FLOOR = STAMINA[1]![0];
export const staminaStanding = (share: number) => standing(share, STAMINA, STAMINA_BEST);

/** As a watch sees it: 92,457 people in Quer et al., 2020. The best are endurance champions. */
const HEART: Record<Sex, Points> = {
  male: [[95, 0], [80, 2.5], [72.6, 16], [65, 50], [57.4, 84], [50, 97.5]],
  female: [[97, 0], [82, 2.5], [75, 16], [67.5, 50], [60, 84], [53, 97.5]],
};
export const heartStanding = (beats: number, sex: Sex) => standing(beats, HEART[sex], 38);

/** The mean and the spread of a jump forward from standing, in centimetres, by five years from 20 to 64: Japan Sports Agency, 20,000 adults, 2025. */
const LONG_JUMP: Record<Sex, [number, number][]> = {
  male: [[224.7, 25.7], [222.7, 23.5], [216.9, 24.9], [210.3, 23.4], [203.3, 24], [196.8, 22.5], [189, 23.7], [182.9, 23.4], [173.1, 23.8]],
  female: [[168.5, 22.9], [164, 24.1], [159.2, 22.4], [153.6, 23], [149.3, 22.9], [144.8, 23.3], [140, 23.3], [135.6, 21.8], [129.3, 22.4]],
};
/** Close to the longest ever measured. */
const LONG_JUMP_BEST: Record<Sex, number> = { male: 370, female: 290 };
export const longJumpStanding = (jump: number, age: number, sex: Sex) => bell(jump, LONG_JUMP[sex][Math.min(8, Math.max(0, Math.floor(age / 5) - 4))]!, LONG_JUMP_BEST[sex]);

/** The mean and the spread of the power of the legs over five rises from a chair, in watts per kilo, by decade from 20 to 80 and more: Lookup 7+, 12,864 Italians, 2024. */
const CHAIR: Record<Sex, [number, number][]> = {
  male: [[5.93, 1.24], [5.64, 1.12], [5.47, 1.21], [5.1, 1.17], [4.58, 1.11], [4.07, 1.01], [3.57, 1.02]],
  female: [[5.43, 1.19], [5.27, 1.23], [4.86, 1.16], [4.36, 1.07], [3.84, 0.94], [3.27, 0.9], [2.82, 0.92]],
};
/** No record is kept: about three seconds. */
const CHAIR_BEST = 13;
/** In metres, what the study sat them on. */
const SEAT = 0.45;
export const chairStanding = (seconds: number, height: number, age: number, sex: Sex) =>
  bell((0.9 * 9.81 * (height / 200 - SEAT)) / (seconds * 0.1), CHAIR[sex][decade(age, 7)]!, CHAIR_BEST);

/** The mean and the spread of the speed over 50 m from standing at 18 and 19, in metres per second: Japan Sports Agency, 3,700 people, 2025. */
const SPRINT: Record<Sex, [number, number]> = { male: [6.74, 0.55], female: [5.47, 0.49] };
/** What is left of it by five years from 20 to 64, men and women together: 7,402 Koreans, PMC7835041. No study gives both the sex and the age. */
const SPRINT_LEFT = [1, 0.96, 0.92, 0.9, 0.87, 0.84, 0.81, 0.77, 0.69];
/** Over the first 50 m of the fastest 100 m. */
const SPRINT_BEST: Record<Sex, number> = { male: 9.1, female: 8.4 };
export const sprintStanding = (seconds: number, age: number, sex: Sex) => {
  const left = SPRINT_LEFT[Math.min(8, Math.max(0, Math.floor(age / 5) - 4))]!;
  const [mean, spread] = SPRINT[sex];
  return bell(50 / seconds, [mean * left, spread * left], SPRINT_BEST[sex]);
};

/** From the toes to the wall the knee still touches, in centimetres, at the 5th, 25th, 50th, 75th and 95th percentiles, by decade from 20 to 80 and more: McBride et al., 2026, as fitnessnorms.pages.dev prints it. */
const ANKLES: Record<Sex, number[][]> = {
  male: [[4.7, 8, 11, 13.2, 22.1], [4.3, 8.8, 11.2, 14, 20.5], [6.1, 8, 11, 14, 18], [4.9, 7.5, 10.4, 13.8, 17.8], [4.2, 7, 9.5, 10.6, 17.2], [2, 5.8, 7.4, 9.9, 11], [3.2, 5, 6.6, 8, 11.8]],
  female: [[4.7, 9.8, 11.3, 12.8, 17.9], [4.9, 9.8, 11.4, 13.8, 17.9], [4.6, 8.6, 10.4, 13, 14.5], [4, 7.5, 9.5, 11.5, 14.5], [2.2, 7, 8, 9, 13.8], [2, 5, 6.5, 8, 10.8], [0.3, 5, 5.7, 6.2, 10.8]],
};
const ANKLES_BEST = 28;
export const ANKLES_ENOUGH = 12;
export const anklesStanding = (reach: number, age: number, sex: Sex) =>
  standing(reach, [[-3, 0], ...ANKLES[sex][decade(age, 7)]!.map((v, i): [number, number] => [v, [5, 25, 50, 75, 95][i]!])], ANKLES_BEST);

/** Waist in percent of height at the 5th, 10th, 25th, 50th, 75th, 90th and 95th percentiles, by decade from 20 to 80 and more, worked out from the public files of NHANES 2015-2018. */
const WAIST: Record<Sex, number[][]> = {
  male: [[41.2, 42.8, 46, 51.7, 60, 66.8, 71], [45.1, 47.3, 51.5, 56.9, 63.4, 70.3, 75.7], [46.8, 49.4, 53.8, 58, 63.7, 70.6, 75.1], [47.3, 50.4, 54.4, 58.9, 64.7, 71.2, 75.5], [48.6, 51.9, 55.7, 60.5, 66.2, 71.8, 76.3], [50.2, 52.5, 57.4, 61.7, 66.3, 71.8, 76.7], [50.6, 53, 55.9, 61, 65.5, 71.1, 72.7]],
  female: [[42.6, 44.2, 47.2, 54.9, 64.5, 73.5, 77.4], [45.2, 46.9, 51, 58, 66.7, 75.4, 81.2], [46.8, 48.8, 52.8, 59.4, 67.8, 77.4, 82.6], [45.1, 48.5, 54.5, 60.4, 68.6, 76.5, 80.8], [47.6, 51.3, 55.7, 62.2, 70.1, 76.9, 81.5], [49.5, 52.4, 57.7, 64, 69.4, 76.2, 78.5], [49.7, 51.8, 57.4, 62.7, 68.2, 74.1, 77.2]],
};
/** Healthy from 40 to 50 % whatever the sex: NICE, NG246. Below, nothing is gained. */
export const HEALTHY_WAIST = 50;
const WAIST_BEST = 40;
export const waistStanding = (share: number, age: number, sex: Sex) =>
  standing(share, [[90, 0], ...WAIST[sex][decade(age, 7)]!.map((v, i): [number, number] => [v, [95, 90, 75, 50, 25, 10, 5][i]!]).reverse()], WAIST_BEST);
