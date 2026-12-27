import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { Refused } from "../../../bin/tools.js";
import { HOOK_LIMIT, essential, more, turn } from "../coach/context.ts";
import { answer } from "../coach/mcp.ts";
import { exportArchive } from "../data/archive.ts";
import type { Database } from "../data/db.ts";
import type { Author, MeasureRow } from "../data/model.ts";
import { type MessageInput, UserError, messageSchema, parse } from "../data/schemas.ts";
import { Store } from "../data/store.ts";
import { shownDishes } from "../memory/dishes.ts";
import { forget } from "../memory/forget.ts";
import { save } from "../memory/save.ts";
import { show } from "../memory/show.ts";
import { nutrition } from "../page/nutrition.ts";
import { page } from "../page/page.ts";
import { direction } from "../progress/direction.ts";
import { evolution } from "../progress/evolution.ts";
import { rhythm } from "../progress/planned.ts";
import { goalsOf, profile } from "../progress/profile.ts";
import { stats } from "../progress/stats.ts";
import { trend } from "../progress/trends.ts";
import { publicKey } from "../reminders/push.ts";
import { type Sending, listen, remind, unlisten } from "../reminders/reminders.ts";
import { type SourceOptions, Sources } from "../sources/index.ts";
import { addDays, isDay } from "../time.ts";
import { allCards, picturesFor } from "../training/cards.ts";
import { readPicture } from "../training/pictures.ts";
import { program } from "../training/program.ts";
import { lived } from "../training/done.ts";
import { layToday } from "../training/lay.ts";
import { sessionPage } from "../training/session.ts";
import { Auth, type Credentials } from "./auth.ts";
import { SECURITY_HEADERS } from "./headers.ts";

const COOKIE = "coach";
const COOKIE_OPTIONS = { path: "/", httpOnly: true, secure: true, sameSite: "Strict" } as const;
const MB = 1024 * 1024;

/** Free hosts refuse bodies above 4.5 MB, so the platform says so first, in words. */
const MAX_BODY = 4 * MB;

type Env = {
  Variables: { author: Author; store: Store };
  Bindings: { incoming?: { socket: { remoteAddress?: string } } };
};

interface AppOptions {
  clock?: () => Date;
  webDir?: string | undefined;
  /** Behind a proxy every request has the same address: the header, set by the host, that carries the real one. */
  clientHeader?: string | undefined;
  sources?: Pick<SourceOptions, "fetch" | "background" | "connectors">;
}

export function createApp(database: Database, credentials: Credentials, options: AppOptions = {}) {
  const app = new Hono<Env>();
  const sources = new Sources(database, { ...options.sources, secret: credentials.token ?? "", clock: options.clock });
  const withAuth = <T>(work: (auth: Auth) => Promise<T>) => database.use((db) => work(new Auth(db, credentials, options.clock)));
  const client = (c: Context<Env>) =>
    (options.clientHeader && c.req.header(options.clientHeader)) || c.env?.incoming?.socket.remoteAddress || "";
  const tooLarge = () => {
    throw new UserError("Too large to send.", 413, "too_large");
  };

  const sending: Sending = { secret: credentials.token ?? "", fetch: options.sources?.fetch ?? fetch };

  const json = bodyLimit({ maxSize: MAX_BODY, onError: tooLarge });

  app.use(async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) c.header(name, value);
  });

  app.onError((error, c) => {
    if (error instanceof UserError) return c.json({ error: error.message, code: error.code }, error.status);
    if (error instanceof SyntaxError) return c.json({ error: "The JSON sent cannot be read." }, 400);
    console.error(JSON.stringify({ level: "error", path: c.req.path, error: String(error) }));
    return c.json({ error: "Internal error." }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  app.use("/api/*", async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  });

  app.post("/api/login", bodyLimit({ maxSize: 10_000, onError: tooLarge }), async (c) => {
    const { password } = await c.req.json<{ password?: unknown }>();
    if (typeof password !== "string") throw new UserError("The password is missing.");
    const { session, maxAge } = await withAuth((auth) => auth.login(password, client(c)));
    setCookie(c, COOKIE, session, { ...COOKIE_OPTIONS, maxAge });
    return c.json({ ok: true });
  });

  /** The first visit, or a forgotten password: the link opened by `bin/coach open` stands for the old one. */
  app.post("/api/start", bodyLimit({ maxSize: 10_000, onError: tooLarge }), async (c) => {
    const { code, password, person } = await c.req.json<{ code?: unknown; password?: unknown; person?: unknown }>();
    if (typeof code !== "string" || typeof password !== "string") throw new UserError("The password is missing.");
    const { session, maxAge, first } = await withAuth((auth) => auth.choosePassword(code, password));
    // The browser knows their language and their time zone: one question less.
    if (first && person) await database.use((db) => save(new Store(db, options.clock), { person: person as object }, "person")).catch(() => {});
    setCookie(c, COOKIE, session, { ...COOKIE_OPTIONS, maxAge });
    return c.json({ ok: true });
  });

  /** Called by the host every few hours, to bring in what the watch has and send what is due. It says nothing and limits itself: a stranger gains nothing by calling it. */
  app.get("/api/remind", async (c) => {
    await sources.refresh({ wait: 20_000 });
    await database.use((db) => remind(new Store(db, options.clock), sending));
    return c.json({ ok: true });
  });

  /** The coach's tools for any app that speaks the Model Context Protocol, with the coach's key. */
  app.all("/mcp", json, async (c) => {
    const bearer = bearerOf(c);
    if (!bearer || !(await withAuth(async (auth) => auth.checkToken(bearer)))) return c.json({ error: "The coach's key is missing or wrong." }, 401, { "WWW-Authenticate": "Bearer" });
    if (c.req.method !== "POST") return c.body(null, 405, { Allow: "POST" });
    const request = async (method: string, route: string, body?: string | Uint8Array) => {
      const response = await app.request(new URL(`/api/${route}`, c.req.url).href, { method, headers: { Authorization: `Bearer ${bearer}` }, ...(body === undefined ? {} : { body: body as BodyInit }) });
      if (response.ok) return response;
      const { error } = (await response.json().catch(() => ({}))) as { error?: string };
      throw response.status < 500 && error ? new Refused(error) : new Error(error ?? String(response.status));
    };
    const link = {
      request, session: "app",
      get: async (route: string) => (await request("GET", route)).text(),
      post: async (route: string, value: unknown) => (await request("POST", route, JSON.stringify(value))).json(),
    };
    const said = await c.req.json();
    const answers = (await Promise.all([said].flat().map((call) => answer(call as Parameters<typeof answer>[0], link)))).filter((a) => a !== undefined);
    return answers.length ? c.json(Array.isArray(said) ? answers : answers[0]!) : c.body(null, 202);
  });

  app.use("/api/*", async (c, next) => {
    const bearer = bearerOf(c);
    const cookie = getCookie(c, COOKIE);
    if (bearer && (await withAuth(async (auth) => auth.checkToken(bearer)))) c.set("author", "coach");
    else if (cookie && (await withAuth((auth) => auth.checkSession(cookie)))) {
      // A header another site cannot send, on top of the SameSite cookie.
      if (c.req.method !== "GET" && c.req.header("X-Coach") !== "1") throw new UserError("Request refused.", 401);
      c.set("author", "person");
    } else throw new UserError("Sign-in required.", 401);
    await next();
  });

  app.post("/api/logout", async (c) => {
    await withAuth((auth) => auth.logout(getCookie(c, COOKIE) ?? ""));
    deleteCookie(c, COOKIE, COOKIE_OPTIONS);
    c.header("Clear-Site-Data", '"cache"');
    return c.json({ ok: true });
  });

  app.post("/api/start-code", async (c) => {
    if (c.get("author") !== "coach") throw new UserError("Request refused.", 401);
    return c.json({ code: await withAuth((auth) => auth.startCode()) });
  });
  /** To connect an app from the page: the key opens everything, so the password is asked again. */
  app.post("/api/key", json, async (c) => {
    const { password } = await c.req.json<{ password?: unknown }>();
    if (c.get("author") !== "person" || typeof password !== "string") throw new UserError("Request refused.", 401);
    await withAuth((auth) => auth.confirm(password, client(c)));
    return c.json({ key: credentials.token });
  });

  // --- the sources: they wait for another server, so they must not keep a database connection meanwhile ---

  app.get("/api/sources", async (c) => c.json(await sources.status()));
  app.post("/api/sources/sync", async (c) => {
    await sources.refresh({ force: c.get("author") === "coach", wait: 20_000 });
    return c.json(await sources.status());
  });
  app.post("/api/sources/:source", json, async (c) => {
    // A key pasted in a conversation would stay in it: only the page takes one.
    if (c.get("author") !== "person") throw new UserError("The person connects it themselves, on their page, in the settings.", 401);
    return c.json(await sources.get(c.req.param("source")).connect((await c.req.json<{ key?: unknown }>()).key));
  });
  app.delete("/api/sources/:source", async (c) => {
    if (c.get("author") !== "person") throw new UserError("The person disconnects it themselves, on their page, in the settings.", 401);
    return c.json(await sources.get(c.req.param("source")).disconnect());
  });
  app.get("/api/sources/:source/:what", async (c) => c.json(await sources.get(c.req.param("source")).read(c.req.param("what"), c.req.query())));

  app.get("/api/pictures/:id/:frame", async (c) => {
    const bytes = await readPicture(c.req.param("id"), c.req.param("frame"), options.sources?.fetch ?? fetch);
    return c.body(bytes, 200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=31536000, immutable" });
  });

  /** The coach always starts from what the watch knows now. */
  app.on(["GET", "POST"], ["/api/context", "/api/messages"], async (c, next) => {
    if (c.req.query("level") !== "more") await sources.refresh();
    await next();
  });

  app.use("/api/*", async (c, next) => {
    await database.use(async (db) => {
      const store = new Store(db, options.clock);
      c.set("store", store);
      await layToday(store);
      await next();
    });
  });

  // --- for the coach's session ---

  app.get("/api/context", async (c) =>
    c.text(
      c.req.query("level") === "more"
        ? await more(c.get("store"), c.req.query("hook") ? HOOK_LIMIT : undefined)
        : await essential(c.get("store"), new URL(c.req.url).origin),
    ),
  );
  app.post("/api/messages", json, async (c) => {
    const store = c.get("store");
    const message = parse(messageSchema, await c.req.json<MessageInput>());
    const at = message.at ?? store.now().toISOString();
    const saved = await store.addMessage({ ...message, at });
    return c.json({ ...saved, context: await turn(store, { id: saved.id, at }) });
  });
  app.get("/api/pending", async (c) => {
    const session = c.req.query("session");
    const store = c.get("store");
    return c.json([...(await (session === undefined ? store.leftover() : store.pending(session))), ...(await store.unsorted())]);
  });
  app.get("/api/measures", async (c) => c.json(c.req.query("by") === "name" ? byName(await c.get("store").followed()) : await c.get("store").followed()));

  // --- for both ---

  app.post("/api/save", json, async (c) => c.json(await save(c.get("store"), await c.req.json(), c.get("author"))));
  app.post("/api/stats", json, async (c) => c.json(await stats(c.get("store"), await c.req.json())));
  app.post("/api/forget", json, async (c) => c.json(await forget(c.get("store"), await c.req.json())));
  app.get("/api/search", async (c) => c.json(await c.get("store").search(c.req.query() as object)));
  app.get("/api/journal", async (c) => c.json(await c.get("store").journal(c.req.query() as object)));
  app.get("/api/evolution", async (c) => c.json(await evolution(c.get("store"), c.req.query())));
  app.get("/api/trends/:id", async (c) => c.json(await trend(c.get("store"), c.req.param("id"), c.req.query("days"), c.req.query("type"))));
  app.get("/api/show/:kind/:id", async (c) => c.json(await show(c.get("store"), c.req.param("kind"), number(c, "id"), c.get("author") === "coach")));
  app.get("/api/program", async (c) => c.json(await program(c.get("store"))));
  app.get("/api/exercises", async (c) => c.json(await allCards(c.get("store"), (await c.get("store").agreedSessions()).flatMap((s) => s.exercises ?? []))));
  app.get("/api/pictures", async (c) => {
    const { name, like } = c.req.query();
    if (!name) throw new UserError("Say which exercise: `name`.");
    return c.json(await picturesFor(c.get("store"), name, like));
  });
  app.get("/api/dishes", async (c) => c.json(await shownDishes(c.get("store"))));
  app.get("/api/rhythm", async (c) => c.json(await rhythm(c.get("store"))));
  app.get("/api/nutrition", async (c) => c.json(await nutrition(c.get("store"))));
  app.get("/api/traits", async (c) => c.json(await c.get("store").traits()));
  app.get("/api/events", async (c) => c.json(await c.get("store").events()));
  app.get("/api/documents", async (c) => c.json(await c.get("store").documents()));

  app.get("/api/photos", async (c) => c.json(await c.get("store").photos()));
  app.post("/api/photos", json, async (c) => {
    const day = c.req.query("day");
    if (day !== undefined && !isDay(day)) throw new UserError("Expected a date written YYYY-MM-DD.");
    const caption = (c.req.query("caption") ?? "").slice(0, 1000);
    return c.json(await c.get("store").addPhoto(new Uint8Array(await c.req.arrayBuffer()), day, caption));
  });
  app.get("/api/photos/:id/file", async (c) => {
    const { mime, bytes } = await c.get("store").readPhoto(number(c, "id"));
    // A photo never changes. The browser lets go of it as the nightly copies do.
    return c.body(new Uint8Array(bytes), 200, { "Content-Type": mime, "Cache-Control": "private, max-age=2592000, immutable" });
  });

  // --- for the page ---

  app.get("/api/person", async (c) => c.json(await c.get("store").person()));
  app.get("/api/week", async (c) => {
    const store = c.get("store");
    return c.json(await lived(store, c.req.query("next") ? addDays(await store.today(), 7) : undefined));
  });
  app.get("/api/session/:from/:id", async (c) => c.json(await sessionPage(c.get("store"), c.req.param("from"), number(c, "id"))));
  app.get("/api/goals", async (c) => c.json(await goalsOf(c.get("store"))));
  app.get("/api/direction", async (c) => c.json(await direction(c.get("store"))));
  app.get("/api/profile", async (c) => c.json(await profile(c.get("store"))));
  app.get("/api/page", async (c) => c.json(await page(c.get("store"))));

  app.get("/api/notifications", (c) => c.json({ key: publicKey(sending.secret) }));
  app.post("/api/notifications", json, async (c) => {
    if (c.get("author") !== "person") throw new UserError("The person turns them on themselves, on their page, in the settings.", 401);
    await listen(c.get("store"), await c.req.json(), c.req.header("Origin") ?? new URL(c.req.url).origin, sending);
    return c.json({ ok: true });
  });
  app.delete("/api/notifications", json, async (c) => {
    await unlisten(c.get("store"), String((await c.req.json<{ endpoint?: unknown }>()).endpoint));
    return c.json({ ok: true });
  });

  // --- copies ---

  app.get("/api/export", async (c) =>
    c.body(exportArchive(database, c.req.query("photos") !== "0"), 200, {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="coach-${await c.get("store").today()}.tar.gz"`,
    }),
  );
  /** Told by the scheduled copy once it is stored elsewhere, so that a copy that stops is noticed. */
  app.post("/api/backups", async (c) => {
    await c.get("store").backedUp();
    return c.json({ ok: true });
  });

  app.all("/api/*", () => {
    throw new UserError("Unknown address.", 404);
  });
  if (options.webDir) app.use("/*", serveStatic({ root: options.webDir }));
  return app;
}

/** For the coach: a hundred exercises are one measure with a hundred subjects. */
const byName = (measures: MeasureRow[]) =>
  [...Map.groupBy(measures, (m) => JSON.stringify([m.name, m.unit]))].map(([, found]) => {
    const { id, name, unit, daily, description, area, subject, aliases } = found[0]!;
    const common = { name, unit, daily, ...(description ? { description } : {}), ...(area ? { area } : {}) };
    return found.length === 1 ? { id, ...common, ...(subject === null ? {} : { subject }), ...(aliases.length ? { aliases } : {}) } : { ...common, subjects: Object.fromEntries(found.map((m) => [m.subject ?? "", m.id])) };
  });

const bearerOf = (c: Context) => c.req.header("Authorization")?.match(/^Bearer (.+)$/i)?.[1];

function number(c: Context, name: string): number {
  const value = Number(c.req.param(name));
  if (!Number.isInteger(value) || value < 1) throw new UserError("Invalid number.");
  return value;
}
