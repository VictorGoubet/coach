import type { Block, Figure, Row } from "../../server/page/layout.ts";
import { amount, capital, quantity, rounded, spoken } from "../lib/client.ts";
import { t } from "../lib/language.ts";
import { Text } from "../ui/Text.tsx";

/** An activity of any kind, made of the blocks its type calls for. */
export function Blocks({ blocks, text }: { blocks: Block[]; text: string }) {
  return blocks.map((b, i) => (b.type === "text" ? text && <section key={i}><Text>{text}</Text></section> : <section key={i}><Body block={b} /></section>));
}

const range = (f: Figure) => f.low !== null && f.high !== null && <small> {t.range(amount(f.low), amount(f.high))}</small>;
const value = (f: Figure) => spoken({ value: f.value, unit: f.unit });

function Body({ block }: { block: Exclude<Block, { type: "text" }> }) {
  switch (block.type) {
    case "figures":
      return (
        <div className="chosen">
          {block.figures.map((f, i) => {
            const shown = quantity(f.unit === "min" ? Math.round(f.value) : rounded(f.value), f.unit);
            return <p key={i}><span>{capital(f.name)}</span><b>{shown.text} {shown.unit && <small>{shown.unit}</small>}</b>{range(f)}</p>;
          })}
        </div>
      );
    case "list":
      return <dl>{block.figures.map((f, i) => <div key={i}><dt>{capital(f.name)}</dt><dd>{value(f)}{range(f)}</dd></div>)}</dl>;
    case "table":
      return <>{block.title && <h3>{block.title}</h3>}<Table columns={block.columns} rows={block.rows} /></>;
    case "bars": {
      const most = Math.max(...block.bars.map((b) => Math.abs(b.value))) || 1;
      return (
        <>
          <h3>{capital(block.title)}</h3>
          <ul className="lengths">
            {block.bars.map((b, i) => (
              <li key={i}><span>{[b.subject && capital(b.subject), b.group].filter((x) => x !== null).join(" ") || i + 1}</span><i style={{ width: `${(Math.abs(b.value) / most) * 100}%` }} /><b>{value(b)}</b></li>
            ))}
          </ul>
        </>
      );
    }
  }
}

/** "Sets by exercise", "load by exercise": what every column says goes without saying. */
function shorter(columns: string[]): string[] {
  const words = columns.map((c) => c.split(" "));
  let shared = 0;
  while (words.length > 1 && words.every((w) => w.length > shared + 1 && w.at(-1 - shared) === words[0]!.at(-1 - shared))) shared++;
  return words.map((w) => w.slice(0, w.length - shared).join(" "));
}

/** Several rows about the same thing go under its name; single rows start with it. */
function Table({ columns, rows }: { columns: string[]; rows: Row[] }) {
  const subjects = [...Map.groupBy(rows, (r) => r.subject)];
  const nested = subjects.some(([subject, own]) => subject !== null && own.length > 1);
  return (
    <div className="scroll sets">
      <table>
        <thead><tr><th />{shorter(columns).map((c) => <th key={c}>{capital(c)}</th>)}</tr></thead>
        {subjects.map(([subject, own]) => {
          const under = nested && subject !== null && own.length > 1;
          return (
            <tbody key={subject ?? ""} className={under ? undefined : "alone"}>
              {under && <tr className="subject"><th colSpan={columns.length + 1}>{capital(subject)}</th></tr>}
              {own.map((r, i) => (
                <tr key={i}><td>{!under && subject !== null ? capital(subject) : (r.group ?? i + 1)}</td>{r.cells.map((c, n) => <td key={n}>{c && value(c)}</td>)}</tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
