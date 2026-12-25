// Puts the platform online and links this folder to it. No dependency on purpose: it runs right after a clone.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
/** Neither personal data nor what is built again, and no git history: Vercel would check who wrote it. */
const LEFT_OUT = new Set([".git", ".coach", ".vercel", "node_modules", "dist", "data"]);
const WAIT_MS = 90_000;
/** One major version: its options change from one to the next. */
const VERCEL = "vercel@69";
/** A company computer often points npm at a registry of its own. */
const PUBLIC = { npm_config_registry: "https://registry.npmjs.org" };
const say = (line) => console.log(line);

function run(command, args, { cwd, input, env, capture = false } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, shell: process.platform === "win32", stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", capture ? "ignore" : "inherit"] });
    let out = "";
    child.stdout?.on("data", (chunk) => (out += chunk));
    child.on("error", fail);
    child.on("close", (code) => done({ ok: code === 0, out: out.trim() }));
    child.stdin?.end(input);
  });
}

const option = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
}
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined);
/** True when a coach answers there and knows this key. */
async function answers({ url, token }) {
  try {
    const response = await fetch(new URL("/api/person", url), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    return response.ok && "timezone" in (await response.json());
  } catch {
    return false;
  }
}

/** What they will say is private: when there is a choice, the person makes it, never the agent. */
async function chooseTeam(vercel, args) {
  const read = async () => {
    const { ok, out } = await vercel(["teams", "ls", "--json"], { capture: true });
    return ok ? JSON.parse(out).teams : undefined;
  };
  if (!(await vercel(["--version"], { capture: true })).ok) throw new Error(`the Vercel tool cannot be downloaded. Check the connection: npx --yes ${VERCEL} --version`);
  let teams = await read();
  if (!teams) {
    say("Sign in to Vercel, or create a free account: open the link below.");
    if (!(await vercel(["login"])).ok || !(teams = await read())) throw new Error("the sign-in to Vercel did not finish. Run the same command again");
  }
  const wanted = option(args, "--team");
  if (wanted) {
    if (teams.some((t) => t.slug === wanted)) return wanted;
    throw new Error(`no space called "${wanted}". There are: ${teams.map((t) => t.slug).join(", ")}`);
  }
  // Vercel keeps its free plan for personal use: alone, there is nothing to ask.
  if (teams.length === 1 && teams[0].plan === "hobby") return teams[0].slug;
  const list = teams.map((t) => `  ${t.slug} (${t.name}, ${t.plan === "hobby" ? "free, personal" : `${t.plan} plan, often a company's`})`).join("\n");
  throw new Error(
    `nothing created yet, one answer is needed: in which Vercel space?\n${list}\n` +
      "It will hold private data: a personal space, never an employer's. An agent asks the person. Then: bin/coach setup --team <name>\n" +
      `Another account? npx ${VERCEL} logout, then bin/coach setup`,
  );
}

export async function setup(args, { WORK, request, connection }) {
  const [saved, linked] = ["setup.json", "connection.json"].map((name) => path.join(WORK, name));
  const state = readJson(saved) ?? { project: `coach-${randomBytes(3).toString("hex")}`, token: randomBytes(32).toString("hex"), done: [] };
  if (!fs.existsSync(saved) && connection().url) throw new Error(`this folder is already linked to ${connection().url}, which was not installed from here. It is updated where it was installed`);

  const site = fs.mkdtempSync(path.join(os.tmpdir(), "coach-site-"));
  const vercel = (command, options) => run("npx", ["--yes", VERCEL, ...command, ...(state.team ? ["--scope", state.team] : [])], { cwd: site, env: PUBLIC, ...options });
  try {
    state.team ??= await chooseTeam(vercel, args);
    write(saved, state);
    fs.cpSync(ROOT, site, { recursive: true, filter: (from) => !LEFT_OUT.has(path.relative(ROOT, from)) && !path.basename(from).startsWith(".env") });

    const step = async (name, title, command, { input, hint = "", always = false } = {}) => {
      if (state.done.includes(name) && !always) return;
      say(`\n> ${title}`);
      if (!(await vercel(command, input === undefined ? {} : { input })).ok) throw new Error(`"${title}" failed, see above. ${hint}Run the same command again: it goes on from here`);
      if (!always) state.done.push(name);
      write(saved, state);
    };
    await step("project", "Creating the project", ["project", "create", state.project]);
    await step("link", "Linking it", ["link", "--yes", "--project", state.project], { always: true });
    await step("key", "Giving it the coach's key", ["env", "add", "COACH_TOKEN", "--environment", "production", "--sensitive", "--force", "--yes"], { input: state.token });
    await step("database", "Creating the free database (Neon)", ["integration", "add", "neon", "--billing-plan", "free_v3", "--meta", "region=fra1", "--meta", "auth=false", "--name", state.project, "-e", "production", "--no-env-pull"], {
      hint: `If it is about Neon's terms, the person reads and accepts them in their own terminal: npx ${VERCEL} integration accept-terms neon --scope ${state.team}. `,
    });
    await step("deploy", "Putting it online, one or two minutes", ["deploy", "--prod", "--yes"], { always: true });
  } finally {
    fs.rmSync(site, { recursive: true, force: true });
  }

  const link = { url: `https://${state.project}.vercel.app`, token: state.token };
  for (const end = Date.now() + WAIT_MS; !(await answers(link)); await new Promise((r) => setTimeout(r, 3_000)))
    if (Date.now() > end) throw new Error(`${link.url} does not answer. Run the same command again, or look at the project on vercel.com`);
  const first = !fs.existsSync(linked);
  write(linked, link);
  if (!first) return say(`\nUp to date: ${link.url}`);
  say(`\nOnline: ${link.url}`);
  await open(args, { request, connection });
  say(`\nNow open a NEW conversation in this folder, and say hello to your coach.\nOn your phone: docs/apps.md`);
}

/** The code works once: whoever runs this never sees the password. */
export async function open(args, { request, connection }) {
  const { code } = await (await request("POST", "start-code")).json();
  const link = `${new URL("/", connection().url)}#start-${code}`;
  const opener = { darwin: ["open"], win32: ["cmd", "/c", "start", '""'] }[process.platform] ?? ["xdg-open"];
  const opened = !args.includes("--link") && (await run(opener[0], [...opener.slice(1), link], { capture: true }).catch(() => ({ ok: false }))).ok;
  say(opened ? "Your page just opened in the browser: choose your password there." : `Open this link to choose your password. It works once, for 24 hours:\n${link}`);
}

async function secret(question) {
  if (!process.stdin.isTTY) return fs.readFileSync(0, "utf8").trim();
  process.stdout.write(question);
  process.stdin.setRawMode(true);
  let typed = "";
  try {
    for await (const chunk of process.stdin)
      for (const char of String(chunk)) {
        if (char === "\r" || char === "\n") return typed.trim();
        if (char === "\u0003") throw new Error("stopped");
        typed = char === "\u007f" ? typed.slice(0, -1) : typed + char;
      }
    return typed.trim();
  } finally {
    process.stdin.setRawMode(false);
    process.stdout.write("\n");
  }
}

export async function connect([address], { WORK }) {
  if (!address) throw new Error("give the address of your page: bin/coach connect https://….vercel.app");
  const { origin, protocol, hostname } = new URL(address);
  if (protocol !== "https:" && !["localhost", "127.0.0.1"].includes(hostname)) throw new Error("the address must start with https://");
  const link = { url: origin, token: process.env.COACH_TOKEN || (await secret("The coach's key (page, settings, \"Talk to your coach\"; it does not show while you paste): ")) };
  if (!(await answers(link))) throw new Error("no coach answers there with this key");
  write(path.join(WORK, "connection.json"), link);
  say("Linked. Open a new conversation in this folder, and say hello to your coach.");
}
