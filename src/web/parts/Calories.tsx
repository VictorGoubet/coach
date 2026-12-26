import type { Nutrition, Range } from "../../server/page/nutrition.ts";
import { addDays } from "../../server/time.ts";
import { capital, measureName, useApi, useKept } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Icon } from "../ui/Icon.tsx";
import { SAME, about, wanted } from "./Intake.tsx";

/** Where the target ends on the arc, out of 100: what goes past it still shows. */
const FULL = 80;
/** Not a word on food for so long: they no longer follow it. */
const LATELY = 7;
const [CX, CY, R] = [60, 60, 50];

/** What was eaten that day next to the target, at a glance. Nothing without a target, nor for who does not follow it. */
export function Calories({ day }: { day: string }) {
  const { data } = useApi<Nutrition>("nutrition");
  const [, open] = useKept<string | null>("nutrition", null);
  const [, turn] = useKept("nutrition weeks", 0);
  const eaten = data?.figures.find((f) => f.key === "calories");
  if (!data || !eaten?.target) return null;
  const isToday = day === data.today;
  const value = eaten.days[day]?.value;
  if (value === undefined && !(isToday && Object.keys(eaten.days).some((d) => d > addDays(day, -LATELY)))) return null;

  const { unit } = eaten.measure;
  const { target, fine } = eaten;
  const [from, to] = [target.min, target.max ?? target.min];
  const [over, under] = [(value ?? 0) > to * (1 + SAME), (value ?? 0) < from * (1 - SAME)];
  const complete = data.days.find((d) => d.day === day)?.complete ?? false;
  const left: Range = { min: from - (value ?? 0), max: to - (value ?? 0) };
  const said = value === undefined ? t.nutrition.none
    : over || (under && complete) ? t.nutrition.past(`${about(over ? value - to : from - value)} ${unit}`, over)
    : !under ? t.nutrition.beside(null, false)
    : isToday ? t.nutrition.left(wanted(left, unit)) : t.nutrition.part;
  const good = value !== undefined && (!under || complete) && ((!over && !under) || (fine !== null && value >= fine.min && value <= (fine.max ?? Infinity)));
  const side = good ? "good" : over || (under && complete) ? "bad" : "";
  return (
    <a className="calories" href="#nutrition" onClick={() => (open(day), turn(0))}>
      <Arc value={value} from={from} to={to} over={over} side={side} />
      <span><b>{capital(measureName({ ...eaten.measure, key: null }))}</b><span className={side}>{capital(said)}</span><small>{capital(t.nutrition.aim(wanted(target, unit), true))}</small></span>
      <Icon name="next" />
    </a>
  );
}

function Arc({ value: known, from, to, over, side }: { value: number | undefined; from: number; to: number; over: boolean; side: string }) {
  const value = known ?? 0;
  const at = (n: number) => Math.min(100, (FULL * n) / to);
  const arc = `M${CX - R},${CY}A${R},${R} 0 0 1 ${CX + R},${CY}`;
  const piece = (start: number, end: number) => ({ d: arc, pathLength: 100, strokeDasharray: `0 ${start} ${end - start} 200` });
  const mark = (n: number) => {
    const angle = Math.PI * (1 - at(n) / 100);
    const [x, y] = [Math.cos(angle), -Math.sin(angle)];
    return <line key={n} x1={CX + (R - 8) * x} y1={CY + (R - 8) * y} x2={CX + (R + 8) * x} y2={CY + (R + 8) * y} />;
  };
  return (
    <svg className="arc" viewBox="0 0 120 64" aria-hidden="true">
      <path d={arc} className="track" />
      {from < to && <path {...piece(at(from), FULL)} className="band" />}
      {value > 0 && <path {...piece(0, over ? FULL : at(value))} className="done" />}
      {over && <path {...piece(FULL, at(value))} className={`over ${side}`} />}
      {[...new Set([from, to])].map(mark)}
      <text x={CX} y={CY} textAnchor="middle">{known === undefined ? "–" : about(value)}</text>
    </svg>
  );
}
