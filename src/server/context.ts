import { garminStatus } from "./garmin.ts";
import type { Doc, Entry, Message, NamedValue, Planned, PlannedState, Store } from "./store.ts";
import { addDays, diffDays, frenchDay, localDay, localTime, weekStart } from "./time.ts";

/** Claude Code cuts a hook's output at 10,000 characters. */
export const HOOK_LIMIT = 9_000;

const STATE: Record<PlannedState, string> = {
  planned: "prévue",
  confirmed: "faite, confirmée",
  supposed: "faite, supposée",
  unknown: "inconnu",
  not_done: "non faite",
  cancelled: "annulée",
};
const SILENT_DAYS = 7;

const cut = (text: string, max: number) => {
  const flat = text.trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
};
const oneLine = (text: string, max: number) => cut(text.replace(/\s+/g, " "), max);
const section = (title: string, lines: string[]) => (lines.length ? `## ${title}\n${lines.join("\n")}` : "");
const short = (day: string) => frenchDay(day, false);

const amount = (v: NamedValue) =>
  `${v.subject ? `${v.name} / ${v.subject}` : v.name} ${v.value}${v.low !== null && v.high !== null ? ` (${v.low} à ${v.high})` : ""} ${v.unit}`;

function when(p: Planned): string {
  const day = p.start === p.end ? short(p.start) : `entre ${short(p.start)} et ${short(p.end)}`;
  return p.time ? `${day}, ${p.time}` : day;
}
const plannedLine = (p: Planned) => `- [prévu ${p.id}] ${when(p)} : ${oneLine(p.title, 100)} (${STATE[p.state]})`;
const plannedFull = (p: Planned) =>
  [plannedLine(p), p.content && cut(p.content, 700), p.measures.length && `Volume compté sans nouvelles : ${p.measures.map(amount).join(", ")}`]
    .filter(Boolean)
    .join("\n");
const entryLine = (e: Entry) =>
  `- [entrée ${e.id}] ${short(e.day)} : ${oneLine(e.title, 100)}${e.measures.length ? ` · ${oneLine(e.measures.map(amount).join(", "), 200)}` : ""}${e.text ? ` · ${oneLine(e.text, 160)}` : ""}`;

/** Items that can be done on a given day. */
const onDay = async (store: Store, day: string) => (await store.planned(day, day)).filter((p) => p.state !== "cancelled");

async function clockLine(store: Store): Promise<string> {
  const { timezone } = await store.person();
  const now = store.now();
  return `Nous sommes le ${frenchDay(localDay(now, timezone))}, il est ${localTime(now, timezone)} (${timezone}).`;
}

async function silenceAlert(store: Store, before?: string): Promise<string | undefined> {
  const last = await store.lastMessageDay(before);
  if (!last) return undefined;
  const days = diffDays(last, await store.today());
  return days > SILENT_DAYS
    ? `Rien dit depuis ${days} jours (${frenchDay(last)}). Les séances de cette période sont supposées faites : pose UNE question légère pour savoir ce qu'il en est, puis corrige d'un coup si besoin.`
    : undefined;
}

async function alerts(store: Store, documents: Doc[]): Promise<string[]> {
  const today = await store.today();
  const found: string[] = [];
  const silence = await silenceAlert(store);
  if (silence) found.push(silence);
  if (!documents.some((d) => d.load === "always"))
    found.push("PREMIER DÉMARRAGE : aucun portrait ni contrainte enregistrés. Fais le setup décrit dans CLAUDE.md.");
  else {
    // One far-off race is not a programme: what matters is whether next week holds anything.
    const planned = async (from: number, to: number) =>
      (await store.planned(addDays(today, from), addDays(today, to))).filter((p) => p.state === "planned");
    const last = (await planned(0, 6)).at(-1)?.end;
    if (!(await planned(7, 14)).length)
      found.push(`Le programme s'arrête ${last ? `le ${frenchDay(last)}` : "déjà"}. Propose la suite au bon moment.`);
  }
  for (const d of documents) {
    if (d.review_on && d.review_on <= today) found.push(`Bilan à faire : « ${oneLine(d.title, 100)} » [document ${d.id}], prévu le ${short(d.review_on)}.`);
    if (d.to_rewrite) found.push(`À réécrire avec purge_history après une suppression : « ${oneLine(d.title, 100)} » [document ${d.id}].`);
  }
  const backup = await store.db.get<{ at: string | null }>("SELECT max(at) AS at FROM backup_run");
  if (backup?.at && diffDays(backup.at.slice(0, 10), today) > 3)
    found.push("La sauvegarde ne passe plus depuis plusieurs jours. Préviens la personne.");
  const watch = await garminStatus(store.db);
  if (watch.error === "refused")
    found.push("Garmin refuse la clé : elle a expiré ou a été supprimée. Dis à la personne d'en créer une autre et de la coller sur sa page, écran Moi.");
  else if (watch.last_ok && diffDays(watch.last_ok.slice(0, 10), today) > 3) found.push("Garmin ne répond plus depuis plusieurs jours : les données de la montre sont anciennes.");
  return found.slice(0, 8).map((a) => `- ${a}`);
}

/** Shares `budget` between documents: short ones stay whole, long ones are cut and say where to read on. */
function renderDocuments(documents: Doc[], budget: number): string {
  const parts: string[] = [];
  let left = budget;
  const bySize = [...documents].sort((a, b) => a.body.length - b.body.length);
  const allowed = new Map<number, number>();
  bySize.forEach((d, i) => {
    const share = Math.floor(left / (bySize.length - i));
    const used = Math.min(share, d.body.length + d.title.length + 180);
    allowed.set(d.id, used);
    left -= used;
  });
  for (const d of documents) {
    const room = allowed.get(d.id)! - 180;
    const edited = d.author === "person" ? ", modifié par la personne elle-même" : "";
    const head = `### ${oneLine(d.title, 120)} [document ${d.id}, ${oneLine(d.kind, 40)}${edited}]`;
    if (room < 60 && d.body.length > room) continue;
    const body = cut(d.body, room);
    parts.push(`${head}\n${body}${body.length < d.body.trim().length ? `\n(suite : show document ${d.id})` : ""}`);
  }
  const missing = documents.length - parts.length;
  if (missing) parts.push(`(${missing} documents non affichés : list documents)`);
  return parts.join("\n\n");
}

const recorded = (m: Message, max: number) => `- [message ${m.id}] ${cut(m.text, max)}${m.text.length > max ? ` (suite : show message ${m.id})` : ""}`;
const HANDLE_RECORDED = "Range chaque activité dans une entrée, liée à la séance prévue s'il y en a une. Si la personne l'a déjà racontée, complète l'entrée existante avec replaces.";

/** Last night and this morning, next to what is usual for this person. */
async function watchLines(store: Store): Promise<string[]> {
  const w = await store.watchToday();
  if (!w) return [];
  const round = (n: number) => Math.round(n * 10) / 10;
  const figure = (v: (typeof w.values)[number]) =>
    `${v.subject ? `${v.name} / ${v.subject}` : v.name} ${round(v.value)} ${v.unit}${v.usual === null ? "" : ` (d'habitude ${round(v.usual)})`}`;
  return [`${short(w.day)} : ${w.values.map(figure).join(", ")}.${w.text ? ` ${w.text}` : ""}`];
}

const join = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join("\n\n");

/** What the coach must know before saying anything. */
export async function essential(store: Store, limit = HOOK_LIMIT): Promise<string> {
  const today = await store.today();
  const documents = await store.documents({ activeOnly: true });
  const waiting = await store.leftover();
  const pending = waiting.filter((m) => m.source !== "watch");
  const activities = waiting.filter((m) => m.source === "watch");
  const monday = weekStart(today);
  const { name, timezone } = await store.person();

  const head = join([
    `# Contexte du coach${name ? ` de ${oneLine(name, 60)}` : ""}\n${await clockLine(store)}`,
    section("À savoir maintenant", await alerts(store, documents)),
    section(
      `Messages en attente (${pending.length})`,
      pending.slice(0, 6).map((m) => `- [message ${m.id}] ${short(localDay(new Date(m.at), timezone))} : ${oneLine(m.text, 220)}`)
        .concat(pending.length > 6 ? ["- La suite : list pending"] : []),
    ),
    section(
      `Activités de la montre à ranger (${activities.length})`,
      activities.length ? [HANDLE_RECORDED, ...activities.slice(0, 4).map((m) => recorded(m, 500)), ...(activities.length > 4 ? ["- La suite : list pending"] : [])] : [],
    ),
    section("Montre", await watchLines(store)),
    section("Aujourd'hui", (await onDay(store, today)).slice(0, 3).map(plannedFull)) || "## Aujourd'hui\nRien de prévu.",
    section("Demain", (await onDay(store, addDays(today, 1))).slice(0, 4).map(plannedLine)) || "## Demain\nRien de prévu.",
    section("Cette semaine", (await store.planned(monday, addDays(monday, 6))).slice(0, 14).map(plannedLine)),
  ]);
  const rest = documents.filter((d) => d.load !== "always");
  const foot = `## À lire ensuite\n\`context avec more\` : ${rest.filter((d) => d.load === "session").length} documents, 7 derniers jours, 2 semaines à venir, mesures suivies. \`search\` : tout l'historique.`;
  const room = limit - head.length - foot.length - 10;
  return cut(join([head, renderDocuments(documents.filter((d) => d.load === "always"), room), foot]), limit);
}

/** The next layer: useful in most conversations, not vital in all of them. */
export async function more(store: Store, limit = 25_000): Promise<string> {
  const today = await store.today();
  const documents = await store.documents({ activeOnly: true });
  const measures = await store.measures();
  const views = await store.views();
  const lists = join([
    section("7 derniers jours, programme", (await store.planned(addDays(today, -7), addDays(today, -1))).slice(0, 20).map(plannedLine)),
    section("7 derniers jours, journal", (await store.entries(addDays(today, -7), today, undefined, 25)).map(entryLine)),
    section("Montre, 7 derniers jours", (await store.watchDays(addDays(today, -7), today)).map((e) => `- [entrée ${e.id}] ${short(e.day)} : ${e.measures.map(amount).join(", ")}`)),
    section("2 semaines à venir", (await store.planned(addDays(today, 1), addDays(today, 14))).filter((p) => p.state === "planned").slice(0, 30).map(plannedLine)),
    section("Autres documents", documents.filter((d) => d.load === "search").slice(-15).map((d) => `- [document ${d.id}, ${oneLine(d.kind, 40)}] ${oneLine(d.title, 80)}`)),
    section("Vues de la page", views.slice(0, 15).map((v) => `- [vue ${v.id}] ${v.spec.type} : ${oneLine(v.spec.title, 80)}`)),
    section(
      `Mesures suivies (${measures.length})`,
      [oneLine(measures.map((m) => `${m.name}${m.subject ? ` / ${m.subject}` : ""} (${m.unit})`).join(" ; "), 1500)].filter(Boolean),
    ),
  ]);
  const cutLists = cut(lists, Math.floor(limit * 0.6));
  const docs = renderDocuments(documents.filter((d) => d.load === "session"), limit - cutLists.length - 60);
  return cut(join(["# Contexte du coach, suite", docs, cutLists]), limit);
}

/** Repeated with every message: a conversation can stay open for days. */
export async function turn(store: Store, message: { id: number; at: string }): Promise<string> {
  const today = await store.today();
  const titles = async (day: string) =>
    oneLine((await onDay(store, day)).map((p) => `${p.title} [prévu ${p.id}, ${STATE[p.state]}]`).join(" ; ") || "rien de prévu", 300);
  const activities = (await store.leftover()).filter((m) => m.source === "watch");
  return [
    await clockLine(store),
    await silenceAlert(store, message.at),
    `Aujourd'hui : ${await titles(today)}. Demain : ${await titles(addDays(today, 1))}.`,
    `Message ${message.id} enregistré, en attente. Avant de finir, traite-le avec l'outil save : "messages": [${message.id}] avec ce qu'il faut retenir, ou "nothing": [${message.id}] s'il n'y a rien à retenir.`,
    activities.length && `La montre a enregistré, à ranger aussi dans ce save. ${HANDLE_RECORDED}\n${activities.slice(0, 3).map((m) => recorded(m, 1500)).join("\n")}${activities.length > 3 ? "\n- La suite : list pending" : ""}`,
  ]
    .filter(Boolean)
    .join("\n");
}
