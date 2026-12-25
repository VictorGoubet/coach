// Lays out the page and the server the way Vercel expects them (Build Output API, version 3).
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { SECURITY_HEADERS } from "../src/server/http/headers.ts";

const OUT = ".vercel/output";
const FUNCTION = `${OUT}/functions/server.func`;
const json = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FUNCTION, { recursive: true });
cpSync("dist/web", `${OUT}/static`, { recursive: true });
await build({
  entryPoints: ["src/server/vercel.ts"],
  outfile: `${FUNCTION}/index.mjs`,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  external: ["pg-native"],
  // pg is written with require().
  banner: { js: `import { createRequire } from "node:module"; const require = createRequire(import.meta.url);` },
});
// What the coach reads, for the apps that have no copy of the repository.
cpSync("COACH.md", `${FUNCTION}/COACH.md`);
cpSync("knowledge", `${FUNCTION}/knowledge`, { recursive: true });
json(`${FUNCTION}/.vc-config.json`, {
  runtime: "nodejs24.x",
  handler: "index.mjs",
  launcherType: "Nodejs",
  supportsResponseStreaming: true,
  regions: ["fra1"], // Next to the database, in Frankfurt.
  maxDuration: 60,
});
json(`${OUT}/config.json`, {
  version: 3,
  // Free plans allow each schedule once a day: one every three hours meets the end of the day in every time zone.
  crons: Array.from({ length: 8 }, (_, i) => ({ path: "/api/remind", schedule: `0 ${3 * i} * * *` })),
  routes: [
    { src: "/.*", headers: SECURITY_HEADERS, continue: true },
    { handle: "filesystem" },
    { src: "/(api/.*|health|mcp)", dest: "/server" },
    // Only what was found is kept: a file asked for in the middle of an update would be missing for a year.
    { handle: "hit" },
    { src: "/assets/.*", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
  ],
});
