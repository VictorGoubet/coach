import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "./db.ts";
import { UserError } from "./schemas.ts";

const SESSION_DAYS = 180;
const MAX_FAILURES = 10;
/** Across all addresses: high enough that a stranger cannot easily lock the owner out. */
const MAX_FAILURES_TOTAL = 300;
const FAILURE_WINDOW_MS = 15 * 60_000;

const sha256 = (value: string) => createHash("sha256").update(value).digest();
const same = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

const tooManyAttempts = () => new UserError("Too many attempts. Try again in 15 minutes.", 429, "too_many_attempts");

/** Two separate credentials, both settings of the host: a token for the coach's session, a password for the page. */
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

  /** Bound to the password, so changing it signs every browser out. */
  private sessionHash(session: string): string {
    return sha256(`${session}:${this.credentials.password}`).toString("hex");
  }

  async login(password: string, client = ""): Promise<{ session: string; maxAge: number }> {
    const expected = this.credentials.password ?? "";
    if (expected.length < 12) throw new UserError("COACH_PASSWORD is missing or shorter than 12 characters.", 401, "no_password_set");
    const now = this.clock().getTime();
    await this.db.all("DELETE FROM login_failure WHERE at < ?", new Date(now - FAILURE_WINDOW_MS).toISOString());
    if (await this.tooMany(client, MAX_FAILURES - 1, MAX_FAILURES_TOTAL - 1)) throw tooManyAttempts();
    // Counted before it is checked: attempts sent all at once see each other.
    const { id } = (await this.db.get<{ id: number }>("INSERT INTO login_failure (at, client) VALUES (?, ?) RETURNING id", new Date(now).toISOString(), client))!;
    if (await this.tooMany(client, MAX_FAILURES, MAX_FAILURES_TOTAL)) {
      await this.db.all("DELETE FROM login_failure WHERE id = ?", id);
      throw tooManyAttempts();
    }
    if (!same(password, expected)) throw new UserError("Wrong password.", 401, "wrong_password");
    await this.db.all("DELETE FROM login_failure WHERE client = ?", client);
    await this.db.all("DELETE FROM web_session WHERE expires_at < ?", new Date(now).toISOString());
    const session = randomBytes(32).toString("base64url");
    const expires = new Date(now + SESSION_DAYS * 86_400_000).toISOString();
    await this.db.all("INSERT INTO web_session VALUES (?, ?)", this.sessionHash(session), expires);
    return { session, maxAge: SESSION_DAYS * 86_400 };
  }

  private async tooMany(client: string, mine: number, total: number): Promise<boolean> {
    const failures = (await this.db.get<{ mine: number; total: number }>(
      "SELECT count(*) FILTER (WHERE client = ?)::int AS mine, count(*)::int AS total FROM login_failure", client,
    ))!;
    return failures.mine > mine || failures.total > total;
  }

  async checkSession(session: string): Promise<boolean> {
    const found = await this.db.get(
      "SELECT 1 FROM web_session WHERE hash = ? AND expires_at > ?", this.sessionHash(session), this.clock().toISOString(),
    );
    return found !== undefined;
  }

  async logout(session: string): Promise<void> {
    await this.db.all("DELETE FROM web_session WHERE hash = ?", this.sessionHash(session));
  }
}
