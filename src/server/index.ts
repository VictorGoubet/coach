import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createApp } from "./api.ts";
import { openDatabase } from "./open.ts";

const { COACH_TOKEN, COACH_PASSWORD, COACH_CLIENT_IP_HEADER, PORT = "8080" } = process.env;
if ((COACH_TOKEN ?? "").length < 32 || (COACH_PASSWORD ?? "").length < 12) {
  console.error("Règle COACH_TOKEN (32 caractères ou plus) et COACH_PASSWORD (12 ou plus). Pour en créer un : openssl rand -hex 32");
  process.exit(1);
}

const { database, close } = await openDatabase(process.env);
const app = createApp(
  database,
  { token: COACH_TOKEN, password: COACH_PASSWORD },
  { webDir: existsSync("dist/web") ? "dist/web" : undefined, clientHeader: COACH_CLIENT_IP_HEADER },
);
const server = serve({ fetch: app.fetch, port: Number(PORT) }, () =>
  console.log(JSON.stringify({ level: "info", message: "listening", port: Number(PORT) })),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    server.close();
    void close().finally(() => process.exit(0));
  });
