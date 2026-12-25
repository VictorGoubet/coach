import type { Activity, WatchDay } from "../data/model.ts";

/**
 * A place the person's data comes from. To add one: write its connector here, and add it to `CONNECTORS` in `index.ts`
 * and to `sources` in each language file. The key, the schedule, the history and the storage are common to all.
 */
export interface Connector {
  /** Short and stable: it is written in the database. */
  name: string;
  label: string;
  /** Where the person creates their key. */
  key_page: string;
  open(key: string, http: Http): Reader;
}

/** One person's account at a source, read-only. */
export interface Reader {
  /** Fails with `RefusedKey` when the source does not accept the key. */
  check(): Promise<void>;
  /** The figures of each day. */
  days(from: string, to: string, today: string): Promise<WatchDay[]>;
  /** Latest first, a page at a time. Without `from`, everything. */
  activities(from: string | undefined, to: string, timezone: string): AsyncIterable<Activity[]>;
  /** How hard an activity felt to them, out of ten, if they rated it. */
  effort(id: string): Promise<number | null>;
  /** What the coach asks for by itself. */
  read(what: string, input: Record<string, string | undefined>, today: string, timezone: string, /** False when the person does not trust the exercises recognised. */ exercises: boolean): Promise<unknown>;
}

export interface Http {
  fetch: typeof fetch;
  now: () => number;
}

/** The source answered with an error. */
export class SourceError extends Error {
  readonly status: number;
  readonly retryAfter: number;
  constructor(status: number, retryAfter = 0) {
    super(`The source answered ${status}`);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}
export class RefusedKey extends Error {}

async function ask(http: Http, url: string, method: string, authorization: string, accept = "*/*"): Promise<Response> {
  const response = await http.fetch(url, {
    method,
    headers: { Accept: accept, Authorization: authorization },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return response;
  await response.body?.cancel();
  throw new SourceError(response.status, Number(response.headers.get("retry-after")) || 0);
}
export const call = async (http: Http, url: string, method: string, authorization: string): Promise<string> => (await ask(http, url, method, authorization, method === "GET" ? "application/json" : undefined)).text();
export const download = async (http: Http, url: string, authorization: string): Promise<Buffer> => Buffer.from(await (await ask(http, url, "GET", authorization)).arrayBuffer());

export async function collect<T>(pages: AsyncIterable<T[]>): Promise<T[]> {
  const all: T[] = [];
  for await (const page of pages) all.push(...page);
  return all;
}
