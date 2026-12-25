import type { ShownDish } from "../../server/memory/dishes.ts";
import { capital, spoken, subjectName, useApi } from "../lib/client.ts";
import { t } from "../lib/language.ts";

/** What they often eat, worth a range for one portion. */
export function Dishes() {
  const { data } = useApi<ShownDish[]>("dishes");
  if (!data?.length) return null;
  return (
    <>
      <h2 className="group">{t.dishes.title}</h2>
      <section className="rows">
        {data.map((d) => (
          <div key={d.name}>
            <p>
              <b>{capital(d.name)}</b>
              <span className="note">{[d.portion, ...d.figures.map((m) => `${m.subject ? `${m.name}, ${subjectName(m)}` : m.name} ${m.low < m.high ? t.between(spoken({ value: m.low, unit: "" }), spoken({ value: m.high, unit: m.unit })) : spoken(m)}`)].filter(Boolean).join(" · ")}</span>
            </p>
          </div>
        ))}
      </section>
      <p className="note">{t.dishes.note}</p>
    </>
  );
}
