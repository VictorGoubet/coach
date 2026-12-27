import type { Day } from "../../server/training/done.ts";
import { weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Dots, Legend } from "../ui/State.tsx";

/** The last weeks at a glance: one dot for one session, planned or not. */
export function Calendar({ days, today }: { days: Day[]; today: string }) {
  const sessions = days.flatMap((d) => d.sessions);
  if (!sessions.length) return null;
  return (
    <section>
      <h3>{t.day.calendar(days.length / 7)}</h3>
      <div className="days">
        {days.slice(0, 7).map(({ day }) => <span key={day}>{weekdayLetter(day)}</span>)}
        {days.map(({ day, sessions: found }) => (
          <div key={day} title={[weekdayDay(day), ...found.map((x) => x.title)].join(", ")} aria-current={day === today ? "date" : undefined}>
            {found.length ? <Dots of={found} /> : <i />}
          </div>
        ))}
      </div>
      <Legend states={sessions.map((x) => x.state)} />
    </section>
  );
}
