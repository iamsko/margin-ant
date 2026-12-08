// The five looks for the Focus timer. Each one draws the same numbers: time left and progress.
import { clockText } from "./focusModel";

export type FaceId = "standby" | "ring" | "quiet" | "segment" | "dial" | "minimal";
export const FACES: { id: FaceId; name: string }[] = [
  { id: "standby", name: "Bold" }, { id: "quiet", name: "Quiet" }, { id: "ring", name: "Ring" }, { id: "segment", name: "Display" },
  { id: "dial", name: "Dial" }, { id: "minimal", name: "Minimal" },
];

type FaceProps = { ms: number; progress: number; /** Length of the phase in minutes; 0 when counting up. */ length: number };

// ---------- Seven-segment digits, like a car dashboard ----------

const W = 60, H = 110, T = 11, G = 2.2;
function hSeg(yc: number) {
  const x1 = T / 2 + G, x2 = W - T / 2 - G;
  return `${x1},${yc} ${x1 + T / 2},${yc - T / 2} ${x2 - T / 2},${yc - T / 2} ${x2},${yc} ${x2 - T / 2},${yc + T / 2} ${x1 + T / 2},${yc + T / 2}`;
}
function vSeg(xc: number, y1: number, y2: number) {
  return `${xc},${y1} ${xc + T / 2},${y1 + T / 2} ${xc + T / 2},${y2 - T / 2} ${xc},${y2} ${xc - T / 2},${y2 - T / 2} ${xc - T / 2},${y1 + T / 2}`;
}
const SEGMENTS: Record<string, string> = {
  a: hSeg(T / 2), g: hSeg(H / 2), d: hSeg(H - T / 2),
  f: vSeg(T / 2, T / 2 + G, H / 2 - G), b: vSeg(W - T / 2, T / 2 + G, H / 2 - G),
  e: vSeg(T / 2, H / 2 + G, H - T / 2 - G), c: vSeg(W - T / 2, H / 2 + G, H - T / 2 - G),
};
const LIT: Record<string, string> = {
  "0": "abcdef", "1": "bc", "2": "abged", "3": "abgcd", "4": "fgbc", "5": "afgcd", "6": "afgedc", "7": "abc", "8": "abcdefg", "9": "abcdfg",
};

function Segments({ text }: { text: string }) {
  const parts: { x: number; ch: string }[] = [];
  let x = 0;
  for (const ch of text) { parts.push({ x, ch }); x += ch === ":" ? 30 : W + 16; }
  const width = x - 16;
  return (
    <svg className="face-seg-svg" viewBox={`-6 -6 ${width + 12} ${H + 12}`} role="img" aria-label={text}>
      {parts.map(({ x, ch }, i) => ch === ":" ? (
        <g key={i} transform={`translate(${x},0)`} className="on"><circle cx="9" cy={H * 0.32} r="6" /><circle cx="9" cy={H * 0.68} r="6" /></g>
      ) : (
        <g key={i} transform={`translate(${x},0)`}>
          {Object.entries(SEGMENTS).map(([id, pts]) => <polygon key={id} points={pts} className={LIT[ch]?.includes(id) ? "on" : "off"} />)}
        </g>
      ))}
    </svg>
  );
}

// ---------- Faces ----------

function Standby({ ms }: FaceProps) {
  return <div className="face-standby" role="timer">{clockText(ms)}</div>;
}

function Ring({ ms, progress }: FaceProps) {
  const r = 46, c = 2 * Math.PI * r;
  return (
    <div className="face-ring" role="timer">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="face-ring-track" />
        <circle cx="50" cy="50" r={r} className="face-ring-fill" strokeDasharray={c} strokeDashoffset={c * progress} />
      </svg>
      <span>{clockText(ms)}</span>
    </div>
  );
}

/** Only a ring that empties as time passes; the numbers appear when you look for them. */
function Quiet({ ms, progress }: FaceProps) {
  const r = 44, c = 2 * Math.PI * r;
  return (
    <div className="face-quiet" role="timer" aria-label={clockText(ms)}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={r} className="face-quiet-track" />
        <circle cx="50" cy="50" r={r} className="face-quiet-arc" strokeDasharray={c} strokeDashoffset={c * progress} />
      </svg>
      <span>{clockText(ms)}</span>
    </div>
  );
}

function Segment({ ms }: FaceProps) {
  return <div className="face-segment" role="timer"><Segments text={clockText(ms)} /></div>;
}

/** Like a kitchen timer: the coloured wedge is the time left on a sixty-minute face. */
function Dial({ ms, length }: FaceProps) {
  const left = Math.max(0, ms) / 60_000;
  const scale = length > 60 ? Math.ceil(length / 60) * 60 : 60;
  const share = length ? Math.min(1, left / scale) : 0;
  const angle = share * 360;
  const rad = (a: number) => (a - 90) * Math.PI / 180;
  const wedge = share >= 0.999 ? "M50 50 m0 -40 a40 40 0 1 1 -0.01 0 Z"
    : `M50 50 L50 10 A40 40 0 ${angle > 180 ? 1 : 0} 0 ${50 + 40 * Math.cos(rad(-angle))} ${50 + 40 * Math.sin(rad(-angle))} Z`;
  const labels = [0, 1, 2, 3].map(i => ({ v: Math.round(scale / 4 * i), a: -i * 90 }));
  return (
    <div className="face-dial" role="timer" aria-label={clockText(ms)}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        {Array.from({ length: 60 }, (_, i) => {
          const a = rad(i * 6), long = i % 5 === 0;
          return <line key={i} x1={50 + Math.cos(a) * (long ? 41 : 43.5)} y1={50 + Math.sin(a) * (long ? 41 : 43.5)}
            x2={50 + Math.cos(a) * 46} y2={50 + Math.sin(a) * 46} className={long ? "tick long" : "tick"} />;
        })}
        {labels.map(({ v, a }) => <text key={v} x={50 + Math.cos(rad(a)) * 34} y={50 + Math.sin(rad(a)) * 34 + 2.2}>{v}</text>)}
        {share > 0 && <path d={wedge} className="face-dial-wedge" />}
        <line x1="50" y1="50" x2={50 + 38 * Math.cos(rad(-angle))} y2={50 + 38 * Math.sin(rad(-angle))} className="face-dial-hand" />
        <circle cx="50" cy="50" r="2.4" className="face-dial-hub" />
      </svg>
      <span>{clockText(ms)}</span>
    </div>
  );
}

function Minimal({ ms, progress }: FaceProps) {
  return (
    <div className="face-minimal" role="timer">
      <span>{clockText(ms)}</span>
      <i><b style={{ transform: `scaleX(${progress})` }} /></i>
    </div>
  );
}

export function TimerFace({ face, ...props }: FaceProps & { face: FaceId }) {
  switch (face) {
    case "ring": return <Ring {...props} />;
    case "quiet": return <Quiet {...props} />;
    case "segment": return <Segment {...props} />;
    case "dial": return <Dial {...props} />;
    case "minimal": return <Minimal {...props} />;
    default: return <Standby {...props} />;
  }
}
