import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, test } from "node:test";
import { serve } from "@hono/node-server";
import { essential } from "../src/server/coach/context.ts";
import { createApp } from "../src/server/http/api.ts";
import { save } from "../src/server/memory/save.ts";
import { TOKEN, fakeStore } from "./helpers.ts";

const SOURCE = join(import.meta.dirname, "..");
const COACH = { Authorization: `Bearer ${TOKEN}` };
const servers: { close: () => void }[] = [];
after(() => servers.forEach((s) => s.close()));

async function platform(token = TOKEN) {
  const fake = await fakeStore();
  const app = createApp(fake.database, { token, password: undefined }, { clock: () => fake.clock.now });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => app.request(path, { method: "POST", headers, body: JSON.stringify(body) });
  const code = async () => ((await (await post("/api/start-code", {}, COACH)).json()) as { code: string }).code;
  const rpc = async (method: string, params: object = {}) => ((await (await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, COACH)).json()) as { result: any }).result;
  const call = async (name: string, input: object = {}) => {
    const { content, isError } = await rpc("tools/call", { name, arguments: input });
    return { text: content[0].text as string, isError: Boolean(isError) };
  };
  return { ...fake, app, post, code, rpc, call };
}

test("the password is chosen on the page, from a link that works once", async () => {
  const { app, post, code, store, clock } = await platform();
  assert.equal(((await (await post("/api/login", { password: "whatever it is" })).json()) as { code: string }).code, "no_password_set");
  assert.equal((await post("/api/start-code", {})).status, 401, "only the coach's key makes a link");
  const first = await code();
  assert.equal((await post("/api/start", { code: first, password: "short" })).status, 400);
  assert.equal((await post("/api/start", { code: "0".repeat(48), password: "a password to keep" })).status, 401);
  const chosen = await post("/api/start", { code: first, password: "a password to keep", person: { language: "en", timezone: "America/Montreal" } });
  assert.equal(chosen.status, 200);
  const page = { Cookie: chosen.headers.get("set-cookie")!.split(";")[0]!, "X-Coach": "1" };
  assert.equal((await app.request("/api/page", { headers: page })).status, 200);
  assert.deepEqual([(await store.person()).language, (await store.person()).timezone], ["en", "America/Montreal"]);
  assert.equal((await post("/api/start", { code: first, password: "someone else here" })).status, 401, "once only");
  assert.equal((await post("/api/login", { password: "a password to keep" })).status, 200);
  assert.equal((await post("/api/login", { password: "a password to kee" })).status, 401);
  assert.equal((await post("/api/start-code", {}, page)).status, 401, "a stolen page cannot change the password");

  assert.equal((await post("/api/key", { password: "wrong password!" }, page)).status, 401);
  assert.deepEqual(await (await post("/api/key", { password: "a password to keep" }, page)).json(), { key: TOKEN });

  const old = await code();
  clock.now = new Date(clock.now.getTime() + 25 * 3_600_000);
  assert.equal((await post("/api/start", { code: old, password: "one day too late" })).status, 401);
  assert.equal((await post("/api/start", { code: await code(), password: "a new one for them", person: { language: "fr" } })).status, 200);
  assert.equal((await app.request("/api/page", { headers: page })).status, 401, "a new password signs every browser out");
  assert.equal((await store.person()).language, "en", "only the first visit sets the language");
});

test("the first meeting goes on, subject by subject, until the program is agreed", async () => {
  const { store, say } = await platform();
  const { page } = await import("../src/server/page/page.ts");
  await say("hello");
  assert.match(await essential(store), /VERY FIRST CONVERSATION/);
  assert.equal((await page(store)).fresh, true);
  const saved = await save(store, { person: { name: "Sam", born: "1990-01-01", height: 170, meeting: { you: "done" } }, goals: [{ title: "Goal", text: "Swim 1 km" }] });
  assert.match(String(saved.first_meeting), /^1 of 8 subjects done\. Next: .*`sport`/);
  const text = await essential(store);
  assert.match(text, /NOT FINISHED: 1 of 8.*constraints.*portrait.*program/);
  assert.doesNotMatch(text, /VERY FIRST|what to call them|date of birth|document `goal`|every morning/);
  const { fresh, meeting } = await page(store);
  assert.deepEqual([fresh, meeting?.count, meeting?.topics[0]], [false, 1, { key: "you", state: "done" }]);

  await save(store, {
    person: { meeting: { sport: "done", goal: "done", health: "done", week: "done", food: "skipped", recovery: "skipped", together: "done" } },
    notes: [{ topic: "constraints", title: "Rules", text: "No jumping", recall: "always" }],
  });
  assert.match(await essential(store), /8 of 8.*close the meeting/);
  const last = await save(store, {
    person: { meeting: {} },
    notes: [{ topic: "portrait", title: "Sam", text: "Swims.", recall: "session" }, { topic: "program", title: "P", text: "" }],
    routines: [{ title: "Swim", activity: "swimming", days: [1] }],
  });
  assert.equal(last.first_meeting, "Over.");
  assert.doesNotMatch(await essential(store), /FIRST MEETING/);
  assert.equal((await page(store)).meeting, null);
});

test("someone the coach has known for a while is not met again", async () => {
  const { store } = await platform();
  await save(store, { person: { name: "Sam" }, notes: [{ topic: "constraints", title: "Rules", text: "No jumping", recall: "always" }] });
  assert.doesNotMatch(await essential(store), /FIRST MEETING/);
});

test("any app that speaks the protocol gets the coach, its brief, its knowledge and its memory", async () => {
  const { app, post, rpc, call, store } = await platform();
  assert.equal((await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 401);
  assert.equal((await app.request("/mcp", { headers: COACH })).status, 405);
  assert.equal((await post("/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, COACH)).status, 202);
  const hello = await rpc("initialize", { protocolVersion: "2025-06-18" });
  assert.equal(hello.protocolVersion, "2025-06-18");
  assert.match(hello.instructions, /call `start`/);
  const names = ((await rpc("tools/list")).tools as { name: string }[]).map((t) => t.name);
  assert.ok(["start", "hear", "save", "knowledge", "stats"].every((name) => names.includes(name)));
  assert.ok(!names.includes("add_photo"), "an app has no disk");

  const begun = await call("start");
  assert.match(begun.text, /Their page: http:\/\/localhost\n/);
  assert.match(begun.text, /# You are the coach[\s\S]*VERY FIRST CONVERSATION/);
  assert.match((await call("hear", { words: "I ran 10 km" })).text, /Message 1 recorded/);
  assert.equal((await store.pending())[0]!.text, "I ran 10 km");
  assert.equal((await call("save", { messages: [1], moments: [{ activity: "run", title: "10 km" }] })).isError, false);
  assert.equal((await store.pending()).length, 0);
  assert.match((await call("save", { moments: [{ activity: "run", day: "tomorrow" }] })).text, /moments\[0\]\.day/);

  assert.match((await call("knowledge", { topic: "strength#deload" })).text, /^## deload\n\n\*\*Certainty/);
  assert.match((await call("knowledge", { topic: "playbook" })).text, /## 10\. Is the plan working/);
  const found = (await call("knowledge", { topic: "jet lag after a flight" })).text;
  assert.match(found, /^- `life#travel-and-jet-lag`: \*\*Certainty/);
  assert.ok(found.length < 3000, "a list to choose from, not the texts");
  assert.doesNotMatch((await call("knowledge", { topic: "../package" })).text, /"dependencies"/, "nothing outside the folder");
  assert.equal((await call("knowledge", { topic: "zzzz" })).isError, true);
});

/** A folder just cloned, a Vercel that says yes to everything, and its address answered by a platform of ours. */
async function clone() {
  const home = mkdtempSync(join(tmpdir(), "coach-start-"));
  for (const name of ["bin", "package.json", "AGENTS.md"]) cpSync(join(SOURCE, name), join(home, name), { recursive: true });
  const fakes = mkdtempSync(join(tmpdir(), "coach-fakes-"));
  const log = join(fakes, "log");
  writeFileSync(log, "");
  writeFileSync(join(fakes, "npx"), `#!/bin/sh
shift 2
echo "$@" >> "${log}"
case "$1" in
  teams) cat "${fakes}/teams" ;;
  env) cat > "${fakes}/token" ;;
  integration) [ -f "${fakes}/terms" ] || { echo "terms not accepted" >&2; exit 1; } ;;
  deploy) ls -a > "${fakes}/deployed" ;;
esac
`);
  const spaces = (...plans: string[]) => writeFileSync(join(fakes, "teams"), JSON.stringify({ teams: plans.map((plan) => ({ slug: `sam-${plan}`, name: "Sam", plan })) }));
  spaces("hobby", "pro");
  for (const opener of ["open", "xdg-open"]) writeFileSync(join(fakes, opener), `#!/bin/sh\necho "$1" > "${fakes}/opened"\n`);
  for (const name of ["npx", "open", "xdg-open"]) chmodSync(join(fakes, name), 0o755);
  const fake = await fakeStore();
  let token = "";
  const port = await new Promise<number>((ready) => {
    const fetch = (request: Request) => {
      token = existsSync(join(fakes, "token")) ? readFileSync(join(fakes, "token"), "utf8") : "";
      return createApp(fake.database, { token, password: undefined }).fetch(request);
    };
    servers.push(serve({ fetch, port: 0 }, (info: AddressInfo) => ready(info.port)));
  });
  writeFileSync(join(fakes, "net.mjs"), `const real = fetch; globalThis.fetch = (url, init) => real(String(url).replace(/^https:\\/\\/coach-\\w+\\.vercel\\.app/, "http://localhost:${port}"), init);`);
  const { COACH_URL: _, COACH_TOKEN: __, ...env } = process.env;
  const coach = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((done) => {
      const child = spawn("node", [join(home, "bin/coach"), ...args], { env: { ...env, PATH: `${fakes}${delimiter}${env.PATH}`, NODE_OPTIONS: `--import ${join(fakes, "net.mjs")}` } });
      let out = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (out += d));
      child.on("close", (code) => done({ code: code!, out }));
      child.stdin.end("{}");
    });
  return { home, fakes, spaces, coach, calls: () => readFileSync(log, "utf8").trim().split("\n") };
}

test("one command installs everything, asks where when there is a choice, and goes on where it stopped", async () => {
  const { home, fakes, coach, calls } = await clone();
  assert.match((await coach("hook", "session-start")).out, /NO COACH CONNECTED.*docs\/install\.md/);
  const asked = await coach("setup");
  assert.equal(asked.code, 1);
  assert.match(asked.out, /sam-hobby \(Sam, free, personal\)[\s\S]*sam-pro[\s\S]*never an employer's[\s\S]*setup --team/);
  assert.deepEqual(calls(), ["--version", "teams ls --json"], "nothing is created before the answer");

  const stopped = await coach("setup", "--team", "sam-hobby");
  assert.equal(stopped.code, 1);
  assert.match(stopped.out, /sam-hobby\/~\/integrations\/accept-terms\/neon/);
  assert.equal(existsSync(join(home, ".coach/connection.json")), false);
  assert.ok(calls().slice(2 + 2).every((c) => c.endsWith("--scope sam-hobby")), "never in another space");

  writeFileSync(join(fakes, "terms"), "");
  const done = await coach("setup");
  assert.equal(done.code, 0, done.out);
  assert.equal(calls().filter((c) => c.startsWith("project create")).length, 1, "what is done is not done twice");
  const { url, token } = JSON.parse(readFileSync(join(home, ".coach/connection.json"), "utf8"));
  assert.match(url, /^https:\/\/coach-\w+\.vercel\.app$/);
  assert.equal(statSync(join(home, ".coach/connection.json")).mode & 0o077, 0, "for the person alone");
  assert.ok(!done.out.includes(token) && !calls().join().includes(token), "the key is never shown");
  assert.match(readFileSync(join(fakes, "opened"), "utf8"), /#start-\w{48}\n$/);
  assert.doesNotMatch(done.out, /#start-/, "nor the link, once the page is open");
  const deployed = readFileSync(join(fakes, "deployed"), "utf8");
  assert.ok(deployed.includes("AGENTS.md") && !deployed.includes(".coach"));

  assert.match((await coach("hook", "session-start")).out, /VERY FIRST CONVERSATION/, "the next conversation is the coach");
  assert.match((await coach("setup")).out, /Up to date/);
  assert.match((await coach("open", "--link")).out, /#start-\w{48}/);
});

test("someone with a personal space alone is not asked anything", async () => {
  const { fakes, spaces, coach } = await clone();
  spaces("hobby");
  writeFileSync(join(fakes, "terms"), "");
  const { code, out } = await coach("setup");
  assert.equal(code, 0, out);
});
