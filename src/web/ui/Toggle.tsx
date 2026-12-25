/** One choice, and what it changes. */
export function Toggle({ label, note, checked, disabled, onChange }: { label: string; note: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <>
      <section className="documents">
        <label className="line">{label}<input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
      </section>
      <p className="note">{note}</p>
    </>
  );
}
