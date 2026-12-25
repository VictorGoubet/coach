import type { WatchKey } from "../languages/index.ts";
import type { WatchToday } from "../server/store.ts";
import { addDays } from "../server/time.ts";
import { measureName, quantity } from "./client.ts";
import { t } from "./language.ts";

/** What tells most about a day comes first; the rest is on the Trends screen. */
const FIRST: (WatchKey | null)[] = ["sleep", "hrv", "resting_heart_rate", "body_battery"];

export function WatchCard({ watch, today }: { watch: WatchToday; today: string }) {
  const rank = (key: WatchKey | null) => (FIRST.includes(key) ? FIRST.indexOf(key) : FIRST.length);
  const values = watch.values.toSorted((a, b) => rank(a.key) - rank(b.key)).slice(0, 4);
  return (
    <section>
      <h3>{watch.day === today ? t.watch.this_morning : watch.day === addDays(today, -1) ? t.watch.yesterday : t.watch.that_day}</h3>
      <div className="watch">
        {values.map((v) => {
          const { text, unit } = quantity(v.value, v.unit);
          return (
            <p key={`${v.name}${v.subject}`}>
              <span>{measureName(v, true)}</span>
              <b>{text} {unit && <small>{unit}</small>}</b>
              {v.unreliable && <span>{t.watch.unreliable}</span>}
              {!v.unreliable && v.usual !== null && <span>{t.watch.usually(quantity(Number.isInteger(v.value) && v.unit !== "h" ? Math.round(v.usual) : v.usual, v.unit).text)}</span>}
            </p>
          );
        })}
      </div>
    </section>
  );
}
