// The colour choices: seven set colours, and any other through the system picker.
import { COLORS } from "./model";

export function Swatches({ color, onColor, label = "Colour" }: { color: string; onColor: (c: string) => void; label?: string }) {
  const custom = !COLORS.includes(color);
  return (
    <div className="wb-swatches" role="radiogroup" aria-label={label}>
      {COLORS.map(c => (
        <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={c} className={`wb-sw${color === c ? " is-on" : ""}`} style={{ ["--c" as string]: c }} onClick={() => onColor(c)}><i /></button>
      ))}
      <label className={`wb-sw wb-sw-custom${custom ? " is-on" : ""}`} title="Any colour" style={custom ? { ["--c" as string]: color } : undefined}>
        <i /><input type="color" value={custom ? color : "#3b82f6"} onChange={e => onColor(e.target.value)} aria-label="Any colour" />
      </label>
    </div>
  );
}
