// Draws the Routine as a dark timetable on a canvas, for a desktop or phone wallpaper.
import { DAY_NAMES, blockBox, rows, timeLabel, type Routine } from "./routineModel";

export type ImageSize = { id: "desktop" | "phone"; name: string; width: number; height: number };
export const IMAGE_SIZES: ImageSize[] = [
  { id: "desktop", name: "Desktop wallpaper", width: 2560, height: 1440 },
  { id: "phone", name: "Phone wallpaper", width: 1290, height: 2796 },
];

const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Wraps text into lines that fit a width, at most `max` lines with an ellipsis at the end. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > max) {
    const kept = lines.slice(0, max);
    let last = kept[max - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
    kept[max - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

export function drawRoutine(r: Routine, size: ImageSize, hour24: boolean): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size.width; canvas.height = size.height;
  const ctx = canvas.getContext("2d")!;
  const phone = size.id === "phone";
  // A phone keeps clear of the clock at the top and the bar at the bottom.
  const pad = phone ? { top: 560, side: 48, bottom: 260 } : { top: 90, side: 120, bottom: 90 };
  const x0 = pad.side, y0 = pad.top, w = size.width - pad.side * 2, h = size.height - pad.top - pad.bottom;
  const font = (px: number, weight = 400) => `${weight} ${px}px Arial, Helvetica, sans-serif`;
  const unit = phone ? 1.55 : 1.9;

  ctx.fillStyle = "#000000"; ctx.fillRect(0, 0, size.width, size.height);
  ctx.fillStyle = "#0b0b0d"; ctx.fillRect(x0, y0, w, h);

  const titleH = 34 * unit, dayH = 24 * unit, legendH = 30 * unit, timeW = (phone ? 72 : 96) * unit * (phone ? .8 : 1);
  const times = rows(r), n = times.length;
  const gx = x0 + timeW, gy = y0 + titleH + dayH, gw = w - timeW, gh = h - titleH - dayH - legendH;
  const colW = gw / 7, rowH = gh / n;

  // Title bar and day names.
  ctx.fillStyle = "#17171a"; ctx.fillRect(x0, y0, w, titleH);
  ctx.fillStyle = "#f3f3f1"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.font = font(20 * unit); ctx.fillText(r.title, x0 + w / 2, y0 + titleH / 2);
  ctx.font = font(14 * unit);
  for (let d = 0; d < 7; d++) ctx.fillText(phone ? SHORT[d] : DAY_NAMES[d], gx + colW * d + colW / 2, y0 + titleH + dayH / 2);

  // Light row lines, then hour labels.
  ctx.lineWidth = 1;
  for (let i = 0; i <= n; i++) {
    ctx.strokeStyle = i === 0 || i === n ? "#34343a" : "#1a1a1e";
    ctx.beginPath(); ctx.moveTo(gx, gy + i * rowH); ctx.lineTo(gx + gw, gy + i * rowH); ctx.stroke();
  }
  for (let d = 0; d <= 7; d++) {
    ctx.strokeStyle = "#222227";
    ctx.beginPath(); ctx.moveTo(gx + d * colW, gy); ctx.lineTo(gx + d * colW, gy + gh); ctx.stroke();
  }
  ctx.textAlign = "left"; ctx.font = font(12 * unit);
  times.forEach((t, i) => {
    if (t % 60 !== 0 && i !== 0) return;
    ctx.fillStyle = "#f3f3f1"; ctx.fillText(timeLabel(t, hour24), x0 + 6 * unit, gy + i * rowH + Math.min(rowH, 14 * unit) / 2 + 1);
  });

  // Blocks: flat colour, black border, centred words.
  const colour = new Map(r.categories.map(c => [c.id, c]));
  for (const b of r.blocks) {
    if (b.end <= r.from || b.start >= r.to) continue;
    const x = blockBox(b, r);
    const bx = gx + x.d0 * colW, by = gy + x.r0 * rowH, bw = (x.d1 - x.d0 + 1) * colW, bh = (x.r1 - x.r0) * rowH;
    const cat = colour.get(b.category);
    ctx.globalAlpha = .34; ctx.fillStyle = cat?.color ?? "#999"; ctx.fillRect(bx, by, bw, bh); ctx.globalAlpha = 1;
    ctx.strokeStyle = "#34343a"; ctx.lineWidth = 1.5; ctx.strokeRect(bx + .75, by + .75, bw - 1.5, bh - 1.5);
    const text = b.label || cat?.name || "";
    const big = (x.r1 - x.r0) * (x.d1 - x.d0 + 1) >= 10;
    const px = Math.min((big ? 22 : 13) * unit, bh * .62);
    if (px < 7) continue;
    ctx.font = font(px); ctx.fillStyle = "#f3f3f1"; ctx.textAlign = "center";
    const lines = wrap(ctx, text, bw - 10 * unit, Math.max(1, Math.floor(bh / (px * 1.15))));
    lines.forEach((line, i) => ctx.fillText(line, bx + bw / 2, by + bh / 2 + (i - (lines.length - 1) / 2) * px * 1.15));
  }

  // Outer frame and the time column's rule.
  ctx.strokeStyle = "#34343a"; ctx.lineWidth = 2;
  ctx.strokeRect(x0, y0, w, h);
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x0, y0 + titleH); ctx.lineTo(x0 + w, y0 + titleH); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x0, gy); ctx.lineTo(x0 + w, gy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(gx, y0 + titleH); ctx.lineTo(gx, gy + gh); ctx.stroke();

  // Legend.
  const ly = gy + gh;
  ctx.beginPath(); ctx.moveTo(x0, ly); ctx.lineTo(x0 + w, ly); ctx.stroke();
  ctx.font = font(13 * unit); ctx.textAlign = "left"; ctx.fillStyle = "#f3f3f1";
  ctx.fillText("Legend", x0 + 6 * unit, ly + legendH / 2);
  const keyW = Math.min(110 * unit, (w - 80 * unit) / Math.max(1, r.categories.length));
  r.categories.forEach((c, i) => {
    const kx = x0 + 76 * unit + i * keyW;
    ctx.globalAlpha = .34; ctx.fillStyle = c.color; ctx.fillRect(kx, ly, keyW, legendH); ctx.globalAlpha = 1;
    ctx.strokeStyle = "#34343a"; ctx.strokeRect(kx, ly, keyW, legendH);
    ctx.fillStyle = "#f3f3f1"; ctx.textAlign = "center";
    ctx.fillText(wrap(ctx, c.name, keyW - 8, 1)[0] ?? "", kx + keyW / 2, ly + legendH / 2);
  });
  return canvas;
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("Could not draw the image")), "image/png"));
}
