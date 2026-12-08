// Turns a pen stroke's points into an SVG path, smoothed between the points.
type Point = { x: number; y: number };

export function strokePath(points: Point[]) {
  if (!points.length) return "";
  const start = points[0];
  if (points.length === 1) return `M ${start.x} ${start.y} l .001 0`;
  const parts = [`M ${start.x} ${start.y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i], q = points[i + 1];
    parts.push(`Q ${p.x} ${p.y} ${(p.x + q.x) / 2} ${(p.y + q.y) / 2}`);
  }
  const end = points[points.length - 1];
  parts.push(`L ${end.x} ${end.y}`);
  return parts.join(" ");
}
