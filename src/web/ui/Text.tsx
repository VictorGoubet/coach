import type { ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
    part.startsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** A table that scrolls on its own when the screen is narrow. */
export function Grid({ columns, rows }: { columns: string[]; rows: string[][] }) {
  return (
    <div className="scroll">
      <table>
        <thead><tr>{columns.map((c, n) => <th key={n}>{inline(c)}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{inline(c)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** The small part of Markdown the coach uses. Everything is text: no HTML is ever interpreted. */
export function Text({ children }: { children: string }) {
  const blocks: ReactNode[] = [];
  const lines = children.split("\n");
  for (let i = 0; i < lines.length; ) {
    const line = lines[i]!;
    const take = (match: RegExp) => {
      const taken: string[] = [];
      while (i < lines.length && match.test(lines[i]!)) taken.push(lines[i++]!);
      return taken;
    };
    if (/^\s*$/.test(line)) i++;
    else if (/^#{1,6} /.test(line)) blocks.push(<h4 key={i++}>{inline(line.replace(/^#+ /, ""))}</h4>);
    else if (/^\s*[-*] /.test(line)) {
      const key = i;
      blocks.push(<ul key={key}>{take(/^\s*[-*] /).map((l, n) => <li key={n}>{inline(l.replace(/^\s*[-*] /, ""))}</li>)}</ul>);
    } else if (/^\s*\d+[.)] /.test(line)) {
      const key = i;
      blocks.push(<ol key={key}>{take(/^\s*\d+[.)] /).map((l, n) => <li key={n}>{inline(l.replace(/^\s*\d+[.)] /, ""))}</li>)}</ol>);
    } else if (/^\s*\|/.test(line)) {
      const key = i;
      const [columns = [], ...rows] = take(/^\s*\|/).filter((l) => !/^[\s|:-]+$/.test(l)).map(cells);
      blocks.push(<Grid key={key} columns={columns} rows={rows} />);
    } else blocks.push(<p key={i++}>{inline(line)}</p>);
  }
  return <div className="text">{blocks}</div>;
}
