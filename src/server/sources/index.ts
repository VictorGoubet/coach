import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Database, Db } from "../data/db.ts";
import { UserError } from "../data/schemas.ts";
import { Store } from "../data/store.ts";
import { staminaOf } from "../progress/stamina.ts";
import { addDays } from "../time.ts";
import { garmin } from "./garmin.ts";
import { matchActivities } from "./match.ts";
import { type Connector, type Reader, RefusedKey, SourceError, collect } from "./source.ts";
import { addDetails, saveActivities, saveDays, watchMeasure } from "./watch.ts";

const CONNECTORS: Connector[] = [garmin];

const MINUTE = 60_000;
const EVERY_MS = 10 * MINUTE;
const FORCED_EVERY_MS = MINUTE;
/** While the past is still coming in. */
const FILLING_EVERY_MS = 2 * MINUTE;
/** A watch may be uploaded days later, and yesterday is only complete today. */
const RECENT_DAYS = 7;
/** How many days are asked for at once. */
const RANGE_DAYS = 28;
/** The history is always read this far, then as long as there is something. */
const HISTORY_DAYS = 365;
const EMPTY_DAYS = 180;
/** Free hosts stop a request after a minute. */
const HISTORY_MS = 20_000;
/** Sources refuse whoever reads years at once. */
const RANGES_PER_SYNC = 3;
const EFFORTS_PER_SYNC = 6;

export interface SourceOptions {
  /** Encrypts the keys in the database, so that a copy of the database does not open the accounts. */
  secret: string;
  clock?: (() => Date) | undefined;
  fetch?: typeof fetch | undefined;
  /** Lets work finish after the answer is sent, on hosts that would otherwise freeze it. */
  background?: ((work: Promise<unknown>) => void) | undefined;
  connectors?: Connector[] | undefined;
}

export interface SourceStatus {
  name: string;
  label: string;
  key_page: string;
  connected: boolean;
  last_ok: string | null;
  /** The first day read so far, while the history is still coming in. */
  history_from: string | null;
  error: "refused" | "unavailable" | null;
}

interface Row {
  name: string;
  key: string;
  last_ok: string | null;
  history_from: string | null;
  history_done: boolean;
  activities_done: boolean;
  error: SourceStatus["error"];
}

/** Every source, behind one door. */
export class Sources {
  readonly connectors: Connector[];
  private readonly all: Map<string, Source>;
  private readonly database: Database;

  constructor(database: Database, options: SourceOptions) {
    this.database = database;
    this.connectors = options.connectors ?? CONNECTORS;
    this.all = new Map(this.connectors.map((c) => [c.name, new Source(database, c, options)]));
  }

  get(name: string): Source {
    const found = this.all.get(name);
    if (!found) throw new UserError(`Unknown source. Choose among: ${[...this.all.keys()].join(", ")}.`, 404);
    return found;
  }
  status(): Promise<SourceStatus[]> {
    return this.database.use((db) => sourceStatus(db, this.connectors));
  }
  async refresh(options?: { force?: boolean; wait?: number }): Promise<void> {
    await Promise.all([...this.all.values()].map((s) => s.refresh(options)));
  }
}

export async function sourceStatus(db: Db, connectors = CONNECTORS): Promise<SourceStatus[]> {
  const rows = new Map((await db.all<Row>("SELECT * FROM source")).map((r) => [r.name, r]));
  return connectors.map(({ name, label, key_page }) => {
    const row = rows.get(name);
    return {
      name, label, key_page, connected: row !== undefined, last_ok: row?.last_ok ?? null, error: row?.error ?? null,
      history_from: row && !row.history_done ? row.history_from : null,
    };
  });
}

class Source {
  private readonly database: Database;
  private readonly connector: Connector;
  private readonly options: SourceOptions;
  private opened: { key: string; reader: Reader } | undefined;
  private running: Promise<void> | undefined;

  constructor(database: Database, connector: Connector, options: SourceOptions) {
    this.database = database;
    this.connector = connector;
    this.options = options;
  }

  private now = () => (this.options.clock ?? (() => new Date()))();
  private at = (shift = 0) => new Date(this.now().getTime() + shift).toISOString();
  private use = <T>(work: (db: Db, store: Store) => Promise<T>) => this.database.use((db) => work(db, new Store(db, this.options.clock)));

  // --- the key ---------------------------------------------------------------

  private cipherKey = () => new Uint8Array(hkdfSync("sha256", this.options.secret, "", `coach ${this.connector.name} key`, 32));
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
  /** Kept open between requests, since a reader holds a session at its source. */
  private open(key: string): Reader {
    if (this.opened?.key !== key)
      this.opened = { key, reader: this.connector.open(key, { fetch: this.options.fetch ?? fetch, now: () => this.now().getTime() }) };
    return this.opened.reader;
  }

  async connect(input: unknown): Promise<SourceStatus> {
    const { name, label } = this.connector;
    const key = typeof input === "string" ? input.trim() : "";
    if (!/^[\x20-\x7e]{8,4096}$/.test(key)) throw new UserError(`Paste the whole key, as ${label} shows it.`, 400, "key_incomplete");
    try {
      this.opened = undefined;
      await this.open(key).check();
    } catch (error) {
      if (error instanceof RefusedKey) throw new UserError(`${label} refuses this key. Check that it is complete, or create a new one.`, 400, "key_refused");
      throw new UserError(`${label} does not answer. Try again in a few minutes.`, 503, "source_unavailable");
    }
    await this.use((db) =>
      db.transaction(async () => {
        await db.all("DELETE FROM source WHERE name = ?", name);
        await db.all("DELETE FROM source_seen WHERE uid LIKE ?", "measure-%");
        await db.all("INSERT INTO source (name, key) VALUES (?, ?)", name, this.lock(key));
      }),
    );
    await this.refresh({ force: true, wait: 20_000 });
    return this.status();
  }

  async disconnect(): Promise<SourceStatus> {
    this.opened = undefined;
    await this.use((db) => db.all("DELETE FROM source WHERE name = ?", this.connector.name));
    return this.status();
  }

  async status(): Promise<SourceStatus> {
    return (await this.use((db) => sourceStatus(db, [this.connector])))[0]!;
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
        const reader = this.open(this.unlock(row.key));
        const { today, timezone } = await this.use(async (_, store) => ({ today: await store.today(), timezone: (await store.person()).timezone }));
        await this.bringRecent(reader, row, today, timezone);
        done();
        const until = Date.now() + HISTORY_MS;
        if (!row.activities_done) await this.bringPastActivities(reader, today, timezone, until);
        await this.bringPastDays(reader, today, until);
        await this.bringEfforts(reader, today);
      } catch (error) {
        await this.failed(error);
      }
    };
    const all = work()
      .catch((error: unknown) => console.error(JSON.stringify({ level: "error", message: "sync", source: this.connector.name, error: String(error) })))
      .finally(done);
    return { recent, all };
  }

  /** One sync at a time, even when several copies of the server run. */
  private claim(force: boolean): Promise<Row | undefined> {
    return this.use((db) =>
      db.get<Row>(
        `UPDATE source SET tried_at = ? WHERE name = ? AND (tried_at IS NULL OR tried_at <= CASE WHEN error IS NULL AND NOT (history_done AND activities_done) THEN ? ELSE ? END) AND (paused_until IS NULL OR paused_until <= ?) RETURNING *`,
        this.at(), this.connector.name, this.at(-(force ? FORCED_EVERY_MS : FILLING_EVERY_MS)), this.at(-(force ? FORCED_EVERY_MS : EVERY_MS)), this.at(),
      ),
    );
  }

  private async bringRecent(reader: Reader, row: Row, today: string, timezone: string): Promise<void> {
    const { name } = this.connector;
    const since = row.last_ok ? addDays(row.last_ok.slice(0, 10), -2) : today;
    const from = [since, addDays(today, 1 - RECENT_DAYS)].sort()[0]!;
    const start = [from, addDays(today, 1 - RANGE_DAYS)].sort()[1]!;
    const [days, activities] = await Promise.all([reader.days(start, today, today), collect(reader.activities(start, today, timezone))]);
    await this.use(async (db, store) => {
      await saveDays(store, name, days);
      await saveActivities(store, name, activities.toReversed(), true);
      await matchActivities(store);
      // After a long silence, the hole is filled again with the history.
      const hole = start > from;
      await db.all(
        `UPDATE source SET last_ok = ?, error = NULL, paused_until = NULL, history_from = CASE WHEN ? THEN ? ELSE coalesce(history_from, ?) END,
           history_done = history_done AND NOT ?, activities_done = activities_done AND NOT ? WHERE name = ?`,
        this.at(), hole, start, start, hole, hole, name,
      );
    });
  }

  /** Everything the person ever recorded there. An interrupted reading starts again, and skips what is known. */
  private async bringPastActivities(reader: Reader, today: string, timezone: string, until: number): Promise<void> {
    const { name } = this.connector;
    for await (const page of reader.activities(undefined, today, timezone)) {
      await this.use((_, store) => saveActivities(store, name, page, false));
      if (Date.now() > until) return;
    }
    await this.use((db) => db.all("UPDATE source SET activities_done = true WHERE name = ?", name));
  }

  /** The past, a few weeks at a time, latest first, until nothing more is found. */
  private async bringPastDays(reader: Reader, today: string, until: number): Promise<void> {
    const { name } = this.connector;
    for (let i = 0; i < RANGES_PER_SYNC && Date.now() < until; i++) {
      const row = await this.use((db) =>
        db.get<Row & { oldest: string | null }>("SELECT s.*, (SELECT min(day) FROM entry WHERE uid LIKE ?) AS oldest FROM source s WHERE name = ?", `${name}-day-%`, name),
      );
      if (!row?.history_from || row.history_done) return;
      const done = row.history_from;
      if (done <= addDays(today, -HISTORY_DAYS) && (!row.oldest || row.oldest > addDays(done, EMPTY_DAYS))) {
        await this.use((db) => db.all("UPDATE source SET history_done = true WHERE name = ?", name));
        return;
      }
      const from = addDays(done, -RANGE_DAYS);
      const days = await reader.days(from, addDays(done, -1), today);
      await this.use(async (db, store) => {
        await saveDays(store, name, days);
        await db.all("UPDATE source SET history_from = ? WHERE name = ?", from, name);
      });
    }
  }

  /** How the efforts the check-up rests on felt. An easy one leaves its place to the next, so it looks again. */
  private async bringEfforts(reader: Reader, today: string): Promise<void> {
    const { name } = this.connector;
    for (let i = 0; i < EFFORTS_PER_SYNC; i++) {
      const next = await this.use(async (db, store) => {
        for (const { entry, full, felt, day, origin } of (await staminaOf(store))?.efforts ?? [])
          if (full === null && felt === null && origin?.source === name && !(await db.get("SELECT 1 FROM source_seen WHERE uid = ?", `${name}-effort-${origin.id}`))) return { entry, day, id: origin.id };
        return undefined;
      });
      if (!next) return;
      const value = await reader.effort(next.id);
      await this.use(async (db, store) => {
        if (value !== null) await addDetails(store, next.entry, [{ measure_id: await watchMeasure(store, { key: "felt_effort", unit: "/10", daily: "mean", value }), value, guessed: null }]);
        // They may still rate it in the days that follow.
        else if (next.day >= addDays(today, -RECENT_DAYS)) return;
        await db.all("INSERT INTO source_seen VALUES (?) ON CONFLICT DO NOTHING", `${name}-effort-${next.id}`);
      });
      if (value === null && next.day >= addDays(today, -RECENT_DAYS)) return;
    }
  }

  private async failed(error: unknown): Promise<void> {
    const refused = error instanceof RefusedKey;
    const slowDown = error instanceof SourceError && error.status === 429;
    if (!refused) console.warn(JSON.stringify({ level: "warn", message: "sync", source: this.connector.name, error: String(error) }));
    await this.use((db) =>
      db.all(
        "UPDATE source SET error = ?, paused_until = ? WHERE name = ?",
        refused ? "refused" : "unavailable",
        slowDown ? this.at(Math.max(error.retryAfter * 1000, 60 * MINUTE)) : null,
        this.connector.name,
      ),
    );
  }

  // --- reading on demand -----------------------------------------------------------

  async read(what: string, input: Record<string, string | undefined>): Promise<unknown> {
    const { name, label } = this.connector;
    const { key, today, timezone, exercises } = await this.use(async (db, store) => ({
      key: (await db.get<Row>("SELECT key FROM source WHERE name = ?", name))?.key,
      today: await store.today(),
      timezone: (await store.person()).timezone,
      exercises: (await store.person()).watch_exercises,
    }));
    if (!key) throw new UserError(`${label} is not connected. The person can connect it on their page, in the settings.`, 409);
    try {
      return await this.open(this.unlock(key)).read(what, input, today, timezone, exercises);
    } catch (error) {
      if (error instanceof UserError) throw error;
      if (error instanceof RefusedKey) throw new UserError(`${label} refuses the key: it has expired or was deleted. The person must give a new one on their page, in the settings.`, 409);
      if (error instanceof SourceError && [400, 403, 404].includes(error.status)) throw new UserError(`${label} does not have this.`, 404);
      if (error instanceof SourceError && error.status === 429) throw new UserError(`${label} asks to slow down. Try again later.`, 429);
      console.warn(JSON.stringify({ level: "warn", message: "read", source: name, what, error: String(error) }));
      throw new UserError(`${label} does not answer for now.`, 503);
    }
  }
}
