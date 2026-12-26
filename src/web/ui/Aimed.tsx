/** An amount as a range, on a bar that shows where to aim. */
export function Aimed({ low, high, from, to }: { low: number; high: number; from: number; to: number }) {
  const full = Math.max(high, to) * 1.08 || 1;
  const at = (n: number) => `${(100 * n) / full}%`;
  return (
    <div className="intake" aria-hidden="true">
      <i className="done" style={{ width: at(low) }} />
      <i className="maybe" style={{ left: at(low), width: at(high - low) }} />
      <i className="target" style={{ left: at(from), width: `max(4px, ${at(to - from)})` }} />
    </div>
  );
}
