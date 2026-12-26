import { useCallback, useEffect, useRef, useState } from "react";
import { type ErrorCode, LANGUAGES, type WatchKey } from "../../languages/index.ts";
import { t } from "./language.ts";

export async function api<T>(path: string, init?: { method: string; body?: unknown }): Promise<T> {
  const body = init?.body;
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method: init?.method ?? "GET",
      headers: { "X-Coach": "1" },
      body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error(t.errors.offline);
  }
  if (response.ok) return response.json() as Promise<T>;
  const error = await response.json().catch(() => ({}));
  if (response.status === 401 && !["login", "start", "key"].includes(path)) window.dispatchEvent(new Event("signed-out"));
  throw new Error(t.errors[(error as { code?: ErrorCode }).code ?? "unknown"]);
}

/** Loads on mount and again each time the person comes back to the page. An answer that comes after the path changed is dropped. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path?: string; data?: T; error?: string }>({});
  const wanted = useRef(path);
  wanted.current = path;
  const reload = useCallback(() => {
    const answer = (next: (old: typeof state) => typeof state) => wanted.current === path && setState(next);
    api<T>(path).then(
      (data) => answer(() => ({ path, data })),
      (error: Error) => answer((old) => ({ ...(old.path === path ? old : { path }), error: error.message })),
    );
  }, [path]);
  useEffect(() => {
    reload();
    const onReturn = () => document.visibilityState === "visible" && reload();
    document.addEventListener("visibilitychange", onReturn);
    return () => document.removeEventListener("visibilitychange", onReturn);
  }, [reload]);
  return { ...state, reload };
}

/** What was chosen on a screen, found again on the way back from what it opened. A tab starts afresh. */
const kept = new Map<string, unknown>();
export const startAfresh = () => kept.clear();
export function useKept<T>(name: string, initial: T) {
  const [value, setValue] = useState<T>(() => (kept.has(name) ? (kept.get(name) as T) : initial));
  return [value, (next: T) => (kept.set(name, next), setValue(next))] as const;
}

/** Where the person is, not in UTC. */
export const localToday = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const formatDay = (options: Intl.DateTimeFormatOptions) => {
  const formats = new Map<string, Intl.DateTimeFormat>();
  return (day: string) => {
    if (!formats.has(t.locale)) formats.set(t.locale, new Intl.DateTimeFormat(t.locale, { timeZone: "UTC", ...options }));
    return formats.get(t.locale)!.format(new Date(`${day}T00:00:00Z`));
  };
};
export const shortDay = formatDay({ day: "numeric", month: "short" });
export const fullDay = formatDay({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const weekdayDay = formatDay({ weekday: "short", day: "numeric", month: "short" });
export const weekday = formatDay({ weekday: "long" });
export const dayMonth = formatDay({ weekday: "long", day: "numeric", month: "long" });
export const shortWeekday = formatDay({ weekday: "short" });
export const weekdayLetter = formatDay({ weekday: "narrow" });
export const monthName = formatDay({ month: "long", year: "numeric" });
export const amount = (n: number) => n.toLocaleString(t.locale, { maximumFractionDigits: Math.abs(n) < 1000 ? 1 : 0 });
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A figure and its unit, the way people say them: 95 minutes are 1 h 35. */
export function quantity(value: number, unit: string): { text: string; unit: string } {
  const minutes = unit === "h" ? value * 60 : unit === "min" ? value : 0;
  if (unit === "h" || minutes >= 60) {
    const whole = Math.round(minutes);
    if (whole >= 6000) return { text: amount(Math.round(whole / 60)), unit: "h" };
    return { text: t.watch.hours(Math.floor(whole / 60), String(whole % 60).padStart(2, "0")), unit: "" };
  }
  if (unit.startsWith("min/")) {
    const seconds = Math.round(value * 60);
    return { text: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`, unit: unit.slice(3) };
  }
  return { text: amount(value), unit: unit.startsWith("/") ? "" : unit };
}
const sport = (subject: string | null) => {
  for (const { watch } of Object.values(LANGUAGES))
    for (const [kind, name] of Object.entries(watch.subjects)) if (name === subject) return t.watch.subjects[kind]!;
  return subject;
};
export const subjectName = ({ key, subject }: { key?: WatchKey | null; subject: string | null }) => (key ? sport(subject) : subject) ?? "";
/** Named in the language of the page when it is a figure a source gives, whatever the language it was created in. */
export const measureName = ({ key, name, subject }: { key?: WatchKey | null; name: string; subject: string | null }, short = false) =>
  capital([(short && key && t.watch.short[key]) || (key ? t.watch.measures[key] : name), key ? sport(subject) : subject].filter(Boolean).join(", "));
/** Nobody needs the decimals of a large figure. */
export const rounded = (value: number) => (Math.abs(value) >= 100 ? Math.round(value) : value);
/** 95 minutes and 1 h 35 say what they are. A number without a unit needs its name. */
export function spoken({ name, value, unit }: { name?: string; value: number; unit: string }): string {
  const shown = quantity(unit === "min" ? Math.round(value) : rounded(value), unit);
  return [shown.text, shown.unit || (unit === "" ? name : "")].filter(Boolean).join(" ");
}
