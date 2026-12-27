/** Calendar days are 'YYYY-MM-DD' strings in the person's time zone; instants are UTC dates. */

const DAY_MS = 86_400_000;

/** Slow to make, and there are only so many time zones. */
const formats = new Map<string, Intl.DateTimeFormat>();
function parts(at: Date, tz: string): Record<string, string> {
  let format = formats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formats.set(tz, format);
  }
  return Object.fromEntries(format.formatToParts(at).map((p) => [p.type, p.value]));
}

export function localDay(at: Date, tz: string): string {
  const p = parts(at, tz);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localTime(at: Date, tz: string): string {
  const p = parts(at, tz);
  return `${p.hour}:${p.minute}`;
}

const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);

export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toUtc(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function addDays(day: string, count: number): string {
  return new Date(toUtc(day) + count * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `a` to `b`; positive when `b` is later. */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

/** Monday of the week containing `day`. */
export function weekStart(day: string): string {
  return addDays(day, -((new Date(toUtc(day)).getUTCDay() + 6) % 7));
}

/** Weeks since the first Monday of 1970, to tell one from the next. */
export const weekNumber = (day: string) => diffDays("1970-01-05", weekStart(day)) / 7;

/** The first day of the bucket holding `day`. */
export const bucketStart = (day: string, by: string) => (by === "week" ? weekStart(day) : by === "month" ? `${day.slice(0, 7)}-01` : day);

/** From 1, Monday. */
export const dayNumber = (day: string) => diffDays(weekStart(day), day) + 1;

/** For the coach. The page writes its own dates, in the person's language. */
export function longDay(day: string, year = true): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" } : {}),
  }).format(toUtc(day));
}
