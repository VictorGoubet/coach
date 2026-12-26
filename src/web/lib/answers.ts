import { localToday } from "./day.ts";

/** What the server last answered, kept so that a screen shows at once while it is asked again. */
interface Answer {
  data: unknown;
  text: string;
  /** Yesterday's page would show the wrong day. */
  day: string;
  /** When it was asked, in order: a slow answer never replaces a later one. */
  asked: number;
}
type Ask = (path: string) => Promise<unknown>;

/** What the tabs open on, asked ahead and kept on the device until the person signs out. */
const AHEAD = ["page", "person", "direction", "week", "program", "goals", "nutrition", "evolution?days=90", "rhythm", "profile", "week?next=1", "journal?limit=100", "photos", "traits", "events"];
const MOST = 80;
const KEY = "answers";
/** Named after the build: another version may expect something else. */
const BUILD = import.meta.url;

const answers = new Map<string, Answer>();
const pending = new Map<string, Promise<void>>();
const listeners = new Map<string, Set<() => void>>();
let clock = 0;
/** What was asked before this may be out of date. */
let changedAt = 0;
let session = 0;
let writing: ReturnType<typeof setTimeout> | undefined;
let warming: ReturnType<typeof setTimeout> | undefined;

try {
  const { build, day, kept } = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { build?: string; day?: string; kept?: [string, string][] };
  if (build === BUILD && day === localToday()) for (const [path, text] of kept ?? []) answers.set(path, { data: JSON.parse(text), text, day, asked: 0 });
  else localStorage.removeItem(KEY);
} catch {} // Some browsers forbid storage.

function write() {
  const day = localToday();
  const kept = AHEAD.flatMap((path) => { const a = answers.get(path); return a?.day === day ? [[path, a.text]] : []; });
  try {
    localStorage.setItem(KEY, JSON.stringify({ build: BUILD, day, kept }));
  } catch {}
}

function keep(path: string, data: unknown, asked: number) {
  const old = answers.get(path);
  if (old && old.asked > asked) return;
  const text = JSON.stringify(data);
  answers.delete(path);
  answers.set(path, { data: old?.text === text ? old.data : data, text, day: localToday(), asked });
  if (answers.size > MOST) answers.delete(answers.keys().next().value!);
  if (AHEAD.includes(path)) {
    clearTimeout(writing);
    writing = setTimeout(write, 500);
  }
  for (const tell of listeners.get(path) ?? []) tell();
}

export const recall = (path: string) => answers.get(path);

/** Lets go of what was said another day, before a screen opens on it. */
export function openOn(path: string) {
  if (answers.get(path)?.day !== localToday()) answers.delete(path);
}

/** Asks once, even when several want the same thing at the same time. */
export function ask(path: string, get: Ask): Promise<void> {
  const running = pending.get(path);
  if (running) return running;
  const [asked, mine] = [++clock, session];
  const answer = get(path)
    .then((data) => { if (mine === session) keep(path, data, asked); })
    .finally(() => { if (pending.get(path) === answer) pending.delete(path); });
  pending.set(path, answer);
  return answer;
}

export function listen(path: string, tell: () => void) {
  const all = listeners.get(path) ?? new Set();
  listeners.set(path, all.add(tell));
  return () => void all.delete(tell);
}

/** Something was saved: what is on its way may miss it. */
export function changed(get: Ask) {
  changedAt = ++clock;
  pending.clear();
  askAhead(get);
}

/** Fills the other tabs once the one on screen has what it needs, one request at a time. */
export function askAhead(get: Ask) {
  clearTimeout(warming);
  const mine = session;
  warming = setTimeout(async () => {
    const started = warming;
    await Promise.allSettled(pending.values());
    for (const path of AHEAD) {
      if (mine !== session || started !== warming) return;
      const known = answers.get(path);
      if (known && known.asked > changedAt && known.day === localToday()) continue;
      try {
        await ask(path, get);
      } catch {
        return;
      }
    }
  }, 300);
}

/** Nothing of theirs stays on the device once they are signed out. */
export function forgetAnswers() {
  session++;
  clearTimeout(writing);
  clearTimeout(warming);
  answers.clear();
  pending.clear();
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
