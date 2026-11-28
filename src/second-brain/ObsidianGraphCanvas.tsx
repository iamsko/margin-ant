import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FilePlus2,
  FileText,
  Link2,
  Maximize2,
  Minus,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from "lucide-react";
import {
  deriveObsidianGraph,
  ForceSimulationEngine,
  GRAPH_PALETTE,
  type DerivedGraphData,
  type SimNode,
} from "./forceSimulation";
import type {
  BrainLink,
  BrainNode,
  ObsidianGraphSettings,
} from "./types";
import "./graph.css";

export interface ObsidianGraphHandle {
  fitToView: () => void;
  resetZoom: () => void;
  startTimelapse: () => void;
  stopTimelapse: () => void;
}

export interface ObsidianGraphCanvasProps {
  nodes: BrainNode[];
  links: BrainLink[];
  settings: ObsidianGraphSettings;
  selectedNodeId: string | null;
  accentColor?: string;
  isAnimating?: boolean;
  onAnimatingChange?: (animating: boolean) => void;
  onSelectNode: (nodeId: string | null) => void;
  onOpenNodeEditor: (nodeId: string) => void;
  onCreateNodeFromPhantom: (title: string) => void;
  onConnectNodes: (sourceNodeId: string, targetNodeId: string) => void;
  onPinNodePosition?: (nodeId: string, x: number | null, y: number | null) => void;
  onDeleteNode?: (nodeId: string) => void;
}

interface ContextMenuState {
  nodeId: string;
  rawNodeId: string | null;
  phantomTitle: string | null;
  kind: SimNode["kind"];
  label: string;
  isPinned: boolean;
  worldX: number;
  worldY: number;
  clientX: number;
  clientY: number;
}

interface CameraState {
  panX: number;
  panY: number;
  zoom: number;
  targetPanX: number;
  targetPanY: number;
  targetZoom: number;
  animatingCamera: boolean;
}

interface LinkDraftState {
  sourceSimId: string;
  sourceRawId: string;
  sourceLabel: string;
  cursorWorldX: number;
  cursorWorldY: number;
  hoverTargetSimId: string | null;
  hoverTargetRawId: string | null;
  viaClickPick: boolean;
}

interface ScreenBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } {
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
  return { r: 230, g: 200, b: 148 };
}

function rgbaFromHex(hex: string, alpha: number): string {
  const { r, g, b } = parseHexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

export const ObsidianGraphCanvas = forwardRef<
  ObsidianGraphHandle,
  ObsidianGraphCanvasProps
>(function ObsidianGraphCanvas(
  {
    nodes,
    links,
    settings,
    selectedNodeId,
    accentColor = GRAPH_PALETTE.defaultAccent,
    isAnimating = false,
    onAnimatingChange,
    onSelectNode,
    onOpenNodeEditor,
    onCreateNodeFromPhantom,
    onConnectNodes,
    onPinNodePosition,
    onDeleteNode,
  },
  ref
) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const engineRef = useRef<ForceSimulationEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new ForceSimulationEngine(settings);
  }

  const [cursorKind, setCursorKind] = useState<
    "grab" | "grabbing" | "pointer" | "crosshair"
  >("grab");
  const [connectMode, setConnectMode] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [activeWireBanner, setActiveWireBanner] = useState<{
    sourceLabel: string;
  } | null>(null);
  const [timelapseHud, setTimelapseHud] = useState<{
    running: boolean;
    shown: number;
    total: number;
  }>({ running: false, shown: 0, total: 0 });

  // Derive filtered Obsidian graph nodes, virtual nodes, color groups & adjacency
  const derived: DerivedGraphData = useMemo(
    () =>
      deriveObsidianGraph({
        nodes,
        links,
        settings,
        selectedNodeId,
      }),
    [nodes, links, settings, selectedNodeId]
  );

  // Refs read inside 60fps RAF loop & pointer handlers without stale closures
  const derivedRef = useRef<DerivedGraphData>(derived);
  derivedRef.current = derived;

  const settingsRef = useRef<ObsidianGraphSettings>(settings);
  settingsRef.current = settings;

  const selectedIdRef = useRef<string | null>(selectedNodeId);
  selectedIdRef.current = selectedNodeId;

  const accentRef = useRef<string>(accentColor || GRAPH_PALETTE.defaultAccent);
  accentRef.current = accentColor || GRAPH_PALETTE.defaultAccent;

  const connectModeRef = useRef<boolean>(connectMode);
  connectModeRef.current = connectMode;

  const callbacksRef = useRef({
    onAnimatingChange,
    onSelectNode,
    onOpenNodeEditor,
    onCreateNodeFromPhantom,
    onConnectNodes,
    onPinNodePosition,
    onDeleteNode,
  });
  callbacksRef.current = {
    onAnimatingChange,
    onSelectNode,
    onOpenNodeEditor,
    onCreateNodeFromPhantom,
    onConnectNodes,
    onPinNodePosition,
    onDeleteNode,
  };

  // Viewport & Camera state
  const viewportRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 800,
    height: 600,
    dpr: 1,
  });

  const cameraRef = useRef<CameraState>({
    panX: 0,
    panY: 0,
    zoom: 1,
    targetPanX: 0,
    targetPanY: 0,
    targetZoom: 1,
    animatingCamera: false,
  });

  // Hover & Spotlight smooth interpolation state
  const hoveredIdRef = useRef<string | null>(null);
  const pinnedVirtualFocusRef = useRef<string | null>(null);
  const spotlightBlendRef = useRef<number>(0);
  const nodeHighlightWeightsRef = useRef<Map<string, number>>(new Map());

  // Linking draft wire state
  const linkDraftRef = useRef<LinkDraftState | null>(null);

  // Timelapse state
  const timelapseRef = useRef<{
    active: boolean;
    orderedIds: string[];
    revealedSet: Set<string>;
    nextIndex: number;
    stepAccumMs: number;
    stepIntervalMs: number;
  }>({
    active: false,
    orderedIds: [],
    revealedSet: new Set(),
    nextIndex: 0,
    stepAccumMs: 0,
    stepIntervalMs: 120,
  });

  const wakeLoopRef = useRef<() => void>(() => {});
  const hasFittedInitiallyRef = useRef<boolean>(false);

  // Sync derived graph & settings into simulation engine
  useEffect(() => {
    const engine = engineRef.current!;
    engine.syncGraph(derived, settings);
    engine.updateSettings(settings);

    if (!hasFittedInitiallyRef.current && derived.nodes.length > 0) {
      hasFittedInitiallyRef.current = true;
      // Frame initial graph smoothly after layout pre-warm
      requestAnimationFrame(() => {
        fitToViewInternal(false);
      });
    }
    wakeLoopRef.current();
  }, [derived, settings]);

  // Helper: World <-> Screen coordinate transforms
  const screenToWorld = useCallback((sx: number, sy: number) => {
    const { width, height } = viewportRef.current;
    const cam = cameraRef.current;
    return {
      x: (sx - width * 0.5 - cam.panX) / cam.zoom,
      y: (sy - height * 0.5 - cam.panY) / cam.zoom,
    };
  }, []);

  const findHitNodeAtScreen = useCallback(
    (sx: number, sy: number, onlyNotes = false): SimNode | null => {
      const engine = engineRef.current;
      if (!engine) return null;
      const { x: wx, y: wy } = screenToWorld(sx, sy);
      const zoom = cameraRef.current.zoom;
      const simNodes = engine.getNodes();
      const tl = timelapseRef.current;

      // Hit-test front-to-back (higher degree / hovered checked with comfortable touch slop)
      let best: SimNode | null = null;
      let bestDist = Infinity;

      for (let i = simNodes.length - 1; i >= 0; i--) {
        const n = simNodes[i];
        if (onlyNotes && n.kind !== "note") continue;
        if (tl.active && !tl.revealedSet.has(n.id)) continue;

        const hitPaddingWorld = Math.max(5 / zoom, 2.5);
        const hitR = n.radius * n.spawnProgress + hitPaddingWorld;
        const dx = wx - n.x;
        const dy = wy - n.y;
        const dSq = dx * dx + dy * dy;
        if (dSq <= hitR * hitR) {
          const d = Math.sqrt(dSq);
          if (d < bestDist) {
            bestDist = d;
            best = n;
          }
        }
      }
      return best;
    },
    [screenToWorld]
  );

  // Camera controls
  const fitToViewInternal = useCallback((animate = true) => {
    const engine = engineRef.current;
    if (!engine) return;
    const simNodes = engine.getNodes();
    const { width, height } = viewportRef.current;
    if (simNodes.length === 0 || width <= 10 || height <= 10) {
      const cam = cameraRef.current;
      cam.targetPanX = 0;
      cam.targetPanY = 0;
      cam.targetZoom = 1;
      if (!animate) {
        cam.panX = 0;
        cam.panY = 0;
        cam.zoom = 1;
        cam.animatingCamera = false;
      } else {
        cam.animatingCamera = true;
      }
      wakeLoopRef.current();
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of simNodes) {
      if (n.x - n.radius < minX) minX = n.x - n.radius;
      if (n.x + n.radius > maxX) maxX = n.x + n.radius;
      if (n.y - n.radius < minY) minY = n.y - n.radius;
      if (n.y + n.radius > maxY) maxY = n.y + n.radius;
    }

    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(120, maxY - minY);
    const pad = 110;
    const fitZoom = clamp(
      Math.min(
        (width - pad * 2) / spanX,
        (height - pad * 2) / spanY
      ),
      0.24,
      1.85
    );
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;

    const cam = cameraRef.current;
    cam.targetZoom = fitZoom;
    cam.targetPanX = -cx * fitZoom;
    cam.targetPanY = -cy * fitZoom;

    if (!animate) {
      cam.zoom = cam.targetZoom;
      cam.panX = cam.targetPanX;
      cam.panY = cam.targetPanY;
      cam.animatingCamera = false;
    } else {
      cam.animatingCamera = true;
    }
    wakeLoopRef.current();
  }, []);

  const resetZoom = useCallback(() => {
    const cam = cameraRef.current;
    const engine = engineRef.current;
    const sel = selectedIdRef.current
      ? engine?.getNodeById(selectedIdRef.current)
      : undefined;

    cam.targetZoom = 1;
    cam.targetPanX = sel ? -sel.x : 0;
    cam.targetPanY = sel ? -sel.y : 0;
    cam.animatingCamera = true;
    wakeLoopRef.current();
  }, []);

  const zoomByFactor = useCallback((factor: number) => {
    const cam = cameraRef.current;
    const baseZ = cam.animatingCamera ? cam.targetZoom : cam.zoom;
    const nextZ = clamp(baseZ * factor, 0.14, 5.2);
    const ratio = nextZ / baseZ;
    const basePX = cam.animatingCamera ? cam.targetPanX : cam.panX;
    const basePY = cam.animatingCamera ? cam.targetPanY : cam.panY;

    cam.targetZoom = nextZ;
    cam.targetPanX = basePX * ratio;
    cam.targetPanY = basePY * ratio;
    cam.animatingCamera = true;
    wakeLoopRef.current();
  }, []);

  // Timelapse controls
  const stopTimelapseInternal = useCallback((notifyParent: boolean) => {
    const tl = timelapseRef.current;
    if (!tl.active && !timelapseHud.running) return;
    tl.active = false;
    tl.revealedSet.clear();
    engineRef.current?.setTimelapseVisibleIds(null);
    for (const n of engineRef.current?.getNodes() ?? []) {
      n.spawnProgress = 1;
    }
    setTimelapseHud({ running: false, shown: 0, total: 0 });
    if (notifyParent) {
      callbacksRef.current.onAnimatingChange?.(false);
    }
    wakeLoopRef.current();
  }, [timelapseHud.running]);

  const startTimelapseInternal = useCallback((notifyParent: boolean) => {
    const engine = engineRef.current;
    if (!engine) return;
    const simNodes = [...engine.getNodes()];
    if (simNodes.length === 0) {
      if (notifyParent) callbacksRef.current.onAnimatingChange?.(false);
      return;
    }

    // Sort chronologically by created_at (notes before virtual attachments/tags on ties)
    simNodes.sort((a, b) => {
      if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
      if (a.kind === "note" && b.kind !== "note") return -1;
      if (a.kind !== "note" && b.kind === "note") return 1;
      return a.label.localeCompare(b.label);
    });

    const orderedIds = simNodes.map((n) => n.id);
    const totalDurationMs = clamp(simNodes.length * 165, 2600, 7800);
    const stepIntervalMs = Math.max(28, totalDurationMs / Math.max(1, orderedIds.length));

    const revealed = new Set<string>();
    const firstId = orderedIds[0];
    revealed.add(firstId);
    engine.triggerNodeBloom(firstId);
    engine.setTimelapseVisibleIds(revealed);
    engine.reheat(0.62);

    timelapseRef.current = {
      active: true,
      orderedIds,
      revealedSet: revealed,
      nextIndex: 1,
      stepAccumMs: 0,
      stepIntervalMs,
    };

    setTimelapseHud({ running: true, shown: 1, total: orderedIds.length });
    if (notifyParent) {
      callbacksRef.current.onAnimatingChange?.(true);
    }
    wakeLoopRef.current();
  }, []);

  // Sync external `isAnimating` prop changes
  useEffect(() => {
    if (isAnimating && !timelapseRef.current.active) {
      startTimelapseInternal(false);
    } else if (!isAnimating && timelapseRef.current.active) {
      stopTimelapseInternal(false);
    }
  }, [isAnimating, startTimelapseInternal, stopTimelapseInternal]);

  useImperativeHandle(
    ref,
    () => ({
      fitToView: () => fitToViewInternal(true),
      resetZoom,
      startTimelapse: () => startTimelapseInternal(true),
      stopTimelapse: () => stopTimelapseInternal(true),
    }),
    [fitToViewInternal, resetZoom, startTimelapseInternal, stopTimelapseInternal]
  );

  // Cancel active link draft or context menu on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (linkDraftRef.current) {
          linkDraftRef.current = null;
          setActiveWireBanner(null);
          wakeLoopRef.current();
        }
        if (connectModeRef.current) {
          setConnectMode(false);
        }
        setContextMenu(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Close context menu when clicking outside
  useEffect(() => {
    if (!contextMenu) return;
    const onWindowPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".sb-graph-context-menu")) return;
      setContextMenu(null);
    };
    window.addEventListener("pointerdown", onWindowPointerDown);
    return () => window.removeEventListener("pointerdown", onWindowPointerDown);
  }, [contextMenu]);

  // Main Canvas 2D Render + Physics + Pointer Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let rafId: number | null = null;
    let lastNow = performance.now();

    const resizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      viewportRef.current = { width, height, dpr };
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };

    const drawFrame = (now: number) => {
      const dtMs = Math.min(48, Math.max(1, now - lastNow));
      lastNow = now;
      const dtSec = dtMs / 1000;

      const engine = engineRef.current!;
      const { width, height, dpr } = viewportRef.current;
      const cam = cameraRef.current;
      const currSettings = settingsRef.current;
      const currDerived = derivedRef.current;
      const accent = accentRef.current;
      const selectedId = selectedIdRef.current;

      let keepAnimating = false;

      // 1. Advance Timelapse Reveal if active
      const tl = timelapseRef.current;
      if (tl.active) {
        keepAnimating = true;
        tl.stepAccumMs += dtMs;
        let revealedAny = false;
        while (
          tl.stepAccumMs >= tl.stepIntervalMs &&
          tl.nextIndex < tl.orderedIds.length
        ) {
          tl.stepAccumMs -= tl.stepIntervalMs;
          const nextId = tl.orderedIds[tl.nextIndex++];
          tl.revealedSet.add(nextId);
          engine.triggerNodeBloom(nextId);
          revealedAny = true;
        }
        if (revealedAny) {
          engine.setTimelapseVisibleIds(tl.revealedSet);
          engine.reheat(0.42);
          setTimelapseHud({
            running: true,
            shown: tl.revealedSet.size,
            total: tl.orderedIds.length,
          });
        }
        if (tl.nextIndex >= tl.orderedIds.length) {
          // Wait briefly for last bloom to settle before finishing timelapse
          if (tl.stepAccumMs > 650) {
            tl.active = false;
            engine.setTimelapseVisibleIds(null);
            setTimelapseHud({ running: false, shown: 0, total: 0 });
            callbacksRef.current.onAnimatingChange?.(false);
          }
        }
      }

      // 2. Smooth Camera Interpolation
      if (cam.animatingCamera) {
        const lerpT = 1 - Math.exp(-12 * dtSec);
        cam.zoom += (cam.targetZoom - cam.zoom) * lerpT;
        cam.panX += (cam.targetPanX - cam.panX) * lerpT;
        cam.panY += (cam.targetPanY - cam.panY) * lerpT;

        if (
          Math.abs(cam.targetZoom - cam.zoom) < 0.0008 &&
          Math.abs(cam.targetPanX - cam.panX) < 0.35 &&
          Math.abs(cam.targetPanY - cam.panY) < 0.35
        ) {
          cam.zoom = cam.targetZoom;
          cam.panX = cam.targetPanX;
          cam.panY = cam.targetPanY;
          cam.animatingCamera = false;
        } else {
          keepAnimating = true;
        }
      }

      // 3. Step Force Physics
      if (engine.tick(dtMs / 16.667)) {
        keepAnimating = true;
      }

      // 4. Compute Smooth 1-Hop Neighborhood Spotlight Weights (~140ms transition)
      const activeFocusId = hoveredIdRef.current ?? pinnedVirtualFocusRef.current;
      const targetSpotlight = activeFocusId ? 1 : 0;
      const spotRate = 1 - Math.exp(-15 * dtSec);
      spotlightBlendRef.current +=
        (targetSpotlight - spotlightBlendRef.current) * spotRate;
      if (Math.abs(targetSpotlight - spotlightBlendRef.current) > 0.004) {
        keepAnimating = true;
      } else {
        spotlightBlendRef.current = targetSpotlight;
      }

      const spotMix = spotlightBlendRef.current;
      const focusNeighbors = activeFocusId
        ? currDerived.adjacency.get(activeFocusId)
        : undefined;
      const weights = nodeHighlightWeightsRef.current;
      const simNodes = engine.getNodes();
      const simLinks = engine.getLinks();

      for (let i = 0; i < simNodes.length; i++) {
        const n = simNodes[i];
        const isNeighborOrSelf =
          activeFocusId !== null &&
          (n.id === activeFocusId || Boolean(focusNeighbors?.has(n.id)));
        const targetW = isNeighborOrSelf ? 1 : 0;
        const prevW = weights.get(n.id) ?? 0;
        const nextW = prevW + (targetW - prevW) * spotRate;
        if (Math.abs(targetW - nextW) > 0.004) {
          keepAnimating = true;
          weights.set(n.id, nextW);
        } else {
          weights.set(n.id, targetW);
        }
      }

      if (linkDraftRef.current) {
        keepAnimating = true;
      }

      // ======================================================================
      // Painting (Screen Space Background + Subtle Micro-Grid)
      // ======================================================================
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = GRAPH_PALETTE.bg;
      ctx.fillRect(0, 0, width, height);

      // Subtle architectural vignette
      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.15,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      vig.addColorStop(0, "rgba(20, 24, 35, 0.24)");
      vig.addColorStop(1, "rgba(6, 7, 10, 0.42)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);

      // Adaptive world-space micro-dot reticle (fades cleanly across zoom octaves)
      let gridWorldStep = 48;
      while (gridWorldStep * cam.zoom < 26) gridWorldStep *= 2;
      while (gridWorldStep * cam.zoom > 92) gridWorldStep *= 0.5;
      const screenStep = gridWorldStep * cam.zoom;
      const originSX = width * 0.5 + cam.panX;
      const originSY = height * 0.5 + cam.panY;
      const startGX = ((originSX % screenStep) + screenStep) % screenStep;
      const startGY = ((originSY % screenStep) + screenStep) % screenStep;

      ctx.fillStyle = "rgba(255, 255, 255, 0.036)";
      for (let gx = startGX; gx < width; gx += screenStep) {
        for (let gy = startGY; gy < height; gy += screenStep) {
          ctx.fillRect(gx - 0.5, gy - 0.5, 1.15, 1.15);
        }
      }

      const toScreenX = (wx: number) => width * 0.5 + cam.panX + wx * cam.zoom;
      const toScreenY = (wy: number) => height * 0.5 + cam.panY + wy * cam.zoom;

      // ======================================================================
      // 5. Render Graph Edges & Directional Arrows
      // ======================================================================
      const lineMult = clamp(currSettings.linkThicknessMultiplier || 1, 0.3, 3.2);
      const baseLineWidth = 1.05 * lineMult * Math.pow(cam.zoom, 0.25);

      for (let i = 0; i < simLinks.length; i++) {
        const lnk = simLinks[i];
        if (
          tl.active &&
          (!tl.revealedSet.has(lnk.sourceId) || !tl.revealedSet.has(lnk.targetId))
        ) {
          continue;
        }

        const src = engine.getNodeById(lnk.sourceId);
        const tgt = engine.getNodeById(lnk.targetId);
        if (!src || !tgt) continue;

        const sx = toScreenX(src.x);
        const sy = toScreenY(src.y);
        const tx = toScreenX(tgt.x);
        const ty = toScreenY(tgt.y);

        // Quick frustum cull
        if (
          (sx < -60 && tx < -60) ||
          (sx > width + 60 && tx > width + 60) ||
          (sy < -60 && ty < -60) ||
          (sy > height + 60 && ty > height + 60)
        ) {
          continue;
        }

        const isIncidentFocus =
          activeFocusId !== null &&
          (lnk.sourceId === activeFocusId || lnk.targetId === activeFocusId);

        const bloomFactor = Math.min(src.spawnProgress, tgt.spawnProgress);
        const baseAlpha = lnk.kind === "phantom" ? 0.14 : 0.21;
        const dimmedAlpha = baseAlpha * (1 - spotMix * 0.68);
        const edgeAlpha =
          (isIncidentFocus
            ? dimmedAlpha + (0.86 - dimmedAlpha) * spotMix
            : dimmedAlpha) * bloomFactor;

        const strokeWidth = isIncidentFocus
          ? baseLineWidth * (1 + 0.52 * spotMix)
          : baseLineWidth;

        ctx.beginPath();
        if (lnk.kind === "phantom" && !isIncidentFocus) {
          ctx.setLineDash([3.5, 3.5]);
        } else {
          ctx.setLineDash([]);
        }
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = isIncidentFocus
          ? rgbaFromHex(accent, edgeAlpha)
          : `rgba(180, 188, 204, ${edgeAlpha.toFixed(3)})`;
        ctx.lineWidth = strokeWidth;
        ctx.stroke();
        ctx.setLineDash([]);

        // Directional Arrowhead anchored cleanly at target node perimeter
        if (currSettings.showArrows && bloomFactor > 0.5) {
          const dx = tx - sx;
          const dy = ty - sy;
          const screenLen = Math.hypot(dx, dy);
          const tgtScreenR = tgt.radius * tgt.spawnProgress * cam.zoom;
          const srcScreenR = src.radius * src.spawnProgress * cam.zoom;

          if (screenLen > tgtScreenR + srcScreenR + 10) {
            const ux = dx / screenLen;
            const uy = dy / screenLen;
            const tipX = tx - ux * (tgtScreenR + 1.5);
            const tipY = ty - uy * (tgtScreenR + 1.5);
            const arrowLen = clamp(5.6 * Math.sqrt(lineMult) * Math.pow(cam.zoom, 0.2), 4.5, 10.5);
            const arrowHalfW = arrowLen * 0.46;

            const backX = tipX - ux * arrowLen;
            const backY = tipY - uy * arrowLen;
            const perpX = -uy * arrowHalfW;
            const perpY = ux * arrowHalfW;

            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(backX + perpX, backY + perpY);
            ctx.lineTo(backX - perpX, backY - perpY);
            ctx.closePath();
            ctx.fillStyle = isIncidentFocus
              ? rgbaFromHex(accent, Math.min(1, edgeAlpha + 0.1))
              : `rgba(192, 199, 214, ${Math.min(0.95, edgeAlpha * 1.35).toFixed(3)})`;
            ctx.fill();
          }
        }
      }

      // ======================================================================
      // 6. Live Manual Node-to-Node Synaptic Preview Wire
      // ======================================================================
      const draft = linkDraftRef.current;
      if (draft) {
        const srcNode = engine.getNodeById(draft.sourceSimId);
        if (srcNode) {
          const sx = toScreenX(srcNode.x);
          const sy = toScreenY(srcNode.y);
          const tgtNode = draft.hoverTargetSimId
            ? engine.getNodeById(draft.hoverTargetSimId)
            : undefined;
          const ex = tgtNode ? toScreenX(tgtNode.x) : toScreenX(draft.cursorWorldX);
          const ey = tgtNode ? toScreenY(tgtNode.y) : toScreenY(draft.cursorWorldY);

          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([5, 4]);
          ctx.lineDashOffset = -(now * 0.035) % 18;
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.strokeStyle = rgbaFromHex(accent, 0.92);
          ctx.lineWidth = 1.75;
          ctx.stroke();
          ctx.restore();

          // Magnetic snap ring around hovered target note
          if (tgtNode) {
            const tr = tgtNode.radius * cam.zoom + 6;
            ctx.beginPath();
            ctx.arc(ex, ey, tr, 0, Math.PI * 2);
            ctx.strokeStyle = rgbaFromHex(accent, 0.85);
            ctx.lineWidth = 1.6;
            ctx.stroke();
          } else {
            ctx.beginPath();
            ctx.arc(ex, ey, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = rgbaFromHex(accent, 0.9);
            ctx.fill();
          }
        }
      }

      // ======================================================================
      // 7. Render Graph Nodes (Notes, Phantoms, #Tags, Attachments)
      // ======================================================================
      interface LabelCandidate {
        node: SimNode;
        sx: number;
        sy: number;
        screenR: number;
        alpha: number;
        priority: number;
        forceShow: boolean;
      }
      const labelCandidates: LabelCandidate[] = [];

      for (let i = 0; i < simNodes.length; i++) {
        const n = simNodes[i];
        if (tl.active && !tl.revealedSet.has(n.id)) continue;

        const sx = toScreenX(n.x);
        const sy = toScreenY(n.y);
        // Elastic spring overshoot during bloom
        const p = n.spawnProgress;
        const springScale =
          p >= 1 ? 1 : 1 - Math.pow(1 - p, 3) * Math.cos(p * Math.PI * 1.35);
        const screenR = Math.max(2.1, n.radius * springScale * cam.zoom);

        if (
          sx + screenR < -80 ||
          sx - screenR > width + 80 ||
          sy + screenR < -80 ||
          sy - screenR > height + 80
        ) {
          continue;
        }

        const w = weights.get(n.id) ?? 0;
        const isDirectFocus = n.id === activeFocusId;
        const isSelected = n.rawNodeId !== null && n.rawNodeId === selectedId;

        // Exact Obsidian non-neighbor opacity dim (~0.14 when another node is hovered)
        const baseNodeAlpha = n.kind === "phantom" ? 0.62 : 0.96;
        const dimmedNodeAlpha = 0.14;
        const nodeAlpha =
          spotMix > 0.001
            ? baseNodeAlpha * (1 - spotMix) +
              (dimmedNodeAlpha + (1 - dimmedNodeAlpha) * w) * spotMix
            : baseNodeAlpha;

        const drawColor =
          isDirectFocus || isSelected ? accent : n.color;

        // Outer spotlight / selection halo
        if (isDirectFocus || isSelected || (p < 0.95 && tl.active)) {
          const haloR = screenR + (isDirectFocus ? 5.5 : 4.2);
          ctx.beginPath();
          ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
          ctx.fillStyle = rgbaFromHex(
            accent,
            isDirectFocus ? 0.18 : isSelected ? 0.14 : (1 - p) * 0.28
          );
          ctx.fill();

          ctx.beginPath();
          ctx.arc(sx, sy, screenR + 2.8, 0, Math.PI * 2);
          ctx.strokeStyle = rgbaFromHex(
            accent,
            isDirectFocus ? 0.65 : isSelected ? 0.55 : (1 - p) * 0.45
          );
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        // Node body by kind
        if (n.kind === "phantom") {
          ctx.beginPath();
          ctx.arc(sx, sy, screenR, 0, Math.PI * 2);
          ctx.fillStyle = rgbaFromHex(drawColor, nodeAlpha * 0.24);
          ctx.fill();
          ctx.strokeStyle = isDirectFocus
            ? rgbaFromHex(accent, nodeAlpha * 0.92)
            : `rgba(142, 151, 168, ${(nodeAlpha * 0.78).toFixed(3)})`;
          ctx.lineWidth = Math.max(1.15, 1.25 * Math.pow(cam.zoom, 0.18));
          ctx.setLineDash([2.4, 2.2]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, screenR, 0, Math.PI * 2);
          ctx.fillStyle = rgbaFromHex(drawColor, nodeAlpha);
          ctx.fill();

          // Subtle crisp outer rim
          ctx.strokeStyle = `rgba(255, 255, 255, ${(nodeAlpha * 0.18).toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.stroke();

          // Subtle inner indicator for pinned notes
          if (n.isPinned && screenR >= 4.2) {
            ctx.beginPath();
            ctx.arc(sx, sy, Math.max(1.3, screenR * 0.28), 0, Math.PI * 2);
            ctx.fillStyle = `rgba(11, 13, 18, ${(nodeAlpha * 0.78).toFixed(3)})`;
            ctx.fill();
          }
        }

        // Compute Zoom-based Text Fade Threshold + Spotlight Label Force
        const zoomFadeAlpha = clamp(
          (Math.log2(cam.zoom) - currSettings.textFadeThreshold) * 1.6 +
            Math.min(0.45, Math.sqrt(n.degree) * 0.08),
          0,
          1
        );

        const forceShow = isDirectFocus || w > 0.35 || isSelected;
        let labelAlpha = forceShow
          ? Math.max(zoomFadeAlpha, isDirectFocus || isSelected ? 1 : w * 0.94)
          : zoomFadeAlpha * (1 - spotMix * 0.88);

        labelAlpha *= Math.min(1, p * 1.3);

        if (labelAlpha > 0.04) {
          const priority =
            (isDirectFocus ? 10000 : 0) +
            (isSelected ? 5000 : 0) +
            (w > 0.35 ? 2000 : 0) +
            n.degree * 10 +
            (n.kind === "note" ? 4 : 0);

          labelCandidates.push({
            node: n,
            sx,
            sy,
            screenR,
            alpha: labelAlpha,
            priority,
            forceShow,
          });
        }
      }

      // ======================================================================
      // 8. Crisp Anti-Overlap Typography Pass
      // ======================================================================
      labelCandidates.sort((a, b) => b.priority - a.priority);
      const placedBoxes: ScreenBox[] = [];

      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      for (let i = 0; i < labelCandidates.length; i++) {
        const cand = labelCandidates[i];
        const { node, sx, sy, screenR, alpha, forceShow } = cand;
        const isDirect = node.id === activeFocusId;
        const isSelected = node.rawNodeId !== null && node.rawNodeId === selectedId;

        const fontSize = clamp(
          (isDirect ? 12.5 : 11.2) + Math.min(2.2, Math.sqrt(node.degree) * 0.32),
          10.5,
          14
        );
        const fontWeight = isDirect || isSelected ? 600 : 450;
        ctx.font = `${fontWeight} ${fontSize.toFixed(1)}px "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif`;

        const text =
          node.label.length > 38 ? `${node.label.slice(0, 36)}…` : node.label;
        const metrics = ctx.measureText(text);
        const textW = metrics.width;
        const textH = fontSize * 1.25;
        const labelY = sy + screenR + 5.5;

        const box: ScreenBox = {
          x0: sx - textW * 0.5 - 5,
          y0: labelY - 2,
          x1: sx + textW * 0.5 + 5,
          y1: labelY + textH + 2,
        };

        if (!forceShow) {
          let overlaps = false;
          for (let b = 0; b < placedBoxes.length; b++) {
            const pb = placedBoxes[b];
            if (
              box.x0 < pb.x1 &&
              box.x1 > pb.x0 &&
              box.y0 < pb.y1 &&
              box.y1 > pb.y0
            ) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
        }
        placedBoxes.push(box);

        // Subtle dark obsidian pill halo behind focused/selected labels for crystal legibility
        if (forceShow || alpha > 0.55) {
          const bgAlpha = (forceShow ? 0.82 : 0.54) * alpha;
          const padX = 5.5;
          const padY = 2;
          const rx = sx - textW * 0.5 - padX;
          const ry = labelY - padY;
          const rw = textW + padX * 2;
          const rh = textH + padY * 1.5;

          ctx.beginPath();
          ctx.roundRect(rx, ry, rw, rh, 4);
          ctx.fillStyle = `rgba(11, 13, 18, ${bgAlpha.toFixed(3)})`;
          ctx.fill();
          if (isDirect) {
            ctx.strokeStyle = rgbaFromHex(accent, 0.35 * alpha);
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }

        const textColor =
          node.kind === "phantom" && !isDirect
            ? `rgba(154, 162, 178, ${(alpha * 0.88).toFixed(3)})`
            : node.kind === "tag" && !isDirect
              ? `rgba(168, 192, 146, ${(alpha * 0.94).toFixed(3)})`
              : isDirect
                ? `rgba(248, 246, 240, ${alpha.toFixed(3)})`
                : `rgba(235, 233, 226, ${(alpha * 0.94).toFixed(3)})`;

        ctx.fillStyle = textColor;
        ctx.fillText(text, sx, labelY);
      }

      if (keepAnimating) {
        rafId = window.requestAnimationFrame(drawFrame);
      } else {
        rafId = null;
      }
    };

    const wake = () => {
      if (rafId === null) {
        lastNow = performance.now();
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };
    wakeLoopRef.current = wake;

    resizeCanvas();
    wake();

    const resizeObs = new ResizeObserver(() => {
      resizeCanvas();
      wake();
    });
    resizeObs.observe(canvas);

    // Wheel Zoom anchored directly under pointer
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { width, height } = viewportRef.current;
      const cam = cameraRef.current;

      // Cancel smooth camera animation so wheel zoom feels instant and locked to cursor
      cam.animatingCamera = false;

      const delta = clamp(e.deltaY, -180, 180);
      const factor = Math.exp(-delta * 0.0016);
      const nextZoom = clamp(cam.zoom * factor, 0.14, 5.2);

      const worldX = (sx - width * 0.5 - cam.panX) / cam.zoom;
      const worldY = (sy - height * 0.5 - cam.panY) / cam.zoom;

      cam.zoom = nextZoom;
      cam.panX = sx - width * 0.5 - worldX * nextZoom;
      cam.panY = sy - height * 0.5 - worldY * nextZoom;
      cam.targetZoom = cam.zoom;
      cam.targetPanX = cam.panX;
      cam.targetPanY = cam.panY;

      wake();
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      canvas.removeEventListener("wheel", onWheel);
    };
  }, []);

  // ==========================================================================
  // Pointer Interactions: Pan, Elastic Node Drag, Shift/Tool Link Wire, Click & DblClick
  // ==========================================================================
  const gestureRef = useRef<{
    mode: "none" | "pan" | "drag-node" | "drag-link";
    pointerId: number;
    startSX: number;
    startSY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
    nodeSimId: string | null;
    dragGrabOffsetX: number;
    dragGrabOffsetY: number;
    lastClickTime: number;
    lastClickNodeId: string | null;
  }>({
    mode: "none",
    pointerId: -1,
    startSX: 0,
    startSY: 0,
    startPanX: 0,
    startPanY: 0,
    moved: false,
    nodeSimId: null,
    dragGrabOffsetX: 0,
    dragGrabOffsetY: 0,
    lastClickTime: 0,
    lastClickNodeId: null,
  });

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button === 2) return; // Handled by onContextMenu
      setContextMenu(null);

      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);

      // If we are in "click target to finish link" state (from Context Menu or click-in-Connect-Mode)
      const existingDraft = linkDraftRef.current;
      if (existingDraft && existingDraft.viaClickPick) {
        const hitNote = findHitNodeAtScreen(sx, sy, true);
        if (
          hitNote &&
          hitNote.rawNodeId &&
          hitNote.rawNodeId !== existingDraft.sourceRawId
        ) {
          callbacksRef.current.onConnectNodes(
            existingDraft.sourceRawId,
            hitNote.rawNodeId
          );
        }
        linkDraftRef.current = null;
        setActiveWireBanner(null);
        wakeLoopRef.current();
        return;
      }

      const hit = findHitNodeAtScreen(sx, sy, false);
      canvas.setPointerCapture(e.pointerId);
      cameraRef.current.animatingCamera = false;

      // Shift + Drag OR Connect Mode on a Note Node -> Start manual synaptic link wire
      if (hit && hit.kind === "note" && hit.rawNodeId && (e.shiftKey || connectModeRef.current)) {
        linkDraftRef.current = {
          sourceSimId: hit.id,
          sourceRawId: hit.rawNodeId,
          sourceLabel: hit.label,
          cursorWorldX: world.x,
          cursorWorldY: world.y,
          hoverTargetSimId: null,
          hoverTargetRawId: null,
          viaClickPick: false,
        };
        setActiveWireBanner({ sourceLabel: hit.label });
        gestureRef.current = {
          ...gestureRef.current,
          mode: "drag-link",
          pointerId: e.pointerId,
          startSX: sx,
          startSY: sy,
          moved: false,
          nodeSimId: hit.id,
        };
        setCursorKind("crosshair");
        wakeLoopRef.current();
        return;
      }

      // Elastic Node Drag
      if (hit) {
        const engine = engineRef.current!;
        const offsetX = hit.x - world.x;
        const offsetY = hit.y - world.y;
        engine.startDrag(hit.id, hit.x, hit.y);

        gestureRef.current = {
          ...gestureRef.current,
          mode: "drag-node",
          pointerId: e.pointerId,
          startSX: sx,
          startSY: sy,
          moved: false,
          nodeSimId: hit.id,
          dragGrabOffsetX: offsetX,
          dragGrabOffsetY: offsetY,
        };
        setCursorKind("grabbing");
        wakeLoopRef.current();
        return;
      }

      // Empty Canvas Pan
      gestureRef.current = {
        ...gestureRef.current,
        mode: "pan",
        pointerId: e.pointerId,
        startSX: sx,
        startSY: sy,
        startPanX: cameraRef.current.panX,
        startPanY: cameraRef.current.panY,
        moved: false,
        nodeSimId: null,
      };
      setCursorKind("grabbing");
    },
    [findHitNodeAtScreen, screenToWorld]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const world = screenToWorld(sx, sy);
      const g = gestureRef.current;

      // Update click-pick link wire preview if active
      if (linkDraftRef.current && linkDraftRef.current.viaClickPick) {
        const draft = linkDraftRef.current;
        draft.cursorWorldX = world.x;
        draft.cursorWorldY = world.y;
        const targetHit = findHitNodeAtScreen(sx, sy, true);
        if (targetHit && targetHit.rawNodeId && targetHit.rawNodeId !== draft.sourceRawId) {
          draft.hoverTargetSimId = targetHit.id;
          draft.hoverTargetRawId = targetHit.rawNodeId;
          hoveredIdRef.current = targetHit.id;
        } else {
          draft.hoverTargetSimId = null;
          draft.hoverTargetRawId = null;
          hoveredIdRef.current = draft.sourceSimId;
        }
        setCursorKind("crosshair");
        wakeLoopRef.current();
        return;
      }

      if (g.mode === "pan") {
        const dx = sx - g.startSX;
        const dy = sy - g.startSY;
        if (Math.hypot(dx, dy) > 3) g.moved = true;
        cameraRef.current.panX = g.startPanX + dx;
        cameraRef.current.panY = g.startPanY + dy;
        cameraRef.current.targetPanX = cameraRef.current.panX;
        cameraRef.current.targetPanY = cameraRef.current.panY;
        wakeLoopRef.current();
        return;
      }

      if (g.mode === "drag-node" && g.nodeSimId) {
        const dx = sx - g.startSX;
        const dy = sy - g.startSY;
        if (Math.hypot(dx, dy) > 3.5) g.moved = true;
        engineRef.current?.moveDrag(
          g.nodeSimId,
          world.x + g.dragGrabOffsetX,
          world.y + g.dragGrabOffsetY
        );
        hoveredIdRef.current = g.nodeSimId;
        wakeLoopRef.current();
        return;
      }

      if (g.mode === "drag-link" && linkDraftRef.current) {
        const dx = sx - g.startSX;
        const dy = sy - g.startSY;
        if (Math.hypot(dx, dy) > 4) g.moved = true;
        const draft = linkDraftRef.current;
        draft.cursorWorldX = world.x;
        draft.cursorWorldY = world.y;
        const targetHit = findHitNodeAtScreen(sx, sy, true);
        if (targetHit && targetHit.rawNodeId && targetHit.rawNodeId !== draft.sourceRawId) {
          draft.hoverTargetSimId = targetHit.id;
          draft.hoverTargetRawId = targetHit.rawNodeId;
          hoveredIdRef.current = targetHit.id;
        } else {
          draft.hoverTargetSimId = null;
          draft.hoverTargetRawId = null;
          hoveredIdRef.current = draft.sourceSimId;
        }
        wakeLoopRef.current();
        return;
      }

      // Passive Hover — 1-Hop Neighborhood Spotlight
      const hit = findHitNodeAtScreen(sx, sy, false);
      const nextHoverId = hit ? hit.id : null;
      if (hoveredIdRef.current !== nextHoverId) {
        hoveredIdRef.current = nextHoverId;
        wakeLoopRef.current();
      }

      if (connectModeRef.current) {
        setCursorKind(hit?.kind === "note" ? "pointer" : "crosshair");
      } else {
        setCursorKind(hit ? "pointer" : "grab");
      }
    },
    [findHitNodeAtScreen, screenToWorld]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }

      const g = gestureRef.current;

      if (g.mode === "drag-link") {
        const draft = linkDraftRef.current;
        if (draft) {
          if (draft.hoverTargetRawId && draft.hoverTargetRawId !== draft.sourceRawId) {
            callbacksRef.current.onConnectNodes(
              draft.sourceRawId,
              draft.hoverTargetRawId
            );
            linkDraftRef.current = null;
            setActiveWireBanner(null);
          } else if (!g.moved && connectModeRef.current) {
            // Clicked a source node in Connect Mode -> switch to click-to-pick target wire!
            draft.viaClickPick = true;
          } else {
            linkDraftRef.current = null;
            setActiveWireBanner(null);
          }
        }
        g.mode = "none";
        setCursorKind(connectModeRef.current ? "crosshair" : "grab");
        wakeLoopRef.current();
        return;
      }

      if (g.mode === "drag-node" && g.nodeSimId) {
        const node = engineRef.current?.getNodeById(g.nodeSimId);
        const keepPinned = Boolean(node?.isPinned);
        engineRef.current?.endDrag(g.nodeSimId, keepPinned);

        if (g.moved && keepPinned && node?.rawNodeId) {
          callbacksRef.current.onPinNodePosition?.(
            node.rawNodeId,
            Math.round(node.x),
            Math.round(node.y)
          );
        }

        if (!g.moved && node) {
          const now = performance.now();
          if (node.kind === "note" && node.rawNodeId) {
            const isDouble =
              g.lastClickNodeId === node.rawNodeId && now - g.lastClickTime < 320;
            g.lastClickTime = now;
            g.lastClickNodeId = node.rawNodeId;
            pinnedVirtualFocusRef.current = null;

            if (isDouble) {
              callbacksRef.current.onSelectNode(node.rawNodeId);
              callbacksRef.current.onOpenNodeEditor(node.rawNodeId);
            } else {
              callbacksRef.current.onSelectNode(node.rawNodeId);
            }
          } else if (node.kind === "phantom" && node.phantomTitle) {
            callbacksRef.current.onCreateNodeFromPhantom(node.phantomTitle);
          } else {
            // Virtual #tag or attachment node: toggle canvas neighborhood spotlight
            pinnedVirtualFocusRef.current =
              pinnedVirtualFocusRef.current === node.id ? null : node.id;
          }
        }

        g.mode = "none";
        g.nodeSimId = null;
        setCursorKind("pointer");
        wakeLoopRef.current();
        return;
      }

      if (g.mode === "pan") {
        if (!g.moved) {
          pinnedVirtualFocusRef.current = null;
          callbacksRef.current.onSelectNode(null);
        }
        g.mode = "none";
        setCursorKind(connectModeRef.current ? "crosshair" : "grab");
        wakeLoopRef.current();
      }
    },
    []
  );

  const handlePointerLeave = useCallback(() => {
    if (gestureRef.current.mode === "none" && !linkDraftRef.current) {
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        wakeLoopRef.current();
      }
    }
  }, []);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      if (linkDraftRef.current) {
        linkDraftRef.current = null;
        setActiveWireBanner(null);
        wakeLoopRef.current();
        return;
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hit = findHitNodeAtScreen(sx, sy, false);

      if (!hit || (hit.kind !== "note" && hit.kind !== "phantom")) {
        setContextMenu(null);
        return;
      }

      const menuW = 208;
      const menuH = hit.kind === "note" ? 176 : 76;
      const clampedX = Math.min(window.innerWidth - menuW - 12, Math.max(12, e.clientX));
      const clampedY = Math.min(window.innerHeight - menuH - 12, Math.max(12, e.clientY));

      setContextMenu({
        nodeId: hit.id,
        rawNodeId: hit.rawNodeId,
        phantomTitle: hit.phantomTitle,
        kind: hit.kind,
        label: hit.label,
        isPinned: hit.isPinned,
        worldX: hit.x,
        worldY: hit.y,
        clientX: clampedX,
        clientY: clampedY,
      });
    },
    [findHitNodeAtScreen]
  );

  const hasVirtualLegend =
    settings.showTags ||
    settings.showAttachments ||
    derived.nodes.some((n) => n.kind === "phantom");

  return (
    <div
      ref={rootRef}
      className="sb-obsidian-graph-root"
      style={{ ["--brain-accent" as string]: accentColor }}
    >
      <canvas
        ref={canvasRef}
        className="sb-obsidian-graph-canvas"
        data-cursor={cursorKind}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onContextMenu={handleContextMenu}
      />

      {/* Active Connect Mode / Link Wire Helper Banner */}
      {(activeWireBanner || connectMode) && !timelapseHud.running && (
        <div className="sb-graph-mode-banner" role="status">
          <span className="sb-graph-mode-dot" />
          {activeWireBanner ? (
            <span>
              Linking from <strong>{activeWireBanner.sourceLabel}</strong> — click or drop on target note
            </span>
          ) : (
            <span>
              Connect Mode active — drag or click between two notes (<kbd>Shift</kbd>+Drag anytime)
            </span>
          )}
          <button
            type="button"
            className="sb-graph-mode-cancel"
            onClick={() => {
              linkDraftRef.current = null;
              setActiveWireBanner(null);
              setConnectMode(false);
              wakeLoopRef.current();
            }}
          >
            Done
          </button>
        </div>
      )}

      {/* Timelapse Playback Banner */}
      {timelapseHud.running && (
        <div className="sb-graph-mode-banner" role="status">
          <span className="sb-graph-mode-dot" />
          <span>
            Timelapse · {timelapseHud.shown} / {timelapseHud.total} nodes
          </span>
          <button
            type="button"
            className="sb-graph-mode-cancel"
            onClick={() => stopTimelapseInternal(true)}
          >
            Stop
          </button>
        </div>
      )}

      {/* Subtle Node Type Legend when Tags / Attachments / Unresolved WikiLinks exist */}
      {hasVirtualLegend && derived.nodes.length > 0 && (
        <div className="sb-graph-legend" aria-hidden="true">
          <span className="sb-graph-legend-item">
            <span
              className="sb-graph-legend-dot"
              style={{ background: GRAPH_PALETTE.note }}
            />
            Note
          </span>
          {!settings.existingFilesOnly &&
            derived.nodes.some((n) => n.kind === "phantom") && (
              <span className="sb-graph-legend-item">
                <span className="sb-graph-legend-dot is-phantom" />
                Unresolved
              </span>
            )}
          {settings.showTags && (
            <span className="sb-graph-legend-item">
              <span
                className="sb-graph-legend-dot"
                style={{ background: GRAPH_PALETTE.tag }}
              />
              Tag
            </span>
          )}
          {settings.showAttachments && (
            <span className="sb-graph-legend-item">
              <span
                className="sb-graph-legend-dot"
                style={{ background: GRAPH_PALETTE.attachment }}
              />
              Attachment
            </span>
          )}
        </div>
      )}

      {/* Bottom-Right Hairline HUD Controls */}
      <div className="sb-graph-hud-bottom-right">
        <div className="sb-graph-stats-pill" aria-live="polite">
          <span>{derived.nodes.length} nodes</span>
          <span className="sb-graph-stats-sep" />
          <span>{derived.links.length} links</span>
          {settings.localGraphEnabled && (
            <>
              <span className="sb-graph-stats-sep" />
              <span>
                {selectedNodeId
                  ? `local ${settings.localGraphDepth}h`
                  : "local · pick note"}
              </span>
            </>
          )}
        </div>

        <div className="sb-graph-hud-cluster" role="toolbar" aria-label="Graph viewport controls">
          <button
            type="button"
            className="sb-graph-hud-btn"
            data-active={connectMode ? "true" : "false"}
            title="Connect notes manually (or hold Shift + Drag)"
            aria-label="Toggle manual node connection tool"
            aria-pressed={connectMode}
            onClick={() => {
              const next = !connectMode;
              setConnectMode(next);
              if (!next) {
                linkDraftRef.current = null;
                setActiveWireBanner(null);
              }
              setCursorKind(next ? "crosshair" : "grab");
            }}
          >
            <Link2 size={14} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            className="sb-graph-hud-btn"
            title="Zoom in"
            aria-label="Zoom in"
            onClick={() => zoomByFactor(1.28)}
          >
            <Plus size={14} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            className="sb-graph-hud-btn"
            title="Zoom out"
            aria-label="Zoom out"
            onClick={() => zoomByFactor(1 / 1.28)}
          >
            <Minus size={14} strokeWidth={1.85} />
          </button>
          <button
            type="button"
            className="sb-graph-hud-btn"
            title="Fit graph to view"
            aria-label="Fit graph to view"
            onClick={() => fitToViewInternal(true)}
          >
            <Maximize2 size={13.5} strokeWidth={1.85} />
          </button>
        </div>
      </div>

      {/* Right-Click Node Context Menu */}
      {contextMenu && (
        <div
          className="sb-graph-context-menu"
          role="menu"
          style={{ left: contextMenu.clientX, top: contextMenu.clientY }}
        >
          <div className="sb-graph-context-header">{contextMenu.label}</div>

          {contextMenu.kind === "phantom" && contextMenu.phantomTitle ? (
            <button
              type="button"
              role="menuitem"
              className="sb-graph-context-item"
              onClick={() => {
                const title = contextMenu.phantomTitle!;
                setContextMenu(null);
                onCreateNodeFromPhantom(title);
              }}
            >
              <FilePlus2 size={14} strokeWidth={1.8} />
              <span>Create Note</span>
            </button>
          ) : (
            contextMenu.rawNodeId && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="sb-graph-context-item"
                  onClick={() => {
                    const id = contextMenu.rawNodeId!;
                    setContextMenu(null);
                    onSelectNode(id);
                    onOpenNodeEditor(id);
                  }}
                >
                  <FileText size={14} strokeWidth={1.8} />
                  <span>Open Note</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="sb-graph-context-item"
                  onClick={() => {
                    const simNode = engineRef.current?.getNodeById(contextMenu.nodeId);
                    const rawId = contextMenu.rawNodeId!;
                    const label = contextMenu.label;
                    setContextMenu(null);
                    linkDraftRef.current = {
                      sourceSimId: contextMenu.nodeId,
                      sourceRawId: rawId,
                      sourceLabel: label,
                      cursorWorldX: simNode ? simNode.x + 28 : contextMenu.worldX,
                      cursorWorldY: simNode ? simNode.y : contextMenu.worldY,
                      hoverTargetSimId: null,
                      hoverTargetRawId: null,
                      viaClickPick: true,
                    };
                    setActiveWireBanner({ sourceLabel: label });
                    setCursorKind("crosshair");
                    wakeLoopRef.current();
                  }}
                >
                  <Link2 size={14} strokeWidth={1.8} />
                  <span>Start Link From Node</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  className="sb-graph-context-item"
                  onClick={() => {
                    const rawId = contextMenu.rawNodeId!;
                    const simId = contextMenu.nodeId;
                    const simNode = engineRef.current?.getNodeById(simId);
                    const currentlyPinned = simNode ? simNode.isPinned : contextMenu.isPinned;
                    setContextMenu(null);
                    if (currentlyPinned) {
                      engineRef.current?.pinNode(simId, null, null);
                      onPinNodePosition?.(rawId, null, null);
                    } else {
                      const px = Math.round(simNode ? simNode.x : contextMenu.worldX);
                      const py = Math.round(simNode ? simNode.y : contextMenu.worldY);
                      engineRef.current?.pinNode(simId, px, py);
                      onPinNodePosition?.(rawId, px, py);
                    }
                    wakeLoopRef.current();
                  }}
                >
                  {contextMenu.isPinned ? (
                    <>
                      <PinOff size={14} strokeWidth={1.8} />
                      <span>Unpin Position</span>
                    </>
                  ) : (
                    <>
                      <Pin size={14} strokeWidth={1.8} />
                      <span>Pin Position</span>
                    </>
                  )}
                </button>

                {onDeleteNode && (
                  <>
                    <div className="sb-graph-context-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="sb-graph-context-item is-danger"
                      onClick={() => {
                        const rawId = contextMenu.rawNodeId!;
                        setContextMenu(null);
                        onDeleteNode(rawId);
                      }}
                    >
                      <Trash2 size={14} strokeWidth={1.8} />
                      <span>Delete Node</span>
                    </button>
                  </>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
});
