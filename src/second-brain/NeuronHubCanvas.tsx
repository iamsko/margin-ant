import { useEffect, useRef } from "react";

export interface NeuronHubCanvasProps {
  active?: boolean;
  mcpRunning?: boolean;
  totalBrains?: number;
  totalSynapses?: number;
  className?: string;
}

export interface BrainCellPreviewCanvasProps {
  seed: string;
  accentColor: string;
  aiEnabled: boolean;
  nodeCount: number;
  linkCount: number;
  active?: boolean;
}

// ============================================================================
// Deterministic PRNG & Color Helpers (Zero Neon Slop — Restrained Cortical Tone)
// ============================================================================

function seedFromString(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a =
    ((h = Math.imul(h ^ (h >>> 16), 2246822507)) ^
      Math.imul(h ^ (h >>> 13), 3266489909)) >>>
    0;

  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function parseHexToRgb(hex: string, fallback: Rgb): Rgb {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  } else if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return { r, g, b };
    }
  }
  return fallback;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}

function rgbaStr(c: Rgb, alpha: number): string {
  const clamped = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${clamped.toFixed(3)})`;
}

const CHAMPAGNE_RGB: Rgb = { r: 230, g: 200, b: 148 };
const BONE_RGB: Rgb = { r: 240, g: 237, b: 230 };
const SLATE_TISSUE_RGB: Rgb = { r: 146, g: 155, b: 172 };
const DORMANT_SLATE_RGB: Rgb = { r: 102, g: 110, b: 126 };

// ============================================================================
// Biological Neuron Geometry Primitives
// ============================================================================

interface DendriteSegment {
  cpx: number;
  cpy: number;
  ex: number;
  ey: number;
  sx: number;
  sy: number;
  width: number;
  alpha: number;
}

interface BiologicalNeuron {
  baseX: number; // normalized 0..1
  baseY: number; // normalized 0..1
  depth: number; // 0 (deep background) .. 1 (foreground focal plane)
  somaRadius: number;
  lobeRadii: number[]; // 8 radial contour multipliers for organic pyramidal/multipolar soma
  lobeAngles: number[];
  orientation: number;
  driftPhaseX: number;
  driftPhaseY: number;
  driftAmp: number;
  dendrites: DendriteSegment[];
  depolarization: number; // 0..1 transient firing glow
  x: number;
  y: number;
}

interface AxonConnection {
  fromIdx: number;
  toIdx: number;
  bendFactor: number;
  boutons: number[]; // t positions along Bezier where synaptic varicosities sit
}

interface ActionPotentialPulse {
  axonIdx: number;
  t: number; // 0..1 progress along axon
  speed: number;
  intensity: number;
}

function generateDendriticArbor(
  rand: () => number,
  somaRadius: number,
  trunkCount: number,
  maxGeneration: number
): DendriteSegment[] {
  const segments: DendriteSegment[] = [];
  const baseAngleOffset = rand() * Math.PI * 2;

  const growBranch = (
    sx: number,
    sy: number,
    angle: number,
    length: number,
    width: number,
    gen: number
  ) => {
    const curveAngle = angle + (rand() - 0.5) * 0.42;
    const ex = sx + Math.cos(angle) * length;
    const ey = sy + Math.sin(angle) * length;
    const midLen = length * 0.52;
    const cpx = sx + Math.cos(curveAngle) * midLen;
    const cpy = sy + Math.sin(curveAngle) * midLen;

    segments.push({
      sx,
      sy,
      cpx,
      cpy,
      ex,
      ey,
      width,
      alpha: gen === 0 ? 0.42 : gen === 1 ? 0.27 : 0.15,
    });

    if (gen < maxGeneration) {
      const splitCount = gen === 0 || rand() > 0.32 ? 2 : 1;
      for (let b = 0; b < splitCount; b++) {
        const spread = splitCount === 2 ? (b === 0 ? -1 : 1) * (0.26 + rand() * 0.28) : (rand() - 0.5) * 0.3;
        growBranch(
          ex,
          ey,
          angle + spread,
          length * (0.64 + rand() * 0.2),
          width * 0.62,
          gen + 1
        );
      }
    }
  };

  for (let i = 0; i < trunkCount; i++) {
    const trunkAngle =
      baseAngleOffset + (i / trunkCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const startR = somaRadius * 0.86;
    const sx = Math.cos(trunkAngle) * startR;
    const sy = Math.sin(trunkAngle) * startR;
    const initialLen = somaRadius * (1.85 + rand() * 1.65);
    growBranch(sx, sy, trunkAngle, initialLen, Math.max(0.7, somaRadius * 0.16), 0);
  }

  return segments;
}

function createNeuronCluster(
  seedKey: string,
  neuronCount: number,
  extraConnectivity: number,
  arborDetail: "high" | "compact"
): { neurons: BiologicalNeuron[]; axons: AxonConnection[] } {
  const rand = seedFromString(seedKey);
  const neurons: BiologicalNeuron[] = [];

  // Stratified jittered placement so cells feel organically distributed, never clumped in one corner
  const cols = Math.max(2, Math.ceil(Math.sqrt(neuronCount * 1.45)));
  const rows = Math.max(2, Math.ceil(neuronCount / cols));
  const cells: Array<{ cx: number; cy: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      cells.push({
        cx: (c + 0.22 + rand() * 0.56) / cols,
        cy: (r + 0.22 + rand() * 0.56) / rows,
      });
    }
  }
  // Fisher-Yates shuffle cells deterministically
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = cells[i];
    cells[i] = cells[j];
    cells[j] = tmp;
  }

  for (let i = 0; i < neuronCount; i++) {
    const slot = cells[i % cells.length];
    const depth = 0.25 + rand() * 0.75;
    const baseSoma = arborDetail === "high" ? 4.4 + depth * 4.8 : 3.2 + depth * 3.1;
    const somaRadius = baseSoma * (0.86 + rand() * 0.34);

    // 8 radial lobes giving realistic pyramidal/multipolar soma silhouette
    const lobeRadii: number[] = [];
    const lobeAngles: number[] = [];
    const apicalIndex = Math.floor(rand() * 8);
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      lobeAngles.push(ang);
      const apicalBoost = k === apicalIndex ? 1.28 : k === (apicalIndex + 4) % 8 ? 0.92 : 1.0;
      lobeRadii.push(somaRadius * apicalBoost * (0.86 + rand() * 0.26));
    }

    const trunkCount = arborDetail === "high" ? 4 + Math.floor(rand() * 3) : 3 + Math.floor(rand() * 2);
    const maxGen = arborDetail === "high" ? (depth > 0.55 ? 2 : 1) : 1;

    neurons.push({
      baseX: Math.min(0.92, Math.max(0.08, slot.cx)),
      baseY: Math.min(0.9, Math.max(0.1, slot.cy)),
      depth,
      somaRadius,
      lobeRadii,
      lobeAngles,
      orientation: rand() * Math.PI * 2,
      driftPhaseX: rand() * Math.PI * 2,
      driftPhaseY: rand() * Math.PI * 2,
      driftAmp: arborDetail === "high" ? 5 + depth * 8 : 2.2 + depth * 3.2,
      dendrites: generateDendriticArbor(rand, somaRadius, trunkCount, maxGen),
      depolarization: rand() * 0.25,
      x: 0,
      y: 0,
    });
  }

  // Sort back-to-front by depth for true optical painter's order
  neurons.sort((a, b) => a.depth - b.depth);

  // Connect nearby neurons with curved Bezier axons
  const axons: AxonConnection[] = [];
  const pairSet = new Set<string>();
  const maxNeighbors = Math.max(1, Math.min(4, Math.round(1 + extraConnectivity * 2.2)));

  for (let i = 0; i < neurons.length; i++) {
    const dists: Array<{ idx: number; d: number }> = [];
    for (let j = 0; j < neurons.length; j++) {
      if (i === j) continue;
      const dx = neurons[j].baseX - neurons[i].baseX;
      const dy = neurons[j].baseY - neurons[i].baseY;
      const d = Math.hypot(dx, dy);
      if (d < 0.62) {
        dists.push({ idx: j, d });
      }
    }
    dists.sort((a, b) => a.d - b.d);
    const take = Math.min(dists.length, maxNeighbors);
    for (let k = 0; k < take; k++) {
      if (k > 0 && rand() > 0.45 + extraConnectivity * 0.45) continue;
      const targetIdx = dists[k].idx;
      const pairKey = i < targetIdx ? `${i}:${targetIdx}` : `${targetIdx}:${i}`;
      if (pairSet.has(pairKey)) continue;
      pairSet.add(pairKey);

      const boutons: number[] = [];
      const bCount = 2 + Math.floor(rand() * 3);
      for (let b = 0; b < bCount; b++) {
        boutons.push(0.18 + ((b + 0.3 + rand() * 0.4) / bCount) * 0.66);
      }

      const flip = rand() > 0.5;
      axons.push({
        fromIdx: flip ? targetIdx : i,
        toIdx: flip ? i : targetIdx,
        bendFactor: (rand() > 0.5 ? 1 : -1) * (0.12 + rand() * 0.16),
        boutons,
      });
    }
  }

  return { neurons, axons };
}

function evalCubicBezier(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x3: number,
  y3: number,
  t: number
): { x: number; y: number } {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  return {
    x: a * x0 + b * cx1 + c * cx2 + d * x3,
    y: a * y0 + b * cy1 + c * cy2 + d * y3,
  };
}

function getAxonControlPoints(
  nFrom: BiologicalNeuron,
  nTo: BiologicalNeuron,
  bend: number
): {
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x3: number;
  y3: number;
} {
  const dx = nTo.x - nFrom.x;
  const dy = nTo.y - nFrom.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const offset = len * bend;

  return {
    x0: nFrom.x,
    y0: nFrom.y,
    cx1: nFrom.x + dx * 0.32 + nx * offset,
    cy1: nFrom.y + dy * 0.32 + ny * offset,
    cx2: nFrom.x + dx * 0.68 - nx * offset * 0.55,
    cy2: nFrom.y + dy * 0.68 - ny * offset * 0.55,
    x3: nTo.x,
    y3: nTo.y,
  };
}

function drawOrganicSoma(
  ctx: CanvasRenderingContext2D,
  neuron: BiologicalNeuron,
  membraneTint: Rgb,
  pulseTint: Rgb,
  dormant: boolean
): void {
  const { x, y, somaRadius, lobeRadii, lobeAngles, depth, depolarization } = neuron;
  const depthAlpha = 0.32 + depth * 0.64;
  const energy = dormant ? 0 : depolarization;

  // Compute smooth closed Catmull-Rom / midpoint quadratic contour around soma
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < lobeRadii.length; i++) {
    const r = lobeRadii[i] * (1 + energy * 0.07);
    const a = lobeAngles[i] + neuron.orientation;
    pts.push({
      x: x + Math.cos(a) * r,
      y: y + Math.sin(a) * r,
    });
  }

  // Subtle cortical ambient halo ONLY during action potential depolarization (never neon)
  if (energy > 0.04) {
    const haloR = somaRadius * (2.6 + energy * 1.4);
    const haloGrad = ctx.createRadialGradient(x, y, somaRadius * 0.4, x, y, haloR);
    haloGrad.addColorStop(0, rgbaStr(pulseTint, energy * 0.22 * depthAlpha));
    haloGrad.addColorStop(0.55, rgbaStr(membraneTint, energy * 0.08 * depthAlpha));
    haloGrad.addColorStop(1, "rgba(7, 8, 11, 0)");
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(x, y, haloR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Trace organic soma membrane contour
  ctx.beginPath();
  const firstMidX = (pts[pts.length - 1].x + pts[0].x) * 0.5;
  const firstMidY = (pts[pts.length - 1].y + pts[0].y) * 0.5;
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < pts.length; i++) {
    const next = pts[(i + 1) % pts.length];
    const midX = (pts[i].x + next.x) * 0.5;
    const midY = (pts[i].y + next.y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  ctx.closePath();

  // Translucent dark cytoplasm radial gradient
  const cytoGrad = ctx.createRadialGradient(
    x - somaRadius * 0.22,
    y - somaRadius * 0.22,
    somaRadius * 0.12,
    x,
    y,
    somaRadius * 1.25
  );
  const coreRgb = mixRgb(
    { r: 22, g: 25, b: 34 },
    pulseTint,
    dormant ? 0.04 : 0.16 + energy * 0.48
  );
  cytoGrad.addColorStop(0, rgbaStr(coreRgb, 0.92 * depthAlpha));
  cytoGrad.addColorStop(1, rgbaStr({ r: 10, g: 12, b: 17 }, 0.95 * depthAlpha));
  ctx.fillStyle = cytoGrad;
  ctx.fill();

  // Delicate lipid bilayer membrane rim
  const rimRgb = mixRgb(membraneTint, pulseTint, energy * 0.75);
  ctx.strokeStyle = rgbaStr(rimRgb, (dormant ? 0.24 : 0.38 + energy * 0.45) * depthAlpha);
  ctx.lineWidth = 0.85 + depth * 0.45;
  ctx.stroke();

  // Internal eccentric nucleus + crisp nucleolus pinpoint
  const nucX = x - somaRadius * 0.12;
  const nucY = y - somaRadius * 0.1;
  const nucR = somaRadius * 0.42;
  ctx.beginPath();
  ctx.arc(nucX, nucY, nucR, 0, Math.PI * 2);
  ctx.fillStyle = rgbaStr(
    mixRgb(membraneTint, BONE_RGB, 0.45 + energy * 0.45),
    (dormant ? 0.18 : 0.34 + energy * 0.48) * depthAlpha
  );
  ctx.fill();

  if (somaRadius > 4.2) {
    ctx.beginPath();
    ctx.arc(nucX - nucR * 0.18, nucY - nucR * 0.18, Math.max(0.85, somaRadius * 0.13), 0, Math.PI * 2);
    ctx.fillStyle = rgbaStr(BONE_RGB, (dormant ? 0.26 : 0.56 + energy * 0.4) * depthAlpha);
    ctx.fill();
  }
}

// ============================================================================
// 1. NeuronHubCanvas — Living Cortical Observatory Background for Second Brain Hub
// ============================================================================

export function NeuronHubCanvas({
  active = true,
  mcpRunning = true,
  totalBrains = 0,
  totalSynapses = 0,
  className = "",
}: NeuronHubCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ mcpRunning, totalBrains, totalSynapses });
  propsRef.current = { mcpRunning, totalBrains, totalSynapses };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReducedMotion = reducedMotionQuery.matches;

    const neuronCount = Math.min(26, Math.max(15, 16 + Math.min(8, totalBrains * 2)));
    const connectivity = Math.min(1, 0.42 + Math.min(0.58, totalSynapses * 0.015));
    const cluster = createNeuronCluster(
      `folio-observatory-${neuronCount}`,
      neuronCount,
      connectivity,
      "high"
    );

    const pulses: ActionPotentialPulse[] = [];
    const rand = seedFromString("folio-hub-pulses");

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId: number | null = null;
    let isIntersecting = true;
    let lastTime = performance.now();

    const pointer = {
      tx: 0.5,
      ty: 0.5,
      x: 0.5,
      y: 0.5,
      inside: false,
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const spawnPulse = (fromNeuronIdx?: number) => {
      if (cluster.axons.length === 0 || pulses.length >= 16) return;
      let chosenAxon = -1;
      if (fromNeuronIdx !== undefined) {
        const candidates: number[] = [];
        cluster.axons.forEach((ax, idx) => {
          if (ax.fromIdx === fromNeuronIdx) candidates.push(idx);
        });
        if (candidates.length > 0) {
          chosenAxon = candidates[Math.floor(rand() * candidates.length)];
        }
      }
      if (chosenAxon < 0) {
        chosenAxon = Math.floor(rand() * cluster.axons.length);
      }
      const srcNeuron = cluster.neurons[cluster.axons[chosenAxon].fromIdx];
      srcNeuron.depolarization = Math.min(1, srcNeuron.depolarization + 0.65);

      pulses.push({
        axonIdx: chosenAxon,
        t: 0,
        speed: 0.34 + rand() * 0.28,
        intensity: 0.65 + rand() * 0.35,
      });
    };

    // Seed a couple initial action potentials
    if (!prefersReducedMotion && mcpRunning) {
      spawnPulse();
      spawnPulse();
    }

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now * 0.001;

      if (width <= 1 || height <= 1) resize();

      pointer.x += (pointer.tx - pointer.x) * 0.055;
      pointer.y += (pointer.ty - pointer.y) * 0.055;

      // 1. Deep Obsidian Void Background + Subtle Radial Cortical Vignette
      ctx.fillStyle = "#07080b";
      ctx.fillRect(0, 0, width, height);

      const bgGlow = ctx.createRadialGradient(
        width * (0.62 + (pointer.x - 0.5) * 0.08),
        height * (0.38 + (pointer.y - 0.5) * 0.08),
        20,
        width * 0.55,
        height * 0.45,
        Math.max(width, height) * 0.78
      );
      bgGlow.addColorStop(0, "rgba(28, 31, 42, 0.36)");
      bgGlow.addColorStop(0.55, "rgba(13, 15, 22, 0.20)");
      bgGlow.addColorStop(1, "rgba(7, 8, 11, 0)");
      ctx.fillStyle = bgGlow;
      ctx.fillRect(0, 0, width, height);

      // 2. Update biological neuron world positions (drift + depth parallax + gentle pointer attraction)
      const parallaxX = (pointer.x - 0.5) * 34;
      const parallaxY = (pointer.y - 0.5) * 26;
      const ptrPxX = pointer.x * width;
      const ptrPxY = pointer.y * height;

      for (const n of cluster.neurons) {
        const driftX = prefersReducedMotion
          ? 0
          : Math.sin(tSec * 0.32 + n.driftPhaseX) * n.driftAmp;
        const driftY = prefersReducedMotion
          ? 0
          : Math.cos(tSec * 0.27 + n.driftPhaseY) * n.driftAmp * 0.85;

        let nx = n.baseX * width + driftX - parallaxX * (n.depth - 0.45);
        let ny = n.baseY * height + driftY - parallaxY * (n.depth - 0.45);

        if (pointer.inside && !prefersReducedMotion) {
          const dx = ptrPxX - nx;
          const dy = ptrPxY - ny;
          const dist = Math.hypot(dx, dy);
          if (dist < 220 && dist > 1) {
            const pull = (1 - dist / 220) * 9 * n.depth;
            nx += (dx / dist) * pull;
            ny += (dy / dist) * pull;
            if (dist < 115 && propsRef.current.mcpRunning) {
              n.depolarization = Math.min(1, n.depolarization + dt * 0.55 * (1 - dist / 115));
            }
          }
        }

        n.x = nx;
        n.y = ny;
        n.depolarization = Math.max(0, n.depolarization - dt * 1.05);
      }

      // 3. Spontaneously fire cortical action potentials
      const liveMcp = propsRef.current.mcpRunning;
      const fireRate = liveMcp
        ? 0.95 + Math.min(1.6, propsRef.current.totalSynapses * 0.03)
        : 0.18;

      if (!prefersReducedMotion && rand() < dt * fireRate) {
        spawnPulse();
      }

      // 4. Draw Curved Bezier Axon Filaments & Synaptic Bouton Varicosities
      for (let i = 0; i < cluster.axons.length; i++) {
        const ax = cluster.axons[i];
        const nFrom = cluster.neurons[ax.fromIdx];
        const nTo = cluster.neurons[ax.toIdx];
        const avgDepth = (nFrom.depth + nTo.depth) * 0.5;
        const cp = getAxonControlPoints(nFrom, nTo, ax.bendFactor);

        const activeGlow = Math.max(nFrom.depolarization, nTo.depolarization) * 0.35;
        const filamentRgb = mixRgb(SLATE_TISSUE_RGB, CHAMPAGNE_RGB, 0.18 + activeGlow);

        ctx.beginPath();
        ctx.moveTo(cp.x0, cp.y0);
        ctx.bezierCurveTo(cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3);
        ctx.strokeStyle = rgbaStr(filamentRgb, (0.09 + avgDepth * 0.14) + activeGlow * 0.16);
        ctx.lineWidth = 0.65 + avgDepth * 0.55;
        ctx.stroke();

        // Tiny anatomical synaptic bouton swellings along axon
        for (const bt of ax.boutons) {
          const pt = evalCubicBezier(
            cp.x0,
            cp.y0,
            cp.cx1,
            cp.cy1,
            cp.cx2,
            cp.cy2,
            cp.x3,
            cp.y3,
            bt
          );
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 0.9 + avgDepth * 0.55, 0, Math.PI * 2);
          ctx.fillStyle = rgbaStr(filamentRgb, 0.16 + avgDepth * 0.15);
          ctx.fill();
        }
      }

      // 5. Advance & Draw Travelling Action-Potential Pulses
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i];
        p.t += p.speed * dt;
        const ax = cluster.axons[p.axonIdx];
        if (!ax) {
          pulses.splice(i, 1);
          continue;
        }
        if (p.t >= 1) {
          const targetNeuron = cluster.neurons[ax.toIdx];
          targetNeuron.depolarization = Math.min(1, targetNeuron.depolarization + 0.82);
          // Probabilistic synaptic cascade
          if (liveMcp && rand() < 0.38) {
            spawnPulse(ax.toIdx);
          }
          pulses.splice(i, 1);
          continue;
        }

        const nFrom = cluster.neurons[ax.fromIdx];
        const nTo = cluster.neurons[ax.toIdx];
        const cp = getAxonControlPoints(nFrom, nTo, ax.bendFactor);
        const envelope = Math.sin(p.t * Math.PI);

        // Tapered saltatory comet trail along Bezier curve
        const tailSteps = 8;
        const tailSpan = 0.15;
        for (let s = 0; s < tailSteps; s++) {
          const tA = Math.max(0, p.t - (s / tailSteps) * tailSpan);
          const tB = Math.max(0, p.t - ((s + 1) / tailSteps) * tailSpan);
          if (tA === tB) continue;
          const ptA = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, tA);
          const ptB = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, tB);
          const falloff = 1 - s / tailSteps;
          ctx.beginPath();
          ctx.moveTo(ptA.x, ptA.y);
          ctx.lineTo(ptB.x, ptB.y);
          ctx.strokeStyle = rgbaStr(CHAMPAGNE_RGB, falloff * falloff * 0.68 * envelope * p.intensity);
          ctx.lineWidth = 0.8 + falloff * 1.45;
          ctx.lineCap = "round";
          ctx.stroke();
        }

        // Crisp bioluminescent pulse head
        const head = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, p.t);
        const headGlow = ctx.createRadialGradient(head.x, head.y, 0.5, head.x, head.y, 7.5);
        headGlow.addColorStop(0, rgbaStr(BONE_RGB, 0.88 * envelope * p.intensity));
        headGlow.addColorStop(0.45, rgbaStr(CHAMPAGNE_RGB, 0.36 * envelope * p.intensity));
        headGlow.addColorStop(1, "rgba(230, 200, 148, 0)");
        ctx.fillStyle = headGlow;
        ctx.beginPath();
        ctx.arc(head.x, head.y, 7.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Draw Dendritic Arbors & Multi-Layered Organic Somata
      for (const n of cluster.neurons) {
        const depthAlpha = 0.26 + n.depth * 0.68;
        const dendriteRgb = mixRgb(SLATE_TISSUE_RGB, CHAMPAGNE_RGB, 0.14 + n.depolarization * 0.55);

        for (const seg of n.dendrites) {
          ctx.beginPath();
          ctx.moveTo(n.x + seg.sx, n.y + seg.sy);
          ctx.quadraticCurveTo(
            n.x + seg.cpx,
            n.y + seg.cpy,
            n.x + seg.ex,
            n.y + seg.ey
          );
          ctx.strokeStyle = rgbaStr(
            dendriteRgb,
            seg.alpha * depthAlpha * (1 + n.depolarization * 0.65)
          );
          ctx.lineWidth = seg.width;
          ctx.lineCap = "round";
          ctx.stroke();
        }

        drawOrganicSoma(
          ctx,
          n,
          mixRgb(SLATE_TISSUE_RGB, CHAMPAGNE_RGB, 0.25),
          CHAMPAGNE_RGB,
          !liveMcp
        );
      }

      if (active && isIntersecting && !prefersReducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        rafId = null;
      }
    };

    const startOrStopLoop = () => {
      if (active && isIntersecting && !prefersReducedMotion && !document.hidden) {
        if (rafId === null) {
          lastTime = performance.now();
          rafId = window.requestAnimationFrame(renderFrame);
        }
      } else {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        // Always paint one crisp static frame when paused or reduced motion
        if (active && isIntersecting) {
          renderFrame(performance.now());
        }
      }
    };

    resize();
    renderFrame(performance.now());
    startOrStopLoop();

    const resizeObs = new ResizeObserver(() => {
      resize();
      renderFrame(performance.now());
    });
    resizeObs.observe(canvas);

    const intersectObs = new IntersectionObserver(
      (entries) => {
        isIntersecting = entries.some((e) => e.isIntersecting);
        startOrStopLoop();
      },
      { threshold: 0.02 }
    );
    intersectObs.observe(canvas);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const rx = (e.clientX - rect.left) / rect.width;
      const ry = (e.clientY - rect.top) / rect.height;
      pointer.inside = rx >= 0 && rx <= 1 && ry >= 0 && ry <= 1;
      if (pointer.inside) {
        pointer.tx = rx;
        pointer.ty = ry;
      }
    };

    const onPointerLeave = () => {
      pointer.inside = false;
      pointer.tx = 0.5;
      pointer.ty = 0.5;
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      startOrStopLoop();
    };

    const onVisibilityChange = () => {
      startOrStopLoop();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("blur", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    reducedMotionQuery.addEventListener("change", onMotionChange);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      intersectObs.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("blur", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      reducedMotionQuery.removeEventListener("change", onMotionChange);
    };
  }, [active, totalBrains]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`sb-neuron-hub-canvas ${className}`.trim()}
    />
  );
}

// ============================================================================
// 2. BrainCellPreviewCanvas — Deterministic Seeded Neural Cluster per Brain Card
// ============================================================================

export function BrainCellPreviewCanvas({
  seed,
  accentColor,
  aiEnabled,
  nodeCount,
  linkCount,
  active = true,
}: BrainCellPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const prefersReducedMotion = reducedMotionQuery.matches;

    // Reflect nodeCount & linkCount organically in cell density and synaptic filaments
    const derivedCellCount =
      nodeCount <= 0
        ? 4
        : Math.min(13, 4 + Math.round(Math.sqrt(nodeCount) * 1.55));

    const connectivityRatio =
      nodeCount <= 0 && linkCount <= 0
        ? 0.15
        : Math.min(1, 0.28 + Math.min(0.72, linkCount / Math.max(3, nodeCount * 1.8)));

    const cluster = createNeuronCluster(
      `${seed}:${derivedCellCount}:${Math.min(40, linkCount)}`,
      derivedCellCount,
      connectivityRatio,
      "compact"
    );

    // Harmonize card accentColor with biological cortical champagne/slate (never saturated neon)
    const rawAccent = parseHexToRgb(accentColor || "#e6c894", CHAMPAGNE_RGB);
    const activePulseTint = mixRgb(rawAccent, CHAMPAGNE_RGB, 0.32);
    const activeMembraneTint = mixRgb(SLATE_TISSUE_RGB, activePulseTint, 0.42);

    const rand = seedFromString(`${seed}-preview-pulse`);
    const pulses: ActionPotentialPulse[] = [];

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId: number | null = null;
    let isIntersecting = true;
    let lastTime = performance.now();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const spawnPreviewPulse = () => {
      if (!aiEnabled || cluster.axons.length === 0 || pulses.length >= 4) return;
      const axonIdx = Math.floor(rand() * cluster.axons.length);
      const src = cluster.neurons[cluster.axons[axonIdx].fromIdx];
      src.depolarization = Math.min(1, src.depolarization + 0.65);
      pulses.push({
        axonIdx,
        t: 0,
        speed: 0.42 + rand() * 0.25,
        intensity: 0.78,
      });
    };

    if (aiEnabled && !prefersReducedMotion && cluster.axons.length > 0) {
      spawnPreviewPulse();
    }

    const draw = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now * 0.001;

      if (width <= 1 || height <= 1) resize();

      // Card specimen slide background
      ctx.fillStyle = aiEnabled ? "#080a0f" : "#090a0d";
      ctx.fillRect(0, 0, width, height);

      const vignette = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        8,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      vignette.addColorStop(
        0,
        aiEnabled
          ? rgbaStr(mixRgb({ r: 18, g: 21, b: 30 }, activePulseTint, 0.14), 0.48)
          : "rgba(18, 20, 26, 0.28)"
      );
      vignette.addColorStop(1, "rgba(8, 10, 15, 0)");
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);

      // Update positions
      const motionScale = aiEnabled && !prefersReducedMotion ? 1 : 0;
      for (const n of cluster.neurons) {
        n.x =
          n.baseX * width +
          Math.sin(tSec * 0.55 + n.driftPhaseX) * n.driftAmp * motionScale;
        n.y =
          n.baseY * height +
          Math.cos(tSec * 0.48 + n.driftPhaseY) * n.driftAmp * motionScale;
        n.depolarization = aiEnabled
          ? Math.max(0, n.depolarization - dt * 1.15)
          : 0;
      }

      if (aiEnabled && !prefersReducedMotion && rand() < dt * (0.65 + connectivityRatio * 0.85)) {
        spawnPreviewPulse();
      }

      // Draw axons
      const filamentBase = aiEnabled ? activeMembraneTint : DORMANT_SLATE_RGB;
      for (const ax of cluster.axons) {
        const nFrom = cluster.neurons[ax.fromIdx];
        const nTo = cluster.neurons[ax.toIdx];
        const cp = getAxonControlPoints(nFrom, nTo, ax.bendFactor);
        ctx.beginPath();
        ctx.moveTo(cp.x0, cp.y0);
        ctx.bezierCurveTo(cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3);
        ctx.strokeStyle = rgbaStr(
          filamentBase,
          aiEnabled ? 0.22 + (nFrom.depth + nTo.depth) * 0.08 : 0.11
        );
        ctx.lineWidth = aiEnabled ? 0.85 : 0.65;
        ctx.stroke();
      }

      // Draw synaptic pulses when AI access is ON
      if (aiEnabled) {
        for (let i = pulses.length - 1; i >= 0; i--) {
          const p = pulses[i];
          p.t += p.speed * dt;
          const ax = cluster.axons[p.axonIdx];
          if (!ax || p.t >= 1) {
            if (ax) {
              cluster.neurons[ax.toIdx].depolarization = Math.min(
                1,
                cluster.neurons[ax.toIdx].depolarization + 0.78
              );
            }
            pulses.splice(i, 1);
            continue;
          }

          const nFrom = cluster.neurons[ax.fromIdx];
          const nTo = cluster.neurons[ax.toIdx];
          const cp = getAxonControlPoints(nFrom, nTo, ax.bendFactor);
          const env = Math.sin(p.t * Math.PI);

          for (let s = 0; s < 5; s++) {
            const tA = Math.max(0, p.t - s * 0.028);
            const tB = Math.max(0, p.t - (s + 1) * 0.028);
            if (tA === tB) continue;
            const ptA = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, tA);
            const ptB = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, tB);
            const falloff = 1 - s / 5;
            ctx.beginPath();
            ctx.moveTo(ptA.x, ptA.y);
            ctx.lineTo(ptB.x, ptB.y);
            ctx.strokeStyle = rgbaStr(activePulseTint, falloff * 0.65 * env);
            ctx.lineWidth = 0.8 + falloff * 1.1;
            ctx.stroke();
          }

          const head = evalCubicBezier(cp.x0, cp.y0, cp.cx1, cp.cy1, cp.cx2, cp.cy2, cp.x3, cp.y3, p.t);
          ctx.beginPath();
          ctx.arc(head.x, head.y, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = rgbaStr(BONE_RGB, 0.88 * env);
          ctx.fill();
        }
      }

      // Draw dendrites & somata
      for (const n of cluster.neurons) {
        const dTint = aiEnabled ? activeMembraneTint : DORMANT_SLATE_RGB;
        for (const seg of n.dendrites) {
          ctx.beginPath();
          ctx.moveTo(n.x + seg.sx, n.y + seg.sy);
          ctx.quadraticCurveTo(
            n.x + seg.cpx,
            n.y + seg.cpy,
            n.x + seg.ex,
            n.y + seg.ey
          );
          ctx.strokeStyle = rgbaStr(
            dTint,
            seg.alpha * (aiEnabled ? 0.85 : 0.42)
          );
          ctx.lineWidth = seg.width;
          ctx.stroke();
        }

        drawOrganicSoma(
          ctx,
          n,
          aiEnabled ? activeMembraneTint : DORMANT_SLATE_RGB,
          activePulseTint,
          !aiEnabled
        );
      }

      if (active && aiEnabled && isIntersecting && !prefersReducedMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(draw);
      } else {
        rafId = null;
      }
    };

    const syncLoop = () => {
      if (active && aiEnabled && isIntersecting && !prefersReducedMotion && !document.hidden) {
        if (rafId === null) {
          lastTime = performance.now();
          rafId = window.requestAnimationFrame(draw);
        }
      } else {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        draw(performance.now());
      }
    };

    resize();
    draw(performance.now());
    syncLoop();

    const resizeObs = new ResizeObserver(() => {
      resize();
      draw(performance.now());
    });
    resizeObs.observe(canvas);

    const intersectObs = new IntersectionObserver(
      (entries) => {
        isIntersecting = entries.some((e) => e.isIntersecting);
        syncLoop();
      },
      { threshold: 0.05 }
    );
    intersectObs.observe(canvas);

    const onVisibility = () => syncLoop();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      intersectObs.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [seed, accentColor, aiEnabled, nodeCount, linkCount, active]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="sb-brain-cell-preview-canvas"
      data-ai-enabled={aiEnabled ? "true" : "false"}
    />
  );
}
