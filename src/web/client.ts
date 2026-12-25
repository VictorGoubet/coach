import { useCallback, useEffect, useState } from "react";
import type { ErrorCode } from "../languages/index.ts";
import { t } from "./language.ts";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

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
    throw new ApiError(0, t.errors.offline);
  }
  if (response.ok) return response.json() as Promise<T>;
  const error = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "login") window.dispatchEvent(new Event("signed-out"));
  throw new ApiError(response.status, t.errors[(error as { code?: ErrorCode }).code ?? "unknown"]);
}

/** Loads on mount and again each time the person comes back to the page. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path?: string; data?: T; error?: string }>({});
  const reload = useCallback(() => {
    api<T>(path).then(
      (data) => setState({ path, data }),
      (error: Error) => setState((old) => ({ ...(old.path === path ? old : { path }), error: error.message })),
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
