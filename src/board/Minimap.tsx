// A small map of the whole board with the part you are looking at outlined. Drag in it to move there.
import type { PointerEvent as RPointerEvent } from "react";
import { boundsOf, type Item } from "./model";

const W = 176, H = 112, PAD = 40;

export function Minimap({ items, view, area, onJump }: { items: Item[]; view: { x: number; y: number; z: number }; area: { w: number; h: number }; onJump: (wx: number, wy: number) => void }) {
  const vp = { x: -view.x / view.z, y: -view.y / view.z, w: area.w / view.z, h: area.h / view.z };
  let x0 = vp.x, y0 = vp.y, x1 = vp.x + vp.w, y1 = vp.y + vp.h;
  const boxes = items.filter(i => i.t !== "link").map(i => boundsOf(i, items));
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  x0 -= PAD; y0 -= PAD; x1 += PAD; y1 += PAD;
  const s = Math.min(W / (x1 - x0), H / (y1 - y0));
  const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2;
  const mx = (x: number) => ox + (x - x0) * s, my = (y: number) => oy + (y - y0) * s;

  const jump = (e: RPointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onJump(x0 + ((e.clientX - r.left) - ox) / s, y0 + ((e.clientY - r.top) - oy) / s);
  };

  return (
    <svg className="wb-map" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Map of the board"
      onPointerDown={e => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); jump(e); }}
      onPointerMove={e => { if (e.buttons === 1) jump(e); }}>
      {boxes.map((b, i) => <rect key={i} x={mx(b.x)} y={my(b.y)} width={Math.max(2, b.w * s)} height={Math.max(2, b.h * s)} rx={1} className="wb-map-item" />)}
      <rect x={mx(vp.x)} y={my(vp.y)} width={Math.max(4, vp.w * s)} height={Math.max(4, vp.h * s)} rx={2} className="wb-map-view" />
    </svg>
  );
}
