// The desk lamp's pull-chain switch, as plain numbers: a Verlet ball chain hanging from a spring-loaded
// switch, and the pull that toggles it. No DOM here, so it runs (and is tested) under plain node.
//
// Units are CSS pixels and seconds. Node 0 is the bead where the chain leaves the switch; it is moved
// by the switch (travel), never by the solver. Nodes 1..beads-1 are free beads; the last node is the
// fob's centre, hung from the last bead by a rigid link.
//
// The switch: pulling the chain draws it out of the canister by up to `travelMax` px against a
// preloaded spring. Past `engageAt` the cam clicks over (engaged, latched for the rest of the pull);
// letting go after that is one toggle. The spring then reels the chain back in, which throws the
// fob up a little before gravity brings it back: the bounce.

export const CHAIN = {
  beads: 11,            // 10 links of ball chain, 46 px: the whole switch fits above the editor's first line
  pitch: 4.6,           // bead-to-bead distance with the link wire pulled taut
  minPitch: 3.75,       // beads touching (3.6 px balls): a ball chain can bunch but not overlap
  beadR: 1.8,
  bendMin: 6.2,         // bead i to bead i+2: limits a fold to ~95 degrees, no kinks
  fobLink: 7,           // last bead centre to fob centre
  fobMass: 6,           // the fob is heavier than a bead; it leads the swing
  gravity: 2200,        // px/s^2: ~1 s swing period for this length, like a real hand-sized chain
  damping: 1.8,         // 1/s velocity decay: air + link friction
  substep: 1 / 240,
  iterations: 12,
  travelMax: 14,        // how far the switch lets the chain out
  engageAt: 10,         // the cam clicks over here
  springPreload: 4000,  // px/s^2 the switch spring pulls back with at zero travel
  springK: 400,         // 1/s^2 more per px of travel
  springDamp: 24,       // 1/s: chain friction in the switch's guide; a quick but not violent reel-in
  maxReleaseSpeed: 2400,
  sleepSpeed: 2,        // px/s: below this for sleepAfter seconds the loop stops
  sleepAfter: 0.25,
  canisterHalfW: 9,
  canisterBottom: 20,   // collar/neck bottom (the nozzle continues to the anchor)
  maxFrame: 1 / 20,
} as const;

export interface ChainState {
  ax: number; ay: number;
  px: Float64Array; py: Float64Array;   // positions
  ox: Float64Array; oy: Float64Array;   // previous positions (Verlet)
  inv: Float64Array;                    // inverse mass; 0 = driven
  travel: number; travelV: number;
  dragging: boolean;
  grabDX: number; grabDY: number;       // pointer minus fob at grab time
  fromX: number; fromY: number;         // fob target at the start of this frame
  toX: number; toY: number;             // fob target now
  engaged: boolean;
  asleep: boolean;
  quiet: number;
  acc: number;
}

export interface StepResult { engagedNow: boolean; maxSpeed: number }

const N = CHAIN.beads + 1;
export const REST_LENGTH = (CHAIN.beads - 1) * CHAIN.pitch + CHAIN.fobLink;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function createChain(ax: number, ay: number): ChainState {
  const s: ChainState = {
    ax, ay,
    px: new Float64Array(N), py: new Float64Array(N), ox: new Float64Array(N), oy: new Float64Array(N),
    inv: new Float64Array(N),
    travel: 0, travelV: 0,
    dragging: false, grabDX: 0, grabDY: 0, fromX: 0, fromY: 0, toX: 0, toY: 0,
    engaged: false, asleep: true, quiet: 0, acc: 0,
  };
  for (let i = 1; i < N; i++) s.inv[i] = 1;
  s.inv[N - 1] = 1 / CHAIN.fobMass;
  snapToRest(s);
  return s;
}

/** Straight down, still, switch home. */
export function snapToRest(s: ChainState) {
  for (let i = 0; i < N; i++) {
    const y = i < CHAIN.beads ? s.ay + i * CHAIN.pitch : s.ay + REST_LENGTH;
    s.px[i] = s.ox[i] = s.ax;
    s.py[i] = s.oy[i] = y;
  }
  s.travel = 0; s.travelV = 0;
  s.dragging = false; s.engaged = false;
  s.inv[N - 1] = 1 / CHAIN.fobMass;
  s.asleep = true; s.quiet = 0; s.acc = 0;
}

export const fobOf = (s: ChainState) => ({ x: s.px[N - 1], y: s.py[N - 1] });
export const travelOf = (s: ChainState) => s.travel;

/**
 * Where the fob can be when held at (tx, ty), and how far that draws the chain out of the switch.
 * The reachable set is a capsule: discs of radius REST_LENGTH around every point the chain's top can
 * be at, (ax, ay..ay+travelMax). Inside the top disc the switch is not pulled at all.
 */
export function reach(ax: number, ay: number, tx: number, ty: number) {
  const L = REST_LENGTH;
  const dx = tx - ax;
  const dy = ty - ay;
  if (dx * dx + dy * dy <= L * L) return { x: tx, y: ty, travel: 0 };
  if (dy > 0 && Math.abs(dx) < L) {
    const need = dy - Math.sqrt(L * L - dx * dx);
    if (need <= CHAIN.travelMax) return { x: tx, y: ty, travel: need };
  }
  const travel = clamp(dy, 0, CHAIN.travelMax);
  const cy = ay + travel;
  const d = Math.hypot(dx, ty - cy);
  return { x: ax + (dx * L) / d, y: cy + ((ty - cy) * L) / d, travel };
}

/** Grab the fob with the pointer at (x, y). */
export function beginDrag(s: ChainState, x: number, y: number) {
  const f = fobOf(s);
  s.grabDX = x - f.x; s.grabDY = y - f.y;
  s.fromX = s.toX = f.x; s.fromY = s.toY = f.y;
  s.dragging = true; s.engaged = false;
  s.inv[N - 1] = 0;
  s.asleep = false; s.quiet = 0;
}

/** The pointer moved to (x, y). Takes effect, smoothly spread over substeps, on the next step. */
export function dragTo(s: ChainState, x: number, y: number) {
  if (!s.dragging) return;
  s.toX = x - s.grabDX;
  s.toY = Math.max(y - s.grabDY, s.ay + 4);
}

/** Let go. `toggle` is true once per pull that went past the click. */
export function endDrag(s: ChainState): { toggle: boolean } {
  if (!s.dragging) return { toggle: false };
  s.dragging = false;
  const i = N - 1;
  s.inv[i] = 1 / CHAIN.fobMass;
  // A flick keeps its velocity, within reason.
  const h = CHAIN.substep;
  const vx = (s.px[i] - s.ox[i]) / h;
  const vy = (s.py[i] - s.oy[i]) / h;
  const v = Math.hypot(vx, vy);
  if (v > CHAIN.maxReleaseSpeed) {
    const k = CHAIN.maxReleaseSpeed / v;
    s.ox[i] = s.px[i] - vx * k * h;
    s.oy[i] = s.py[i] - vy * k * h;
  }
  s.travelV = 0;
  const toggle = s.engaged;
  s.engaged = false;
  s.asleep = false; s.quiet = 0;
  return { toggle };
}

/** A faint push sideways (px/s at the fob), e.g. from the pointer brushing past. */
export function nudge(s: ChainState, vx: number) {
  const h = CHAIN.substep;
  for (let i = 1; i < N; i++) {
    if (s.inv[i] === 0) continue;
    const w = Math.pow(i / (N - 1), 1.5);
    s.ox[i] = s.px[i] - vx * w * h;
  }
  s.asleep = false; s.quiet = 0;
}

function link(s: ChainState, a: number, b: number, lo: number, hi: number) {
  const dx = s.px[b] - s.px[a];
  const dy = s.py[b] - s.py[a];
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return;
  const target = d > hi ? hi : d < lo ? lo : d;
  if (target === d) return;
  const wa = s.inv[a], wb = s.inv[b], w = wa + wb;
  if (w === 0) return;
  const k = (d - target) / (d * w);
  s.px[a] += dx * k * wa; s.py[a] += dy * k * wa;
  s.px[b] -= dx * k * wb; s.py[b] -= dy * k * wb;
}

function collide(s: ChainState, i: number) {
  if (s.inv[i] === 0) return;
  const r = CHAIN.beadR;
  if (s.py[i] < r) s.py[i] = r; // the window's top edge is the ceiling
  const half = CHAIN.canisterHalfW + r;
  const bottom = CHAIN.canisterBottom + r;
  const dx = s.px[i] - s.ax;
  if (Math.abs(dx) < half && s.py[i] < bottom) {
    const side = half - Math.abs(dx);
    const down = bottom - s.py[i];
    if (side < down) s.px[i] = s.ax + (dx < 0 ? -half : half);
    else s.py[i] = bottom;
  }
}

function substep(s: ChainState, fx: number, fy: number, h: number) {
  // The switch: either the hand sets the travel (via the fob's reach), or the spring reels it in.
  if (s.dragging) {
    const r = reach(s.ax, s.ay, fx, fy);
    s.travelV = (r.travel - s.travel) / h;
    s.travel = r.travel;
    const i = N - 1;
    s.ox[i] = s.px[i]; s.oy[i] = s.py[i];
    s.px[i] = r.x; s.py[i] = r.y;
  } else if (s.travel > 0 || s.travelV !== 0) {
    const a = -(CHAIN.springPreload + CHAIN.springK * s.travel) - CHAIN.springDamp * s.travelV;
    s.travelV += a * h;
    s.travel += s.travelV * h;
    if (s.travel <= 0) { s.travel = 0; s.travelV = 0; } // home against the stop
  }
  s.ox[0] = s.px[0]; s.oy[0] = s.py[0];
  s.px[0] = s.ax; s.py[0] = s.ay + s.travel;

  // Verlet integration with damping.
  const keep = Math.exp(-CHAIN.damping * h);
  const g = CHAIN.gravity * h * h;
  for (let i = 1; i < N; i++) {
    if (s.inv[i] === 0) continue;
    const vx = (s.px[i] - s.ox[i]) * keep;
    const vy = (s.py[i] - s.oy[i]) * keep;
    s.ox[i] = s.px[i]; s.oy[i] = s.py[i];
    s.px[i] += vx; s.py[i] += vy + g;
  }

  // Constraints, alternating direction so tension travels both ways quickly.
  const last = CHAIN.beads - 1;
  for (let it = 0; it < CHAIN.iterations; it++) {
    if (it % 2 === 0) {
      for (let i = 0; i < last; i++) link(s, i, i + 1, CHAIN.minPitch, CHAIN.pitch);
      link(s, last, N - 1, CHAIN.fobLink, CHAIN.fobLink);
      for (let i = 0; i < last - 1; i++) link(s, i, i + 2, CHAIN.bendMin, Infinity);
    } else {
      link(s, last, N - 1, CHAIN.fobLink, CHAIN.fobLink);
      for (let i = last - 1; i >= 0; i--) link(s, i, i + 1, CHAIN.minPitch, CHAIN.pitch);
      for (let i = last - 2; i >= 0; i--) link(s, i, i + 2, CHAIN.bendMin, Infinity);
    }
    // Long-range tethers: no bead can be further from the switch than the chain above it is long.
    // Kills the slow sag a heavy fob would otherwise leave in a Gauss-Seidel chain.
    for (let i = 2; i < N; i++) link(s, 0, i, 0, i < CHAIN.beads ? i * CHAIN.pitch : REST_LENGTH);
    for (let i = 1; i < N; i++) collide(s, i);
  }
}

/** Advance by dt seconds of wall time. Does nothing while asleep. */
export function step(s: ChainState, dt: number): StepResult {
  if (s.asleep) return { engagedNow: false, maxSpeed: 0 };
  const h = CHAIN.substep;
  s.acc += Math.min(Math.max(dt, 0), CHAIN.maxFrame);
  const n = Math.floor(s.acc / h + 1e-9);
  s.acc -= n * h;
  let engagedNow = false;
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    substep(s, s.fromX + (s.toX - s.fromX) * t, s.fromY + (s.toY - s.fromY) * t, h);
    if (s.dragging && !s.engaged && s.travel >= CHAIN.engageAt) { s.engaged = true; engagedNow = true; }
  }
  if (n > 0) { s.fromX = s.toX; s.fromY = s.toY; }

  let maxSpeed = 0;
  for (let i = 1; i < N; i++) {
    const v = Math.hypot(s.px[i] - s.ox[i], s.py[i] - s.oy[i]) / h;
    if (v > maxSpeed) maxSpeed = v;
  }
  if (!s.dragging && s.travel === 0 && maxSpeed < CHAIN.sleepSpeed) {
    s.quiet += n * h;
    if (s.quiet >= CHAIN.sleepAfter) {
      s.asleep = true; s.acc = 0;
      for (let i = 0; i < N; i++) { s.ox[i] = s.px[i]; s.oy[i] = s.py[i]; }
    }
  } else s.quiet = 0;
  return { engagedNow, maxSpeed };
}
