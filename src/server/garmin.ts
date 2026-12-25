import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Database, Db } from "./db.ts";
import { describeActivities, describeActivity, readAny } from "./garmin-text.ts";
import { UserError } from "./schemas.ts";
import { Store, type WatchDay, type WatchSource } from "./store.ts";
import { addDays, frenchDay, isDay } from "./time.ts";

/** Garmin's official, read-only API for one's own data: https://developer.garmin.com/gc-developer-program/personal/ */
const HOST = "https://personal.connectapi.garmin.com";
const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";

const MINUTE = 60_000;
const EVERY_MS = 10 * MINUTE;
const FORCED_EVERY_MS = MINUTE;
/** A watch may be uploaded days later, and yesterday is only complete today. */
const RECENT_DAYS = 7;
/** The longest range every address accepts. */
const RANGE_DAYS = 28;
const HISTORY_DAYS = 365;
const HISTORY_RANGES_PER_SYNC = 3;

type Json = Record<string, any>;

export interface GarminOptions {
  /** Encrypts the key in the database, so that a copy of the database does not open the Garmin account. */
  secret: string;
  clock?: (() => Date) | undefined;
  fetch?: typeof fetch | undefined;
  /** Lets work finish after the answer is sent, on hosts that would otherwise freeze it. */
  background?: ((work: Promise<unknown>) => void) | undefined;
}

export interface GarminStatus {
  connected: boolean;
  last_ok: string | null;
  error: "refused" | "unavailable" | null;
}

interface Row {
  key: string;
  tried_at: string | null;
  last_ok: string | null;
  paused_until: string | null;
  history_from: string | null;
  error: GarminStatus["error"];
}

/** Garmin answered with an error. */
class GarminError extends Error {
  readonly status: number;
  readonly retryAfter: number;
  constructor(status: number, retryAfter = 0) {
    super(`Garmin answered ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
class RefusedKey extends Error {}

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v) => v !== null && typeof v === "object") : []);
const positive = (value: unknown, divide = 1): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Number((value / divide).toFixed(2)) : undefined;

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
          { name: "fréquence cardiaque au repos", unit: "bpm", daily: "mean", value: positive(d.heartRate?.restingValue) },
          { name: "Body Battery", unit: "sur 100", daily: "max", description: "Plus haut niveau du jour, le plus souvent au réveil", value: positive(d.bodyBattery?.maxValue) },
          // Not finished yet, today would look like a bad day.
          ...(d.calendarDate < today
            ? ([
                { name: "pas", unit: "pas", daily: "sum", value: positive(d.movement?.steps?.value) },
                { name: "poussées", unit: "poussées", daily: "sum", description: "Poussées de fauteuil", value: positive(d.movement?.pushes?.value) },
                { name: "dépense énergétique", unit: "kcal", daily: "sum", description: "Dépense totale estimée par la montre", value: positive(d.calories?.burnedTotal) },
                { name: "stress", unit: "sur 100", daily: "mean", description: "Stress moyen estimé par la montre", value: positive(d.stress?.avgLevel) },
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
        const phases = ([["profond", d.deepSleepSeconds], ["paradoxal", d.remSleepSeconds], ["éveillé", d.awakeSleepSeconds], ["siestes", d.napTimeSeconds]] as const)
          .flatMap(([name, seconds]) => (positive(seconds) ? [`${name} ${Math.round(seconds / 60)} min`] : []));
        return {
          day: d.calendarDate,
          values: [
            { name: "sommeil", unit: "h", daily: "sum", description: "Nuit qui finit ce jour-là, sans les siestes", value: positive(d.sleepTimeSeconds, 3600) },
            { name: "score de sommeil", unit: "sur 100", daily: "mean", value: positive(d.sleepScores?.overall?.value) },
          ],
          text: [start && end && `Endormi à ${start}, levé à ${end}.`, phases.length && `Sommeil ${phases.join(", ")}.`].filter(Boolean).join(" "),
        };
      }),
  },
  hrv: {
    path: (from, to) => `/hrv-service/hrv/daily/${from}/${to}`,
    read: (answer) =>
      list(answer?.hrvSummaries).map((d) => ({
        day: d.calendarDate,
        values: [{ name: "VFC", unit: "ms", daily: "mean", description: "Variabilité de la fréquence cardiaque, moyenne de la nuit", value: positive(d.lastNightAvg) }],
        text: d.status && d.status !== "NONE"
          ? `VFC : statut ${d.status}${d.baseline?.balancedLow ? `, zone habituelle ${d.baseline.balancedLow} à ${d.baseline.balancedUpper} ms` : ""}.`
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
            // Described in kilograms, but Garmin's other addresses give grams.
            { name: "poids", unit: "kg", daily: "mean", value: positive(last.weight, last.weight > 1000 ? 1000 : 1) },
            { name: "masse grasse", unit: "%", daily: "mean", value: positive(last.bodyFat) },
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
                  name: "VO2 max", subject: kind === "generic" ? undefined : (({ cycling: "vélo", rowing: "rame" } as Record<string, string>)[kind] ?? kind), unit: "ml/kg/min", daily: "last" as const,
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
  workouts: { needs: "id", path: (q) => `/activity-service/activity/${q.id}/workouts` },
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

export class Garmin {
  private readonly database: Database;
  private readonly options: GarminOptions;
  /** Valid for a day; kept in memory only. */
  private token: { key: string; value: string; until: number } | undefined;
  private running: Promise<void> | undefined;

  constructor(database: Database, options: GarminOptions) {
    this.database = database;
    this.options = options;
  }

  private now = () => (this.options.clock ?? (() => new Date()))();
  private at = (shift = 0) => new Date(this.now().getTime() + shift).toISOString();
  private use = <T>(work: (db: Db, store: Store) => Promise<T>) => this.database.use((db) => work(db, new Store(db, this.options.clock)));

  // --- the key ---------------------------------------------------------------

  private cipherKey = () => new Uint8Array(hkdfSync("sha256", this.options.secret, "", "coach garmin key", 32));
  private lock(key: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.cipherKey(), iv);
    const sealed = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64");
  }
  private unlock(sealed: string): string {
    try {
      const bytes = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", this.cipherKey(), bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return decipher.update(bytes.subarray(28), undefined, "utf8") + decipher.final("utf8");
    } catch {
      throw new RefusedKey(); // COACH_TOKEN changed: the key must be given again.
    }
  }

  async connect(input: unknown): Promise<GarminStatus> {
    const key = typeof input === "string" ? input.trim().replace(/^ApiKey\s+/i, "") : "";
    if (!/^[\x21-\x7e]{8,4096}$/.test(key)) throw new UserError("Colle la clé entière, telle que Garmin l'affiche.");
    try {
      this.token = undefined;
      await this.accessToken(key);
    } catch (error) {
      if (error instanceof RefusedKey) throw new UserError("Garmin refuse cette clé. Vérifie qu'elle est entière, ou crée-en une nouvelle.");
      throw new UserError("Garmin ne répond pas. Réessaie dans quelques minutes.", 503);
    }
    await this.use((db) =>
      db.transaction(async () => {
        await db.all("DELETE FROM garmin");
        await db.all("DELETE FROM garmin_seen WHERE uid LIKE 'garmin-measure-%'");
        await db.all("INSERT INTO garmin (id, key) VALUES (1, ?)", this.lock(key));
      }),
    );
    await this.refresh({ force: true, wait: 20_000 });
    return this.status();
  }

  async disconnect(): Promise<GarminStatus> {
    this.token = undefined;
    await this.use((db) => db.all("DELETE FROM garmin"));
    return this.status();
  }

  status(): Promise<GarminStatus> {
    return this.use((db) => garminStatus(db));
  }

  // --- talking to Garmin -------------------------------------------------------

  private async call(method: string, path: string, authorization: string): Promise<string> {
    const response = await (this.options.fetch ?? fetch)(`${HOST}${path}`, {
      method,
      headers: { Accept: method === "GET" ? "application/json" : "*/*", Authorization: authorization },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    if (!response.ok) throw new GarminError(response.status, Number(response.headers.get("retry-after")) || 0);
    return text;
  }

  private async accessToken(key: string): Promise<string> {
    const now = this.now().getTime();
    if (this.token?.key === key && this.token.until > now) return this.token.value;
    let text: string;
    try {
      text = (await this.call("POST", TOKEN_PATH, `ApiKey ${key}`)).trim();
    } catch (error) {
      if (error instanceof GarminError && [400, 401, 403, 404].includes(error.status)) throw new RefusedKey();
      throw error;
    }
    // The token comes alone or inside JSON, depending on the version.
    const value: string = text.startsWith("{") ? JSON.parse(text).access_token : text.replace(/^"|"$/g, "");
    if (!value) throw new GarminError(502);
    this.token = { key, value, until: now + 22 * 60 * MINUTE };
    return value;
  }

  private async get(key: string, path: string): Promise<unknown> {
    const once = async () => {
      const text = await this.call("GET", path, `Bearer ${await this.accessToken(key)}`);
      return text ? (JSON.parse(text) as unknown) : null;
    };
    try {
      return await once();
    } catch (error) {
      if (!(error instanceof GarminError) || error.status !== 401) throw error;
      this.token = undefined;
      return once();
    }
  }

  // --- keeping up ----------------------------------------------------------------

  /** Brings in what is new, at most every ten minutes. Never fails, and never holds the caller longer than `wait`. */
  async refresh({ force = false, wait: longest = 5_000 } = {}): Promise<void> {
    if (!this.running) {
      const { recent, all } = this.sync(force);
      this.running = recent;
      this.options.background?.(all);
      void all.finally(() => (this.running = undefined));
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.running, new Promise((resolve) => (timer = setTimeout(resolve, longest)))]);
    clearTimeout(timer);
  }

  private sync(force: boolean): { recent: Promise<void>; all: Promise<void> } {
    let done = () => {};
    const recent = new Promise<void>((resolve) => (done = resolve));
    const work = async () => {
      const row = await this.claim(force);
      if (!row) return;
      try {
        const key = this.unlock(row.key);
        const today = await this.use((_, store) => store.today());
        await this.bringRecent(key, row, today);
        done();
        await this.bringHistory(key, today);
      } catch (error) {
        await this.failed(error);
      }
    };
    const all = work()
      .catch((error: unknown) => console.error(JSON.stringify({ level: "error", message: "garmin sync", error: String(error) })))
      .finally(done);
    return { recent, all };
  }

  /** One sync at a time, even when several copies of the server run. */
  private claim(force: boolean): Promise<Row | undefined> {
    return this.use((db) =>
      db.get<Row>(
        `UPDATE garmin SET tried_at = ? WHERE id = 1 AND (tried_at IS NULL OR tried_at <= ?) AND (paused_until IS NULL OR paused_until <= ?) RETURNING *`,
        this.at(), this.at(-(force ? FORCED_EVERY_MS : EVERY_MS)), this.at(),
      ),
    );
  }

  private async bringRecent(key: string, row: Row, today: string): Promise<void> {
    const since = row.last_ok ? addDays(row.last_ok.slice(0, 10), -2) : today;
    const from = [since, addDays(today, 1 - RECENT_DAYS)].sort()[0]!;
    const start = [from, addDays(today, 1 - RANGE_DAYS)].sort()[1]!;
    const [days, activities] = await Promise.all([this.days(key, start, today), this.activities(key, start, today)]);
    await this.use(async (db, store) => {
      const { timezone } = await store.person();
      await store.saveWatch(
        days,
        activities.toReversed().map((a) => ({ uid: `garmin-activity-${a.activityId}`, text: describeActivity(a, timezone) })),
      );
      // After a long silence, the hole is filled again with the history.
      await db.all("UPDATE garmin SET last_ok = ?, error = NULL, paused_until = NULL, history_from = CASE WHEN ? THEN ? ELSE coalesce(history_from, ?) END", this.at(), start > from, start, start);
    });
  }

  /** The past year, a few weeks at a time, so that trends mean something from the first days. */
  private async bringHistory(key: string, today: string): Promise<void> {
    const oldest = addDays(today, -HISTORY_DAYS);
    for (let i = 0; i < HISTORY_RANGES_PER_SYNC; i++) {
      const done = (await this.use((db) => db.get<Row>("SELECT * FROM garmin")))?.history_from;
      if (!done || done <= oldest) return;
      const from = addDays(done, -RANGE_DAYS);
      const days = await this.days(key, from, addDays(done, -1));
      await this.use(async (db, store) => {
        await store.saveWatch(days, []);
        await db.all("UPDATE garmin SET history_from = ?", from);
      });
    }
  }

  private async days(key: string, from: string, to: string): Promise<WatchDay[]> {
    const today = await this.use((_, store) => store.today());
    const days = new Map<string, WatchDay>();
    const answers = await Promise.all(
      Object.values(SOURCES).map((source) =>
        this.get(key, source.path(from, to)).catch((error: unknown) => {
          // This person's watch or account simply does not have it.
          if (error instanceof GarminError && [400, 403, 404].includes(error.status)) return null;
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

  private async activities(key: string, from: string, to: string, type?: string, most = 100): Promise<Json[]> {
    const found: Json[] = [];
    for (let start = 0; start < most; start += 100) {
      const page = list(
        await this.get(key, `/activitylist-service/activities/search/activities?${new URLSearchParams({
          start: String(start), limit: "100", startDate: from, endDate: to, excludeChildren: "true", ...(type ? { activityType: type } : {}),
        })}`),
      ).filter((a) => a.activityId);
      found.push(...page);
      if (page.length < 100) break;
    }
    return found;
  }

  private async failed(error: unknown): Promise<void> {
    const refused = error instanceof RefusedKey;
    const slowDown = error instanceof GarminError && error.status === 429;
    if (!refused) console.warn(JSON.stringify({ level: "warn", message: "garmin sync", error: String(error) }));
    await this.use((db) =>
      db.all(
        "UPDATE garmin SET error = ?, paused_until = ?",
        refused ? "refused" : "unavailable",
        slowDown ? this.at(Math.max(error.retryAfter * 1000, 60 * MINUTE)) : null,
      ),
    );
  }

  // --- reading on demand -----------------------------------------------------------

  async read(what: string, input: Record<string, string | undefined>): Promise<unknown> {
    const known = Object.hasOwn(READS, what) ? READS[what]! : undefined;
    if (what !== "activities" && !known) throw new UserError(`Lecture inconnue. Choix : activities, ${Object.keys(READS).join(", ")}.`);
    const { key, today, timezone } = await this.use(async (db, store) => ({
      key: (await db.get<Row>("SELECT key FROM garmin"))?.key,
      today: await store.today(),
      timezone: (await store.person()).timezone,
    }));
    if (!key) throw new UserError("Aucune montre Garmin n'est connectée. La personne peut le faire sur sa page, écran Moi.", 409);

    const { day = today, to = today, from = addDays(to, -6), id = "", type } = input;
    for (const value of [day, from, to]) if (!isDay(value)) throw new UserError("Date attendue au format AAAA-MM-JJ.");
    if (known?.needs === "id" && !/^\d{1,19}$/.test(id)) throw new UserError("Donne l'id de l'activité, tel que Garmin l'écrit.");
    if (type !== undefined && !/^\w{1,60}$/.test(type)) throw new UserError("Type d'activité invalide.");
    if (from > to) throw new UserError("La période finit avant de commencer.");
    if (known?.needs === "range" && from < addDays(to, 1 - RANGE_DAYS)) throw new UserError(`${RANGE_DAYS} jours au plus à la fois. Pour plus long, utilise stats.`);
    try {
      const plain = this.unlock(key);
      if (!known) return { from, to, ...describeActivities(await this.activities(plain, from, to, type, 2000)) };
      return readAny(await this.get(plain, known.path({ day, from, to, id })), timezone) ?? `Rien chez Garmin ${known.needs === "day" ? `pour le ${frenchDay(day)}` : "pour cette demande"}.`;
    } catch (error) {
      if (error instanceof RefusedKey) throw new UserError("Garmin refuse la clé : elle a expiré ou a été supprimée. La personne doit en donner une nouvelle sur sa page, écran Moi.", 409);
      if (error instanceof GarminError && [400, 403, 404].includes(error.status)) throw new UserError("Garmin n'a pas cette donnée.", 404);
      if (error instanceof GarminError && error.status === 429) throw new UserError("Garmin demande de ralentir. Réessaie plus tard.", 429);
      console.warn(JSON.stringify({ level: "warn", message: "garmin read", what, error: String(error) }));
      throw new UserError("Garmin ne répond pas pour l'instant.", 503);
    }
  }
}

export async function garminStatus(db: Db): Promise<GarminStatus> {
  const row = await db.get<Row>("SELECT last_ok, error FROM garmin");
  return { connected: row !== undefined, last_ok: row?.last_ok ?? null, error: row?.error ?? null };
}
