import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { INSTRUCTIONS, Refused, type Tool, toolsOf } from "../../../bin/tools.js";
import { UserError } from "../data/schemas.ts";

type Link = Parameters<typeof toolsOf>[0];
/** These read the disk of the session, which an app does not have. */
const LOCAL = new Set(["add_photo"]);
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
/** What the coach reads sits next to the bundle once deployed, at the root of the repository otherwise. */
const ROOT = [import.meta.dirname, join(import.meta.dirname, "../../..")].find((folder) => existsSync(join(folder, "COACH.md")));
const read = (file: string) => readFileSync(join(ROOT ?? ".", file), "utf8");
const text = (value: string) => [{ type: "text" as const, text: value }];

/** The entries that speak of these words, the closest first: their names and what they found, never their whole text. */
function closest(files: string[], words: string[]): string[] {
  const entries = files.filter((f) => !["README", "playbook"].includes(f)).flatMap((file) =>
    read(`knowledge/${file}.md`).split(/^## /m).slice(1).map((part) => {
      const [name = "", ...rest] = part.split("\n");
      const [title, body] = [name.toLowerCase(), rest.join("\n").toLowerCase()];
      const score = words.reduce((sum, w) => sum + (new RegExp(`\\b${w}`).test(title) ? 3 : new RegExp(`\\b${w}`).test(body) ? 1 : 0), 0);
      return { score, line: `- \`${file}#${name}\`: ${rest.find((l) => l.trim())?.slice(0, 220)}` };
    }));
  const best = Math.max(...entries.map((e) => e.score));
  return entries.filter((e) => e.score > 0 && e.score >= best / 2).sort((a, b) => b.score - a.score).slice(0, 8).map((e) => e.line);
}

/** One entry with `strength#deload`, a whole file with `playbook`, the entries that match with a few words. */
export function knowledge(topic: string): string {
  const files = readdirSync(join(ROOT ?? ".", "knowledge")).map((file) => file.replace(/\.md$/, ""));
  const [file = "", entry] = topic.trim().split("#");
  if (!files.includes(file)) {
    const found = closest(files, topic.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
    if (found.length) return found.join("\n");
    throw new Refused(`Nothing on that. The files are: ${files.join(", ")}. Try other words, in English, or \`file#entry\`. Not in there: look for a review on the web.`);
  }
  const whole = read(`knowledge/${file}.md`);
  if (!entry) return whole;
  const found = whole.split(/^(?=## )/m).find((part) => part.startsWith(`## ${entry}\n`));
  if (!found) throw new Refused(`Unknown entry. In ${file}: ${[...whole.matchAll(/^## (.+)$/gm)].map((m) => m[1]).join(", ")}.`);
  return found.trim();
}

const HERE = `# Where you are
You run in an app, with these tools and nothing else: no files, no hooks, no commands.
- \`hear\` comes first at each of their messages, with their exact words. For the message you are answering now too.
- What the text below calls \`knowledge/strength.md\` is read with the \`knowledge\` tool: \`{ "topic": "strength#deload" }\`.
- You see the photos they send you, but cannot store them: they add those on their page.
- Nothing reminds you to save: do it before you finish each answer.`;

function offered(link: Link): Record<string, Tool> {
  return {
    start: {
      description: "Who you are, what you know about this person and what waits. Call it once, before your first answer in a conversation.",
      inputSchema: { type: "object", properties: {} },
      run: async () => text([HERE, read("COACH.md"), await link.get("context"), await link.get("context?level=more")].join("\n\n")),
    },
    ...Object.fromEntries(Object.entries(toolsOf(link)).filter(([name]) => !LOCAL.has(name))),
    knowledge: {
      description: "What the studies say, and the playbook. `playbook`, or `file#entry` for one entry, such as `strength#deload`. A few words in English, such as `knee pain`, find the entries. `README` says what is where.",
      inputSchema: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] },
      run: async ({ topic }) => text(knowledge(String(topic ?? ""))),
    },
  };
}

type Call = { id?: string | number | null; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> } };

/** Answers one message of the Model Context Protocol. Nothing is kept between two. */
export async function answer({ id, method, params = {} }: Call, link: Link): Promise<object | undefined> {
  if (id === undefined || id === null) return undefined;
  const reply = (result: object) => ({ jsonrpc: "2.0", id, result });
  const tools = offered(link);
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: VERSIONS.includes(params.protocolVersion ?? "") ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: {} }, serverInfo: { name: "coach", version: "1" }, instructions: INSTRUCTIONS,
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: Object.entries(tools).map(([name, { description, inputSchema }]) => ({
          name, description, inputSchema, annotations: { readOnlyHint: !["save", "forget", "hear"].includes(name), destructiveHint: name === "forget" },
        })),
      });
    case "tools/call": {
      const tool = Object.hasOwn(tools, params.name ?? "") ? tools[params.name!] : undefined;
      if (!tool) return { jsonrpc: "2.0", id, error: { code: -32602, message: "Unknown tool" } };
      try {
        return reply({ content: await tool.run(params.arguments ?? {}) });
      } catch (error) {
        if (!(error instanceof Refused || error instanceof UserError)) console.error(JSON.stringify({ level: "error", tool: params.name, error: String(error) }));
        return reply({ isError: true, content: text(error instanceof Refused ? `Error: ${error.message}` : "Error: the platform failed. For a save, send exactly the same again: it counts only once.") });
      }
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
  }
}
