import type { Balance, Eaten, Nutrition as Found, NutritionDay } from "../../server/page/nutrition.ts";
import { addDays, weekStart } from "../../server/time.ts";
import { capital, dayMonth, measureName, useApi, useKept, weekdayDay, weekdayLetter } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Intake, about, wanted } from "../parts/Intake.tsx";
import { Notes } from "../parts/Events.tsx";
import { EntryRow } from "../parts/EntryRow.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Dot, Waiting } from "../ui/State.tsx";
import { Correctable } from "./Known.tsx";

const SCREENS = ["nutrition", "intake", "diet"] as const;
const WEEK = 7;
/** From the first day told, a week at least: one dot among empty weeks says nothing. */
const since = (days: NutritionDay[], figures: Eaten[]) => days.slice(Math.min(days.findIndex((d) => figures.some((f) => f.days[d.day])), days.length - WEEK));

/** What they told of what they eat. The coach does the counting: nothing is typed here. */
export function Nutrition({ shown: screen }: { shown: (typeof SCREENS)[number] }) {
  const { data, error, reload } = useApi<Found>("nutrition");
  const [chosen, setChosen] = useKept<string | null>("nutrition", null);
  const [back, setBack] = useKept("nutrition weeks", 0);
  if (!data) return <Waiting data={data} error={error} />;
  const { days, figures, plan, today } = data;
  const told = figures.some((f) => Object.keys(f.days).length) || days.some((d) => d.meals.length);
  if (!told && !figures.length && !plan)
    return (
      <>
        <header><h1>{t.tabs.nutrition}</h1></header>
        <section className="nothing"><Icon name="nutrition" /><h2>{t.nutrition.none}</h2><p className="note">{t.nutrition.empty}</p></section>
      </>
    );
  const tabs = (
    <div className="segments" role="group">
      {SCREENS.map((name) => <a key={name} href={`#${name}`} aria-current={name === screen}>{t.nutrition.tabs[name]}</a>)}
    </div>
  );
  if (screen !== "nutrition")
    return (
      <>
        <header className="turn"><div><p>{t.nutrition.about[screen]}</p><h1>{t.tabs.nutrition}</h1></div></header>
        {tabs}
        {screen === "diet" ? <Plan found={data} reload={reload} /> : <Trend found={data} />}
      </>
    );
  const shown = days.find((d) => d.day === (chosen ?? today))!;
  const monday = addDays(weekStart(today), -WEEK * back);
  const strip = Array.from({ length: WEEK }, (_, i) => addDays(monday, i));
  const move = (by: number) => {
    const day = addDays(shown.day, -WEEK * by);
    setBack(back + by);
    setChosen(day > today ? today : day);
  };
  const counted = figures.filter((f) => f.days[shown.day]);
  const [calories, others] = [figures.find((f) => f.key === "calories"), counted.filter((f) => f.key !== "calories")];
  return (
    <>
      <header className="turn">
        <div>
          <p>{capital([shown.day === today ? t.today : shown.day === addDays(today, -1) && t.yesterday, dayMonth(shown.day)].filter(Boolean).join(", "))}</p>
          <h1>{t.tabs.nutrition}</h1>
        </div>
        <button aria-label={t.nutrition.earlier} disabled={addDays(monday, -WEEK) < days[0]!.day} onClick={() => move(1)}><Icon name="back" /></button>
        <button aria-label={t.nutrition.later} disabled={!back} onClick={() => move(-1)}><Icon name="next" /></button>
      </header>
      {tabs}

      <div className="week">
        {strip.map((day) => {
          const told = days.find((d) => d.day === day);
          return (
            <button key={day} disabled={day > today} onClick={() => setChosen(day)} aria-pressed={day === shown.day} aria-current={day === today ? "date" : undefined} aria-label={`${weekdayDay(day)}, ${told?.meals.map((e) => e.title).join(", ") || t.nutrition.none}`}>
              <span>{weekdayLetter(day)}</span>
              <b>{Number(day.slice(8))}</b>
              <i>{told && told.meals.length > 0 && <Dot state={told.complete ? "confirmed" : "supposed"} />}</i>
            </button>
          );
        })}
      </div>

      {counted.length > 0 ? (
        <section className="eaten">
          {calories?.days[shown.day] && <Counted eaten={calories} day={shown.day} />}
          {others.length > 0 && (
            <details>
              <summary>
                <span className="brief">{others.map((f) => <span key={f.measure.id}><small>{measureName({ ...f.measure, key: null })}</small><b>{about(f.days[shown.day]!.value)} <small>{f.measure.unit}</small></b></span>)}</span>
                <span className="open-only">{t.nutrition.detail}</span>
                <Icon name="next" />
              </summary>
              {others.map((f) => <Counted key={f.measure.id} eaten={f} day={shown.day} />)}
            </details>
          )}
          {!shown.complete && shown.day !== today && <p className="note">{t.nutrition.partial}</p>}
        </section>
      ) : !shown.meals.length && !shown.planned.length && <section><p><b>{t.nutrition.none}</b></p></section>}

      {(shown.meals.length > 0 || shown.planned.length > 0) && (
        <section className="entries">
          <h3>{t.nutrition.meals}</h3>
          {shown.meals.map((e) => <EntryRow key={e.id} entry={e} photo={e.photos[0]} />)}
          {shown.planned.map((p) => <div key={`p${p.id}`}><i><Icon name="program" /></i><span><b>{p.title}</b><span className="note">{[capital(t.states.planned), p.time].filter(Boolean).join(" · ")}</span></span></div>)}
        </section>
      )}

      {shown.balance && <Balanced balance={shown.balance} of="day" />}
      <Notes of="nutrition" from={monday} today={today} />
    </>
  );
}

/** What they eat from one day to the next, and how balanced the week was. */
function Trend({ found: { days, figures, quiet, week } }: { found: Found }) {
  const drawn = figures.filter((f) => f.key && Object.keys(f.days).length);
  if (!drawn.length) return <section><p><b>{t.nutrition.none}</b></p></section>;
  return (
    <>
      <Intake days={since(days, drawn)} figures={drawn} quiet={quiet} />
      {figures.some((f) => f.usual) && <Balanced balance={week} of="week" />}
    </>
  );
}

/** What they agreed to eat, whatever the day: what to aim for, then the rest in words. */
function Plan({ found: { figures, plan }, reload }: { found: Found; reload: () => void }) {
  const aims = figures.filter((f) => f.usual);
  return (
    <>
      {aims.length > 0 && (
        <section className="aims">
          {aims.map((f) => (
            <p key={f.measure.id}>
              <span>{measureName({ ...f.measure, key: null })}{!f.target && <small>{t.nutrition.advised}</small>}</span>
              <b>{wanted(f.usual!, f.measure.unit)}</b>
            </p>
          ))}
        </section>
      )}
      {plan ? <section><h3>{plan.title}</h3><Correctable doc={plan} onChange={reload} /></section> : !aims.some((f) => f.target) && <section><p className="note">{t.nutrition.no_plan}</p></section>}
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

/** A figure of the day, as a range, next to what they agreed on or what is usually advised. */
function Counted({ eaten: { measure, target, usual, days }, day }: { eaten: Eaten; day: string }) {
  const { value, low, high } = days[day]!;
  const aim = target ?? usual;
  const [from, to] = aim ? [aim.min, aim.max ?? aim.min] : [0, 0];
  const full = Math.max(high, to) * 1.08 || 1;
  const at = (n: number) => `${(100 * n) / full}%`;
  return (
    <div>
      <p><span>{measureName({ ...measure, key: null })}</span><b>{about(value)} <small>{measure.unit}</small></b></p>
      {aim && (
        <div className="intake" aria-hidden="true">
          <i className="done" style={{ width: at(low) }} />
          <i className="maybe" style={{ left: at(low), width: at(high - low) }} />
          <i className="target" style={{ left: at(from), width: `max(4px, ${at(to - from)})` }} />
        </div>
      )}
      <p className="note">{[low < high && t.between(about(low), about(high)), aim && t.nutrition.aim(wanted(aim, measure.unit), target !== null)].filter(Boolean).join(" · ")}</p>
    </div>
  );
}
