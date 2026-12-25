import { useCallback, useEffect, useState } from "react";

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
    throw new ApiError(0, "Pas de connexion. Réessaie dans un instant.");
  }
  if (response.ok) return response.json() as Promise<T>;
  const error = await response.json().catch(() => ({}));
  if (response.status === 401 && path !== "login") window.dispatchEvent(new Event("signed-out"));
  throw new ApiError(response.status, (error as { error?: string }).error ?? "Le serveur ne répond pas correctement.");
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
  const format = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...options });
  return (day: string) => format.format(new Date(`${day}T00:00:00Z`));
};
export const shortDay = formatDay({ day: "numeric", month: "short" });
export const fullDay = formatDay({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const weekdayDay = formatDay({ weekday: "short", day: "numeric", month: "short" });
export const weekday = formatDay({ weekday: "long" });
export const dayMonth = formatDay({ weekday: "long", day: "numeric", month: "long" });
export const shortWeekday = formatDay({ weekday: "short" });
export const monthName = formatDay({ month: "long", year: "numeric" });
export const amount = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: Math.abs(n) < 1000 ? 1 : 0 });
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
