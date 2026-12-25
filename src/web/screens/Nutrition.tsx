import { useState } from "react";
import type { Balance, Eaten, Nutrition as Found, NutritionDay } from "../../server/page/nutrition.ts";
import { addDays } from "../../server/time.ts";
import { capital, dayMonth, measureName, useApi, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Curves, EnergyBalance, about, wanted } from "../parts/Intake.tsx";
import { Noted } from "../parts/Noted.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Dot, Waiting } from "../ui/State.tsx";
import { Correctable } from "./Known.tsx";

const WEEK = 7;
/** From the first day told, a week at least: one bar among empty weeks says nothing. */
const since = (days: NutritionDay[], { days: told }: Eaten) => days.slice(Math.min(days.findIndex((d) => told[d.day]), days.length - WEEK));

/** What they told of what they eat. The coach does the counting: nothing is typed here. */
export function Nutrition() {
  const { data, error, reload } = useApi<Found>("nutrition");
  const [chosen, setChosen] = useState<string | null>(null);
  const [back, setBack] = useState(0);
  if (!data) return <Waiting data={data} error={error} />;
  const { days, figures, plan, quiet, today, week } = data;
  const told = figures.some((f) => Object.keys(f.days).length) || days.some((d) => d.meals.length);
  if (!told && !figures.length && !plan)
    return (
      <>
        <header><h1>{t.tabs.nutrition}</h1></header>
        <section className="nothing"><Icon name="nutrition" /><h2>{t.nutrition.none}</h2><p className="note">{t.nutrition.empty}</p></section>
      </>
    );
  const shown = days.find((d) => d.day === (chosen ?? today))!;
  const strip = days.slice(days.length - WEEK * (back + 1), days.length - WEEK * back);
  const move = (by: number) => (setBack(back + by), setChosen(addDays(shown.day, -WEEK * by)));
  const counted = figures.filter((f) => f.days[shown.day]);
  const [calories, others] = [figures.find((f) => f.key === "calories"), figures.filter((f) => f.key !== "calories")];
  const made = others.filter((f) => f.key && Object.keys(f.days).length > 1);
  return (
    <>
      <header className="turn">
        <div>
          <p>{capital([shown.day === today ? t.today : shown.day === addDays(today, -1) && t.yesterday, dayMonth(shown.day)].filter(Boolean).join(", "))}</p>
          <h1>{t.tabs.nutrition}</h1>
        </div>
        <button aria-label={t.nutrition.earlier} disabled={WEEK * (back + 2) > days.length} onClick={() => move(1)}><Icon name="back" /></button>
        <button aria-label={t.nutrition.later} disabled={!back} onClick={() => move(-1)}><Icon name="next" /></button>
      </header>

      <div className="week">
        {strip.map((d) => (
          <button key={d.day} onClick={() => setChosen(d.day)} aria-pressed={d.day === shown.day} aria-current={d.day === today ? "date" : undefined} aria-label={`${weekdayDay(d.day)}, ${d.meals.map((e) => e.title).join(", ") || t.nutrition.none}`}>
            <span>{weekdayLetter(d.day)}</span>
            <b>{Number(d.day.slice(8))}</b>
            <i>{d.meals.length > 0 && <Dot state={d.complete ? "confirmed" : "supposed"} />}</i>
          </button>
        ))}
      </div>

      {counted.length > 0 ? (
        <section className="eaten">
          {calories?.days[shown.day] && <Counted eaten={calories} day={shown.day} />}
          {others.length > 0 && <dl>{others.filter((f) => f.days[shown.day]).map((f) => <div key={f.measure.id}><dt>{measureName({ ...f.measure, key: null })}</dt><dd>{about(f.days[shown.day]!.value)} <small>{f.measure.unit}</small></dd></div>)}</dl>}
          <p className="note">{shown.complete ? t.nutrition.complete : shown.day === today ? t.nutrition.going : t.nutrition.partial}</p>
        </section>
      ) : !shown.meals.length && !shown.planned.length && <section><p><b>{t.nutrition.none}</b></p><p className="note">{t.nutrition.unknown}</p></section>}

      {(shown.meals.length > 0 || shown.planned.length > 0) && (
        <section className="noted">
          <h3>{t.nutrition.meals}</h3>
          {shown.meals.map((e) => <Noted key={e.id} entry={e} photos={e.photos} meal />)}
          {shown.planned.map((p) => <div key={`p${p.id}`}><i><Icon name="program" /></i><span><span className="note">{[t.states.planned, p.time].filter(Boolean).join(" · ")}</span><b>{p.title}</b></span></div>)}
        </section>
      )}

      {counted.length > 0 && figures.some((f) => f.usual) && <Balanced balance={shown.balance ?? week} of={shown.balance ? "day" : "week"} />}
      {calories && Object.keys(calories.days).length > 0 && <><h2 className="group">{t.nutrition.energy}</h2><EnergyBalance days={since(days, calories)} eaten={calories} quiet={quiet} /></>}
      {made.length > 0 && <><h2 className="group">{t.nutrition.curves}</h2><Curves days={days} figures={made} /></>}
      {plan && <><h2 className="group">{t.nutrition.plan}</h2><section><Correctable doc={plan} onChange={reload} brief="undated" /></section></>}
    </>
  );
}

/** How many of what a meal is made of are where they usually should be, and which are not. */
function Balanced({ balance, of }: { balance: Balance | null; of: "day" | "week" }) {
  return (
    <section className="balance">
      <h3>{t.nutrition.balance[of]}</h3>
      {balance ? (
        <>
          <p className="score"><b>{t.nutrition.balanced[Math.min(2, balance.off.length)]}</b><span>{t.count_of(balance.good, balance.known)}</span></p>
          <div className="marks" aria-hidden="true">{Array.from({ length: balance.known }, (_, i) => <i key={i} className={i < balance.good ? "good" : undefined} />)}</div>
          {balance.off.length ? <ul>{balance.off.map((x) => <li key={x.name}><b>{capital(x.name)}</b><span className="note">{t.nutrition.off(`${about(x.value)} ${x.unit}`, wanted(x.usual, x.unit))}</span></li>)}</ul> : <p className="note">{t.nutrition.all_good}</p>}
        </>
      ) : <p className="note">{t.nutrition.no_balance}</p>}
    </section>
  );
}

/** The energy of the day, as a range, next to what they agreed on. */
function Counted({ eaten: { measure, target, days }, day }: { eaten: Eaten; day: string }) {
  const { value, low, high } = days[day]!;
  const [from, to] = target ? [target.min, target.max ?? target.min] : [0, 0];
  const full = Math.max(high, to) * 1.08 || 1;
  const at = (n: number) => `${(100 * n) / full}%`;
  return (
    <div>
      <p><span>{measureName({ ...measure, key: null })}</span><b>{about(value)} <small>{measure.unit}</small></b></p>
      {target && (
        <div className="intake" aria-hidden="true">
          <i className="done" style={{ width: at(low) }} />
          <i className="maybe" style={{ left: at(low), width: at(high - low) }} />
          <i className="target" style={{ left: at(from), width: `max(4px, ${at(to - from)})` }} />
        </div>
      )}
      <p className="note">{[low < high && t.between(about(low), about(high)), target && t.nutrition.aim(target.max === null ? `${about(target.min)} ${measure.unit}` : wanted(target, measure.unit))].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
