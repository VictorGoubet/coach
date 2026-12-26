import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Db } from "../data/db.ts";
import { UserError } from "../data/schemas.ts";

const SESSION_DAYS = 180;
const MAX_FAILURES = 10;
/** Across all addresses: high enough that a stranger cannot easily lock the owner out. */
const MAX_FAILURES_TOTAL = 300;
const FAILURE_WINDOW_MS = 15 * 60_000;

const START_HOURS = 24;
const MIN_PASSWORD = 12;

const derive = promisify<string, string, number, Buffer>(scrypt);
const hashed = async (password: string, salt = randomBytes(16).toString("hex")) => `${salt}:${(await derive(password, salt, 32)).toString("hex")}`;
const sha256 = (value: string) => createHash("sha256").update(value).digest();
const same = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

const tooManyAttempts = () => new UserError("Too many attempts. Try again in 15 minutes.", 429, "too_many_attempts");

/** A token for the coach, set on the host. The password of the page is chosen on the page, or set on the host too. */
export interface Credentials {
  token: string | undefined;
  password: string | undefined;
}

export class Auth {
  private readonly db: Db;
  private readonly credentials: Credentials;
  private readonly clock: () => Date;

  constructor(db: Db, credentials: Credentials, clock: () => Date = () => new Date()) {
    this.db = db;
    this.credentials = credentials;
    this.clock = clock;
  }

  /** A missing or short token lets nobody in. */
  checkToken(token: string): boolean {
    const expected = this.credentials.token ?? "";
    return expected.length >= 32 && same(token, expected);
  }

  private async chosen(): Promise<string | undefined> {
    return (await this.db.get<{ hash: string }>("SELECT hash FROM page_password"))?.hash;
  }

  /** Bound to the password, so changing it signs every browser out. */
  private async sessionHash(session: string): Promise<string> {
    return sha256(`${session}:${(await this.chosen()) ?? this.credentials.password}`).toString("hex");
  }

  private async matches(password: string): Promise<boolean> {
    const chosen = await this.chosen();
    if (chosen) return same(await hashed(password, chosen.split(":")[0]), chosen);
    const expected = this.credentials.password ?? "";
    if (expected.length < MIN_PASSWORD) throw new UserError("No password chosen yet: run bin/coach open.", 401, "no_password_set");
    return same(password, expected);
  }

  /** For the coach's key only: a link that works once, to choose the password without anyone else seeing it. */
  async startCode(): Promise<string> {
    const code = randomBytes(24).toString("hex");
    const now = this.clock().getTime();
    await this.db.all("DELETE FROM start_code");
    await this.db.all("INSERT INTO start_code VALUES (?, ?)", sha256(code).toString("hex"), new Date(now + START_HOURS * 3_600_000).toISOString());
    return code;
  }

  async choosePassword(code: string, password: string): Promise<{ session: string; maxAge: number; first: boolean }> {
    if (password.length < MIN_PASSWORD) throw new UserError("12 characters or more.", 400, "short_password");
    const used = await this.db.get("DELETE FROM start_code WHERE hash = ? AND expires_at > ? RETURNING hash", sha256(code).toString("hex"), this.clock().toISOString());
    if (!used) throw new UserError("This link has been used or is too old: run bin/coach open again.", 401, "old_link");
    const first = !(await this.chosen()) && !this.credentials.password;
    await this.db.all("INSERT INTO page_password VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET hash = excluded.hash", await hashed(password));
    await this.db.all("DELETE FROM web_session");
    return { ...(await this.open()), first };
  }

  private async open(): Promise<{ session: string; maxAge: number }> {
    const session = randomBytes(32).toString("base64url");
    const expires = new Date(this.clock().getTime() + SESSION_DAYS * 86_400_000).toISOString();
    await this.db.all("INSERT INTO web_session VALUES (?, ?)", await this.sessionHash(session), expires);
    return { session, maxAge: SESSION_DAYS * 86_400 };
  }

  async login(password: string, client = ""): Promise<{ session: string; maxAge: number }> {
    await this.confirm(password, client);
    await this.db.all("DELETE FROM web_session WHERE expires_at < ?", this.clock().toISOString());
    return this.open();
  }

  /** Counts the failures, so that nobody can try them all. */
  async confirm(password: string, client = ""): Promise<void> {
    const now = this.clock().getTime();
    await this.db.all("DELETE FROM login_failure WHERE at < ?", new Date(now - FAILURE_WINDOW_MS).toISOString());
    if (await this.tooMany(client, MAX_FAILURES - 1, MAX_FAILURES_TOTAL - 1)) throw tooManyAttempts();
    // Counted before it is checked: attempts sent all at once see each other.
    const { id } = (await this.db.get<{ id: number }>("INSERT INTO login_failure (at, client) VALUES (?, ?) RETURNING id", new Date(now).toISOString(), client))!;
    if (await this.tooMany(client, MAX_FAILURES, MAX_FAILURES_TOTAL)) {
      await this.db.all("DELETE FROM login_failure WHERE id = ?", id);
      throw tooManyAttempts();
    }
    if (!(await this.matches(password))) throw new UserError("Wrong password.", 401, "wrong_password");
    await this.db.all("DELETE FROM login_failure WHERE client = ?", client);
  }

  private async tooMany(client: string, mine: number, total: number): Promise<boolean> {
    const failures = (await this.db.get<{ mine: number; total: number }>(
      "SELECT count(*) FILTER (WHERE client = ?)::int AS mine, count(*)::int AS total FROM login_failure", client,
    ))!;
    return failures.mine > mine || failures.total > total;
  }

  /** On every request, so in one go: the hash is the one of `sessionHash`. */
  async checkSession(session: string): Promise<boolean> {
    const found = await this.db.get(
      `SELECT 1 FROM web_session WHERE expires_at > ?
         AND hash = encode(sha256(convert_to(?::text || ':' || coalesce((SELECT hash FROM page_password), ?::text), 'UTF8')), 'hex')`,
      this.clock().toISOString(), session, this.credentials.password ?? null,
    );
    return found !== undefined;
  }

  async logout(session: string): Promise<void> {
    await this.db.all("DELETE FROM web_session WHERE hash = ?", await this.sessionHash(session));
  }
}
