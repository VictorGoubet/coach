import type { Activity, WatchDay, WatchSource, WatchValue } from "../data/model.ts";
import { UserError } from "../data/schemas.ts";
import { addDays, isDay, longDay } from "../time.ts";
import { type ExerciseFigure, FIGURES } from "../training/names.ts";
import { type WatchSet, rhythmOf, setsOf } from "./fit.ts";
import { describeActivities, describeActivity, describeSets, readAny } from "./garmin-text.ts";
import { type Connector, type Http, type Reader, RefusedKey, SourceError, call, collect, download } from "./source.ts";

/** Garmin's official, read-only API for one's own data: https://developer.garmin.com/gc-developer-program/personal/ */
const HOST = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
const TOKEN_MS = 22 * 60 * 60_000;
/** The longest range every address accepts. */
const RANGE_DAYS = 28;
const PAGE = 100;
/** Before any watch of this kind. */
const FIRST_DAY = "2000-01-01";

type Json = Record<string, any>;

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v) => v !== null && typeof v === "object") : []);
const positive = (value: unknown, divide = 1): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Number((value / divide).toFixed(2)) : undefined;

/** Described in kilograms, but some addresses of Garmin give grams. */
const kilos = (value: unknown) => positive(value, typeof value === "number" && value > 1000 ? 1000 : 1);

/** A local hour, given either as text or as an instant that already carries it. */
const hour = (value: unknown): string | undefined =>
  typeof value === "number" ? new Date(value).toISOString().slice(11, 16) : String(value ?? "").match(/[T ](\d\d:\d\d)/)?.[1];

/** Health figures are the same whatever the sport. What they mean for this person is the coach's work. */
const SOURCES: Record<string, { path: (from: string, to: string) => string; read: (answer: any, today: string) => WatchSource[] }> = {
  day: {
    path: (from, to) => `/usersummary-service/v2/dailysummaries?startDate=${from}&endDate=${to}`,
    read: (answer, today) =>
      list(answer?.data).map((d) => ({
        day: d.calendarDate,
        values: [
          { key: "resting_heart_rate", unit: "bpm", daily: "mean", value: positive(d.heartRate?.restingValue) },
          { key: "body_battery", unit: "/100", daily: "max", description: "Highest level of the day, most often on waking up", value: positive(d.bodyBattery?.maxValue) },
          // Not finished yet, today would look like a bad day.
          ...(d.calendarDate < today
            ? ([
                { key: "steps", unit: "", daily: "sum", value: positive(d.movement?.steps?.value) },
                { key: "pushes", unit: "", daily: "sum", description: "Wheelchair pushes", value: positive(d.movement?.pushes?.value) },
                { key: "energy", unit: "kcal", daily: "sum", description: "Total energy burned, estimated by the watch", value: positive(d.calories?.burnedTotal) },
                { key: "stress", unit: "/100", daily: "mean", description: "Average stress estimated by the watch", value: positive(d.stress?.avgLevel) },
              ] as const)
            : []),
        ],
      })),
  },
  sleep: {
    path: (from, to) => `/sleep-service/sleep/dailySleepSummariesByDate?startDate=${from}&endDate=${to}`,
    read: (answer) =>
      list(answer).map((d) => {
        const [start, end] = [hour(d.sleepStartTimestampLocal), hour(d.sleepEndTimestampLocal)];
        const phases = ([["deep", d.deepSleepSeconds], ["REM", d.remSleepSeconds], ["awake", d.awakeSleepSeconds], ["naps", d.napTimeSeconds]] as const)
          .flatMap(([name, seconds]) => (positive(seconds) ? [`${name} ${Math.round(seconds / 60)} min`] : []));
        return {
          day: d.calendarDate,
          values: [
            { key: "sleep", unit: "h", daily: "sum", description: "The night that ends on this day, without naps", value: positive(d.sleepTimeSeconds, 3600) },
            { key: "sleep_score", unit: "/100", daily: "mean", value: positive(d.sleepScores?.overall?.value) },
          ],
          text: [start && end && `Asleep at ${start}, up at ${end}.`, phases.length && `Sleep: ${phases.join(", ")}.`].filter(Boolean).join(" "),
        };
      }),
  },
  hrv: {
    path: (from, to) => `/hrv-service/hrv/daily/${from}/${to}`,
    read: (answer) =>
      list(answer?.hrvSummaries).map((d) => ({
        day: d.calendarDate,
        values: [{ key: "hrv", unit: "ms", daily: "mean", description: "Heart rate variability, average of the night", value: positive(d.lastNightAvg) }],
        text: d.status && d.status !== "NONE"
          ? `HRV: status ${d.status}${d.baseline?.balancedLow ? `, usual range ${d.baseline.balancedLow} to ${d.baseline.balancedUpper} ms` : ""}.`
          : "",
      })),
  },
  weight: {
    path: (from, to) => `/weight-service/weight/all/${from}/${to}`,
    read: (answer) =>
      [...Map.groupBy(list(answer), (d) => d.calendarDate as string)].map(([day, rows]) => {
        const last = rows.toSorted((a, b) => (a.timestampGMT ?? 0) - (b.timestampGMT ?? 0)).at(-1)!;
        return {
          day,
          values: [
            { key: "weight", unit: "kg", daily: "mean", value: kilos(last.weight) },
            { key: "body_fat", unit: "%", daily: "mean", value: positive(last.bodyFat) },
            { key: "muscle_mass", unit: "kg", daily: "mean", value: kilos(last.muscleMass) },
            { key: "body_water", unit: "%", daily: "mean", value: positive(last.bodyWater) },
            { key: "bone_mass", unit: "kg", daily: "mean", value: kilos(last.boneMass) },
            { key: "visceral_fat", unit: "", daily: "mean", value: positive(last.visceralFat) },
          ],
        };
      }),
  },
  vo2: {
    path: (from, to) => `/metrics-service/metrics/maxmet/daily/${from}/${to}`,
    read: (answer) =>
      list(answer).flatMap((d) =>
        // One figure for each kind of effort Garmin tells apart; "generic" is on foot.
        Object.entries(d).flatMap(([kind, v]) =>
          v?.calendarDate
            ? [{
                day: v.calendarDate,
                values: [{
                  key: "vo2_max" as const, subject: kind === "generic" ? undefined : kind, unit: "ml/kg/min", daily: "last" as const,
                  value: positive(v.vo2MaxPreciseValue ?? v.vo2MaxValue),
                }],
              }]
            : [],
        ),
      ),
  },
};

/** What the coach may read on demand, for any day. Only these addresses, and only to read. */
const READS: Record<string, { needs: "day" | "range" | "id" | "nothing"; path: (q: { day: string; from: string; to: string; id: string }) => string }> = {
  activity: { needs: "id", path: (q) => `/activity-service/activity/${q.id}` },
  day: { needs: "day", path: (q) => `/usersummary-service/v2/dailysummaries?startDate=${q.day}&endDate=${q.day}` },
  sleep: { needs: "day", path: (q) => `/sleep-service/sleep/dailySleep?date=${q.day}` },
  hrv: { needs: "day", path: (q) => `/hrv-service/hrv/${q.day}` },
  heart_rate: { needs: "day", path: (q) => `/wellness-service/wellness/dailyHeartRate?date=${q.day}` },
  spo2: { needs: "day", path: (q) => `/wellness-service/wellness/daily/spo2acclimation/${q.day}` },
  food: { needs: "day", path: (q) => `/nutrition-service/food/logs/${q.day}?includeMedia=false` },
  fitness_age: { needs: "day", path: (q) => `/fitnessage-service/fitnessage/v2/${q.day}` },
  cycle: { needs: "day", path: (q) => `/periodichealth-service/menstrualcycle/dayview/${q.day}?todayDate=${q.day}` },
  body_battery: { needs: "range", path: (q) => `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${q.from}&endDate=${q.to}` },
  hydration: { needs: "range", path: (q) => `/usersummary-service/stats/hydration/daily/${q.from}/${q.to}` },
  weight: { needs: "range", path: (q) => `/weight-service/weight/all/${q.from}/${q.to}` },
  zones: { needs: "nothing", path: () => "/biometric-service/heartRateZones/v2" },
};

/** What every activity may have, whatever the sport. The rest stays in its text, for the coach. */
function activityValues(a: Json): WatchValue[] {
  const subject = kind(a);
  return [
    { key: "duration", unit: "min", daily: "sum", value: positive(a.duration, 60) },
    { key: "distance", subject, unit: "km", daily: "sum", value: positive(a.distance, 1000) },
    { key: "climb", subject, unit: "m", daily: "sum", value: positive(a.elevationGain) },
    { key: "activity_heart_rate", subject, unit: "bpm", daily: "mean", value: positive(a.averageHR) },
    { key: "felt_effort", unit: "/10", daily: "mean", value: positive(a.directWorkoutRpe, 10) },
    { key: "activity_energy", unit: "kcal", daily: "sum", value: positive(a.calories) },
    { key: "sets", subject, unit: "", daily: "sum", value: positive(a.totalSets) },
    { key: "repetitions", subject, unit: "", daily: "sum", value: positive(a.totalReps) },
  ];
}
/** The muscle each kind of exercise works most. The ones that work the whole body are left out. */
const MUSCLES: Record<string, string> = {
  BENCH_PRESS: "chest", FLYE: "chest", PUSH_UP: "chest", ROW: "back", PULL_UP: "back", HYPEREXTENSION: "lower_back", SHRUG: "traps",
  SHOULDER_PRESS: "shoulders", LATERAL_RAISE: "shoulders", SHOULDER_STABILITY: "shoulders", CURL: "biceps", TRICEPS_EXTENSION: "triceps",
  SQUAT: "thighs", LUNGE: "thighs", DEADLIFT: "hamstrings", LEG_CURL: "hamstrings", HIP_RAISE: "glutes", HIP_SWING: "glutes", HIP_STABILITY: "glutes",
  CALF_RAISE: "calves", CORE: "abs", CRUNCH: "abs", SIT_UP: "abs", PLANK: "abs", LEG_RAISE: "abs", CHOP: "abs",
};

/** Exercise by exercise, when the watch recognised them. */
function exerciseValues(a: Json): WatchValue[] {
  const known = list(a.summarizedExerciseSets).filter((s) => typeof s.category === "string" && s.category !== "UNKNOWN");
  const total = (sets: Json[], field: string) => positive(sets.reduce((sum, s) => sum + (positive(s[field]) ?? 0), 0));
  const muscle = (s: Json) => (String(s.subCategory).includes("REVERSE_FLYE") ? "shoulders" : MUSCLES[s.category]);
  const figure = (name: ExerciseFigure, subject: string, value: number | undefined, more: Partial<WatchValue> = {}): WatchValue => ({ ...FIGURES[name], subject, value, ...more });
  return [
    ...[...Map.groupBy(known, (s) => String(s.subCategory || s.category).toLowerCase())].flatMap(([subject, sets]): WatchValue[] => {
      const more = { of: String(sets[0]!.category).toLowerCase() };
      return [
        figure("sets", subject, total(sets, "sets"), { ...more, part: muscle(sets[0]!) ? `muscle_${muscle(sets[0]!)}` : "" }),
        figure("reps", subject, total(sets, "reps"), more),
        figure("load", subject, positive(Math.max(...sets.map((s) => positive(s.maxWeight) ?? 0)), 1000), more),
      ];
    }),
    ...[...Map.groupBy(known.filter(muscle), (s) => `muscle_${muscle(s)}`)].map(([subject, sets]) =>
      figure("muscle", subject, total(sets, "sets"), { description: "Each exercise counts for the muscle it works most" })),
  ];
}
const kind = (a: Json) => String(a.activityType?.typeKey ?? "other").replace(/_v\d+$/, "");
/** A type and the ones under it. Garmin refuses a type that has a parent, so the choice is made here. */
function ofType(activities: Json[], type: string): Json[] {
  const parents = new Set(activities.filter((a) => kind(a) === type).map((a) => a.activityType?.typeId));
  return activities.filter((a) => kind(a) === type || (a.activityType?.parentTypeId !== undefined && parents.has(a.activityType.parentTypeId)));
}

class GarminReader implements Reader {
  private readonly key: string;
  private readonly http: Http;
  /** Valid for a day; kept in memory only. */
  private token: { value: Promise<string>; until: number } | undefined;

  constructor(key: string, http: Http) {
    this.key = key.replace(/^ApiKey\s+/i, "");
    this.http = http;
  }

  async check(): Promise<void> {
    await this.accessToken();
  }

  /** Several readings at once share one request for a token: Garmin only keeps the last it gave. */
  private accessToken(): Promise<string> {
    if (!this.token || this.token.until <= this.http.now()) {
      const token = { value: this.newToken(), until: this.http.now() + TOKEN_MS };
      token.value.catch(() => this.token === token && (this.token = undefined));
      this.token = token;
    }
    return this.token.value;
  }

  private async newToken(): Promise<string> {
    let text: string;
    try {
      text = (await call(this.http, `${HOST}${TOKEN_PATH}`, "POST", `ApiKey ${this.key}`)).trim();
    } catch (error) {
      if (error instanceof SourceError && [400, 401, 403, 404].includes(error.status)) throw new RefusedKey();
      throw error;
    }
    // The token comes alone or inside JSON, depending on the version.
    const value: string = text.startsWith("{") ? JSON.parse(text).access_token : text.replace(/^"|"$/g, "");
    if (!value) throw new SourceError(502);
    return value;
  }

  private get(path: string): Promise<unknown> {
    return this.signedIn(async (authorization) => {
      const text = await call(this.http, `${HOST}${path}`, "GET", authorization);
      return text ? (JSON.parse(text) as unknown) : null;
    });
  }

  private async signedIn<T>(work: (authorization: string) => Promise<T>): Promise<T> {
    const once = (token: string) => work(`Bearer ${token}`);
    const token = this.accessToken();
    try {
      return await once(await token);
    } catch (error) {
      if (!(error instanceof SourceError) || error.status !== 401) throw error;
      if (this.token?.value === token) this.token = undefined;
      return once(await this.accessToken());
    }
  }

  async days(from: string, to: string, today: string): Promise<WatchDay[]> {
    const days = new Map<string, WatchDay>();
    const answers = await Promise.all(
      Object.values(SOURCES).map((source) =>
        this.get(source.path(from, to)).catch((error: unknown) => {
          // This person's watch or account simply does not have it.
          if (error instanceof SourceError && [400, 403, 404].includes(error.status)) return null;
          throw error;
        }),
      ),
    );
    Object.entries(SOURCES).forEach(([name, source], i) => {
      for (const found of source.read(answers[i], today)) {
        if (!isDay(String(found.day)) || found.day < from || found.day > to) continue;
        const day = days.get(found.day) ?? { day: found.day, sources: {} };
        const known = day.sources[name];
        const values = found.values.filter((v) => v.value !== undefined);
        if (!values.length && !found.text) continue;
        day.sources[name] = { values: [...(known?.values ?? []), ...values], text: known?.text || found.text || "" };
        days.set(found.day, day);
      }
    });
    return [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  }

  private async *pages(from = FIRST_DAY, to: string): AsyncGenerator<Json[]> {
    for (let start = 0; ; start += PAGE) {
      const page = list(
        await this.get(`/activitylist-service/activities/search/activities?${new URLSearchParams({
          start: String(start), limit: String(PAGE), startDate: from, endDate: to, excludeChildren: "true",
        })}`),
      );
      yield page.filter((a) => a.activityId);
      if (page.length < PAGE) return;
    }
  }

  async *activities(from: string | undefined, to: string, timezone: string): AsyncGenerator<Activity[]> {
    for await (const page of this.pages(from, to))
      yield page.flatMap((a) => {
        const [day = "", time = ""] = String(a.startTimeLocal ?? "").split(/[ T]/);
        if (!isDay(day)) return [];
        return [{
          id: String(a.activityId), kind: kind(a), name: String(a.activityName ?? ""), day, time: /^\d\d:\d\d/.test(time) ? time.slice(0, 5) : undefined,
          values: [...activityValues(a), ...exerciseValues(a)].filter((v) => v.value !== undefined), text: describeActivity(a, timezone), recognised: describeSets(a, timezone),
        }];
      });
  }

  async effort(id: string): Promise<number | null> {
    return positive(((await this.get(READS.activity!.path({ id, day: "", from: "", to: "" }))) as Json | null)?.summaryDTO?.directWorkoutRpe, 10) ?? null;
  }

  /** Set by set, from the file the watch sent, or why not: its totals still help then. */
  private async sets(id: string): Promise<{ set_by_set: WatchSet[] } | { no_set_by_set: string }> {
    try {
      const sets = setsOf(await this.signedIn((authorization) => download(this.http, `${HOST}/download-service/files/activity/${id}`, authorization)));
      return sets.length ? { set_by_set: sets } : { no_set_by_set: "The file of this activity holds no set." };
    } catch (error) {
      if (error instanceof RefusedKey) throw error;
      console.warn(JSON.stringify({ level: "warn", message: "sets", source: "garmin", error: String(error) }));
      return { no_set_by_set: error instanceof SourceError ? `Garmin does not give the file of this activity (${error.status}).` : "The file of this activity could not be read." };
    }
  }

  /** Garmin only keeps the exercises in its list of activities, and `workouts` is empty unless a planned one was followed. */
  private async workouts(id: string, exercises: boolean): Promise<Json> {
    const [activity, followed, sets] = await Promise.all([this.get(READS.activity!.path({ id, day: "", from: "", to: "" })), this.get(`/activity-service/activity/${id}/workouts`).catch(() => null), this.sets(id)]);
    const day = String((activity as Json | null)?.summaryDTO?.startTimeLocal ?? "").slice(0, 10);
    const listed = isDay(day) ? (await collect(this.pages(day, day))).find((a) => String(a.activityId) === id) : undefined;
    const told = !("set_by_set" in sets) ? sets : { rhythm: rhythmOf(sets.set_by_set), set_by_set: exercises ? sets.set_by_set : sets.set_by_set.map(({ exercise: _exercise, kg: _kg, ...rest }) => rest) };
    return {
      workout_followed: followed, ...(exercises ? { summarizedExerciseSets: listed?.summarizedExerciseSets } : {}),
      ...("set_by_set" in sets || listed?.summarizedExerciseSets ? { ...told, ...(exercises ? {} : { exercises: "Left out: they do not trust what their watch recognises." }) } : {}),
    };
  }

  async read(what: string, input: Record<string, string | undefined>, today: string, timezone: string, exercises: boolean): Promise<unknown> {
    const known = Object.hasOwn(READS, what) ? READS[what]! : undefined;
    if (!["activities", "workouts"].includes(what) && !known) throw new UserError(`Unknown reading. Choose among: activities, workouts, ${Object.keys(READS).join(", ")}.`);
    const { day = today, to = today, from = addDays(to, -6), id = "", type } = input;
    for (const value of [day, from, to]) if (!isDay(value)) throw new UserError("Expected a date written YYYY-MM-DD.");
    if ((what === "workouts" || known?.needs === "id") && !/^\d{1,19}$/.test(id)) throw new UserError("Give the id of the activity, as Garmin writes it.");
    if (type !== undefined && !/^\w{1,60}$/.test(type)) throw new UserError("Invalid type of activity.");
    if (from > to) throw new UserError("The period ends before it starts.");
    if (known?.needs === "range" && from < addDays(to, 1 - RANGE_DAYS)) throw new UserError(`${RANGE_DAYS} days at most at a time. For longer, use stats.`);
    if (what === "workouts") return readAny(await this.workouts(id, exercises), timezone) ?? "The watch recognised no exercise in this activity, and no planned workout was followed.";
    if (!known) {
      const all = await collect(this.pages(from, to));
      const found = type === undefined ? all : ofType(all, type.toLowerCase());
      return { from, to, ...describeActivities(found), ...(found.length || !all.length ? {} : { types_there_are: [...new Set(all.map(kind))] }) };
    }
    return readAny(await this.get(known.path({ day, from, to, id })), timezone) ?? `Garmin has nothing ${known.needs === "day" ? `for ${longDay(day)}` : "for this request"}.`;
  }
}

export const garmin: Connector = {
  name: "garmin",
  label: "Garmin Connect",
  key_page: "https://connect.garmin.com/app/settings/personalApiToken",
  open: (key, http) => new GarminReader(key, http),
};
