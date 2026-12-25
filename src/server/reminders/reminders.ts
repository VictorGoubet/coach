import { z } from "zod";
import { LANGUAGES } from "../../languages/index.ts";
import { parse } from "../data/schemas.ts";
import type { Store } from "../data/store.ts";
import { addDays, localTime } from "../time.ts";
import { type Subscription, push } from "./push.ts";

/** The end of the day, when there is something to tell. Wide enough for a host that only wakes up every few hours. */
const [FROM_HOUR, TO_HOUR] = [17, 22];
/** Past this, asking would sound like a reproach. */
const LATE_DAYS = 2;

export interface Sending {
  secret: string;
  fetch: typeof fetch;
}

/** The services browsers use: the server writes to no other address. */
const SERVICES = [/^(fcm|android)\.googleapis\.com$/, /^jmt17\.google\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];
function isService(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname, port, username, password } = new URL(value);
  return protocol === "https:" && !port && !username && !password && SERVICES.some((s) => s.test(hostname));
}

const subscription = z.object({
  endpoint: z.string().max(2000).refine(isService, "unknown notification service"),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}=?$/), auth: z.string().regex(/^[\w-]{22}(==)?$/) }),
});

async function sendToAll(store: Store, body: string, { secret, fetch }: Sending): Promise<number> {
  let reached = 0;
  for (const { site, endpoint, keys } of await store.db.all<Subscription & { site: string }>("SELECT endpoint, keys, site FROM push_subscription"))
    try {
      if (await push({ endpoint, keys }, { title: "Coach", body }, { secret, site, now: store.now(), fetch })) reached++;
      else await unlisten(store, endpoint);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", message: "notification not sent", error: String(error) }));
    }
  return reached;
}

export const unlisten = (store: Store, endpoint: string) => store.db.all("DELETE FROM push_subscription WHERE endpoint = ?", endpoint);

/** Turned on in one browser, which gets a first notification to show that it works. */
export async function listen(store: Store, input: unknown, site: string, sending: Sending): Promise<void> {
  const { endpoint, keys } = parse(subscription, input);
  await store.db.all("INSERT INTO push_subscription (endpoint, keys, site) VALUES (?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET keys = excluded.keys, site = excluded.site", endpoint, JSON.stringify(keys), site);
  await sendToAll(store, LANGUAGES[(await store.person()).language].reminders.first, sending);
}

/** Asks how it went when the day comes: once for each event, and never twice the same day. */
export async function remind(store: Store, sending: Sending): Promise<boolean> {
  if (!(await store.db.get("SELECT 1 FROM push_subscription LIMIT 1"))) return false;
  const { timezone, language } = await store.person();
  const hour = Number(localTime(store.now(), timezone).slice(0, 2));
  if (hour < FROM_HOUR || hour >= TO_HOUR) return false;
  const today = await store.today();
  const asked = await store.db.all<{ event_id: number; ask_on: string }>("SELECT event_id, ask_on FROM reminder");
  const event = (await store.events())
    .filter((e) => e.ask_on && e.ask_on <= today && e.ask_on >= addDays(today, -LATE_DAYS) && !asked.some((a) => a.event_id === e.id && a.ask_on === e.ask_on))
    .sort((a, b) => a.ask_on!.localeCompare(b.ask_on!))[0];
  if (!event) return false;
  const first = await store.db.get("INSERT INTO reminder (day, event_id, ask_on) VALUES (?, ?, ?) ON CONFLICT (day) DO NOTHING RETURNING day", today, event.id, event.ask_on);
  if (!first) return false;
  return (await sendToAll(store, event.ask || LANGUAGES[language].reminders.how(event.title), sending)) > 0;
}
