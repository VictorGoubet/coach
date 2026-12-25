import { getRequestListener } from "@hono/node-server";
import { attachDatabasePool, waitUntil } from "@vercel/functions";
import { postgres } from "./data/db.ts";
import { createApp } from "./http/api.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is missing: connect a Postgres database to the project");

const app = createApp(
  postgres(url, attachDatabasePool),
  { token: process.env.COACH_TOKEN, password: process.env.COACH_PASSWORD },
  // The header is written by Vercel, whatever the visitor sends.
  { clientHeader: "x-real-ip", sources: { background: waitUntil } },
);
export default getRequestListener(app.fetch);
