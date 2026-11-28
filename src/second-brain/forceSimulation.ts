import type {
  BrainLink,
  BrainNode,
  ObsidianColorGroup,
  ObsidianGraphSettings,
} from "./types";

export type SimNodeKind = "note" | "phantom" | "tag" | "attachment";

export interface SimNode {
  id: string;
  rawNodeId: string | null;
  phantomTitle: string | null;
  kind: SimNodeKind;
  label: string;
  folderPath: string;
  tags: string[];
  excerpt: string;
  color: string;
  hasCustomColor: boolean;
  degree: number;
  inDegree: number;
  outDegree: number;
  radius: number;
  hopDistance: number | null;
  createdAtMs: number;
  createdBy: "user" | "agent";
  isPinned: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number | null;
  fy: number | null;
  spawnProgress: number;
}

export interface SimLink {
  id: string;
  sourceId: string;
  targetId: string;
  kind: "wikilink" | "manual" | "agent" | "tag" | "attachment" | "phantom";
  label: string | null;
  createdAtMs: number;
}

export interface DerivedGraphData {
  nodes: SimNode[];
  links: SimLink[];
  adjacency: Map<string, Set<string>>;
  incidentLinks: Map<string, Set<string>>;
}

export interface QueryMatchTarget {
  kind: SimNodeKind;
  title: string;
  folderPath: string;
  tags: string[];
  excerpt: string;
  contentMd?: string;
}

export const GRAPH_PALETTE = {
  bg: "#0b0d12",
  note: "#b8beca",
  noteHub: "#d2d7e2",
  unresolved: "#5a606d",
  tag: "#8fa876",
  attachment: "#6e92b8",
  defaultAccent: "#e6c894",
} as const;

interface ParsedClause {
  negated: boolean;
  prefix: "tag" | "path" | "file" | "any";
  value: string;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizeTag(raw: string): string {
  const trimmed = raw.trim().replace(/^#+/, "").toLowerCase();
  return trimmed;
}

function basenameOfPath(raw: string): string {
  const clean = raw.split("?")[0].split("#")[0].replace(/\\/g, "/");
  const idx = clean.lastIndexOf("/");
  const base = idx >= 0 ? clean.slice(idx + 1) : clean;
  try {
    return decodeURIComponent(base) || raw;
  } catch {
    return base || raw;
  }
}

function parseTimestamp(iso: string | undefined | null, fallbackIndex: number): number {
  if (!iso) return 1700000000000 + fallbackIndex * 1000;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 1700000000000 + fallbackIndex * 1000;
}

/**
 * Tokenizes Obsidian-style search queries supporting:
 * - `tag:#moc` / `tag:moc` / `#moc`
 * - `path:Research` / `path:"Deep Notes"`
 * - `file:Overview` / `file:"00 - MOC"`
 * - `-tag:#archive` negation
 * - `OR` disjunctions between space-separated `AND` groups
 */
function parseObsidianQueryGroups(rawQuery: string): ParsedClause[][] {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const rawTokens: string[] = [];
  const regex = /(-?(?:tag|path|file):"[^"]+"|-?(?:tag|path|file):[^\s]+|"[^"]+"|[^\s]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(trimmed)) !== null) {
    rawTokens.push(match[0]);
  }
  if (rawTokens.length === 0) return [];

  const orGroups: ParsedClause[][] = [[]];

  for (const rawTok of rawTokens) {
    if (rawTok === "OR" || rawTok === "|") {
      if (orGroups[orGroups.length - 1].length > 0) {
        orGroups.push([]);
      }
      continue;
    }

    let tok = rawTok;
    let negated = false;
    if (tok.startsWith("-") && tok.length > 1) {
      negated = true;
      tok = tok.slice(1);
    }

    const lower = tok.toLowerCase();
    let prefix: ParsedClause["prefix"] = "any";
    let value = tok;

    if (lower.startsWith("tag:")) {
      prefix = "tag";
      value = normalizeTag(tok.slice(4).replace(/^"|"$/g, ""));
    } else if (lower.startsWith("path:")) {
      prefix = "path";
      value = tok.slice(5).replace(/^"|"$/g, "").trim().toLowerCase();
    } else if (lower.startsWith("file:")) {
      prefix = "file";
      value = tok.slice(5).replace(/^"|"$/g, "").trim().toLowerCase();
    } else if (tok.startsWith("#") && tok.length > 1) {
      prefix = "tag";
      value = normalizeTag(tok);
    } else {
      prefix = "any";
      value = tok.replace(/^"|"$/g, "").trim().toLowerCase();
    }

    if (!value) continue;
    orGroups[orGroups.length - 1].push({ negated, prefix, value });
  }

  return orGroups.filter((grp) => grp.length > 0);
}

function evaluateClause(target: QueryMatchTarget, clause: ParsedClause): boolean {
  const titleLower = target.title.toLowerCase();
  const folderLower = target.folderPath.toLowerCase();
  const normTags = target.tags.map(normalizeTag);

  let matched = false;
  switch (clause.prefix) {
    case "tag": {
      if (target.kind === "tag") {
        const selfTag = normalizeTag(target.title);
        matched =
          selfTag === clause.value ||
          selfTag.startsWith(clause.value.endsWith("/") ? clause.value : `${clause.value}/`) ||
          selfTag.includes(clause.value);
      } else {
        matched = normTags.some(
          (t) =>
            t === clause.value ||
            t.startsWith(clause.value.endsWith("/") ? clause.value : `${clause.value}/`)
        );
      }
      break;
    }
    case "path": {
      const fullPath = folderLower ? `${folderLower}/${titleLower}` : titleLower;
      matched = folderLower.includes(clause.value) || fullPath.includes(clause.value);
      break;
    }
    case "file": {
      matched = titleLower.includes(clause.value);
      break;
    }
    case "any": {
      const excerptLower = target.excerpt.toLowerCase();
      const bodyLower = target.contentMd ? target.contentMd.toLowerCase() : "";
      matched =
        titleLower.includes(clause.value) ||
        folderLower.includes(clause.value) ||
        excerptLower.includes(clause.value) ||
        normTags.some((t) => t.includes(clause.value)) ||
        (bodyLower.length > 0 && bodyLower.includes(clause.value));
      break;
    }
  }

  return clause.negated ? !matched : matched;
}

export function matchesObsidianQuery(target: QueryMatchTarget, rawQuery: string): boolean {
  const orGroups = parseObsidianQueryGroups(rawQuery);
  if (orGroups.length === 0) return true;
  return orGroups.some((andClauses) =>
    andClauses.every((clause) => evaluateClause(target, clause))
  );
}

function resolveGroupColor(
  target: QueryMatchTarget,
  groups: ObsidianColorGroup[]
): string | null {
  for (const grp of groups) {
    const q = grp.query.trim();
    if (!q || !grp.color) continue;
    if (matchesObsidianQuery(target, q)) {
      return grp.color;
    }
  }
  return null;
}

export interface DeriveObsidianGraphParams {
  nodes: BrainNode[];
  links: BrainLink[];
  settings: ObsidianGraphSettings;
  selectedNodeId: string | null;
}

export function deriveObsidianGraph({
  nodes,
  links,
  settings,
  selectedNodeId,
}: DeriveObsidianGraphParams): DerivedGraphData {
  // 1. Build candidate nodes (notes + optional phantoms, tags, attachments)
  const rawNoteById = new Map<string, BrainNode>();
  const rawNoteByTitleLower = new Map<string, BrainNode>();

  for (const n of nodes) {
    rawNoteById.set(n.id, n);
    rawNoteByTitleLower.set(n.title.trim().toLowerCase(), n);
  }

  const candidateNodes = new Map<string, SimNode>();
  const candidateLinks: SimLink[] = [];
  const seenDirectedPairs = new Set<string>();

  const addLinkUnique = (link: SimLink) => {
    if (link.sourceId === link.targetId) return;
    const key = `${link.sourceId}-->${link.targetId}`;
    if (seenDirectedPairs.has(key)) return;
    seenDirectedPairs.add(key);
    candidateLinks.push(link);
  };

  // Create Note SimNodes
  nodes.forEach((n, idx) => {
    const matchTarget: QueryMatchTarget = {
      kind: "note",
      title: n.title,
      folderPath: n.folder_path || "",
      tags: n.tags || [],
      excerpt: n.excerpt || "",
      contentMd: n.content_md || "",
    };

    const groupColor = resolveGroupColor(matchTarget, settings.groups);
    const explicitColor = n.color && n.color.trim() ? n.color.trim() : null;
    const resolvedColor = explicitColor ?? groupColor ?? GRAPH_PALETTE.note;

    const hash = hashString(n.id);
    const angle = (idx * 2.399963229728653) + ((hash % 100) * 0.006);
    const radial = 36 + Math.sqrt(idx + 1) * 42;

    candidateNodes.set(n.id, {
      id: n.id,
      rawNodeId: n.id,
      phantomTitle: null,
      kind: "note",
      label: n.title || "Untitled",
      folderPath: n.folder_path || "",
      tags: n.tags || [],
      excerpt: n.excerpt || "",
      color: resolvedColor,
      hasCustomColor: Boolean(explicitColor || groupColor),
      degree: 0,
      inDegree: 0,
      outDegree: 0,
      radius: 5,
      hopDistance: null,
      createdAtMs: parseTimestamp(n.created_at, idx),
      createdBy: n.created_by,
      isPinned: Boolean(n.is_pinned && n.pinned_x !== null && n.pinned_y !== null),
      x: n.pinned_x ?? Math.cos(angle) * radial,
      y: n.pinned_y ?? Math.sin(angle) * radial,
      vx: 0,
      vy: 0,
      fx: n.is_pinned && n.pinned_x !== null ? n.pinned_x : null,
      fy: n.is_pinned && n.pinned_y !== null ? n.pinned_y : null,
      spawnProgress: 1,
    });
  });

  // Process BrainLinks & Unresolved Phantom WikiLink nodes
  links.forEach((lnk, idx) => {
    if (!candidateNodes.has(lnk.source_node_id)) return;
    const sourceNode = candidateNodes.get(lnk.source_node_id)!;
    const linkCreatedMs = Math.max(
      sourceNode.createdAtMs,
      parseTimestamp(lnk.created_at, nodes.length + idx)
    );

    let resolvedTargetId: string | null = lnk.target_node_id;
    if (!resolvedTargetId && lnk.target_title) {
      const matchByTitle = rawNoteByTitleLower.get(lnk.target_title.trim().toLowerCase());
      if (matchByTitle) {
        resolvedTargetId = matchByTitle.id;
      }
    }

    if (resolvedTargetId && candidateNodes.has(resolvedTargetId)) {
      const targetNode = candidateNodes.get(resolvedTargetId)!;
      addLinkUnique({
        id: lnk.id,
        sourceId: lnk.source_node_id,
        targetId: resolvedTargetId,
        kind: lnk.link_type,
        label: lnk.label,
        createdAtMs: Math.max(linkCreatedMs, targetNode.createdAtMs),
      });
    } else if (!settings.existingFilesOnly && lnk.target_title.trim()) {
      const cleanTitle = lnk.target_title.trim();
      const phantomKey = `phantom:${cleanTitle.toLowerCase()}`;
      let phantom = candidateNodes.get(phantomKey);
      if (!phantom) {
        const pTarget: QueryMatchTarget = {
          kind: "phantom",
          title: cleanTitle,
          folderPath: "",
          tags: [],
          excerpt: "Unresolved WikiLink",
        };
        const grpColor = resolveGroupColor(pTarget, settings.groups);
        const h = hashString(phantomKey);
        const ang = (h % 628) / 100;
        phantom = {
          id: phantomKey,
          rawNodeId: null,
          phantomTitle: cleanTitle,
          kind: "phantom",
          label: cleanTitle,
          folderPath: "",
          tags: [],
          excerpt: "Click to create note",
          color: grpColor ?? GRAPH_PALETTE.unresolved,
          hasCustomColor: Boolean(grpColor),
          degree: 0,
          inDegree: 0,
          outDegree: 0,
          radius: 4.2,
          hopDistance: null,
          createdAtMs: linkCreatedMs,
          createdBy: sourceNode.createdBy,
          isPinned: false,
          x: sourceNode.x + Math.cos(ang) * 75,
          y: sourceNode.y + Math.sin(ang) * 75,
          vx: 0,
          vy: 0,
          fx: null,
          fy: null,
          spawnProgress: 1,
        };
        candidateNodes.set(phantomKey, phantom);
      } else if (linkCreatedMs < phantom.createdAtMs) {
        phantom.createdAtMs = linkCreatedMs;
      }

      addLinkUnique({
        id: `plink:${lnk.id}`,
        sourceId: lnk.source_node_id,
        targetId: phantomKey,
        kind: "phantom",
        label: lnk.label,
        createdAtMs: linkCreatedMs,
      });
    }
  });

  // Synthesize #tag nodes when enabled
  if (settings.showTags) {
    for (const n of nodes) {
      const srcSim = candidateNodes.get(n.id);
      if (!srcSim || !n.tags?.length) continue;
      for (const rawTag of n.tags) {
        const clean = normalizeTag(rawTag);
        if (!clean) continue;
        const tagId = `tag:#${clean}`;
        const displayTag = `#${clean}`;
        let tagNode = candidateNodes.get(tagId);
        if (!tagNode) {
          const tTarget: QueryMatchTarget = {
            kind: "tag",
            title: displayTag,
            folderPath: "",
            tags: [clean],
            excerpt: "Tag node",
          };
          const grpColor = resolveGroupColor(tTarget, settings.groups);
          const h = hashString(tagId);
          const ang = (h % 628) / 100;
          tagNode = {
            id: tagId,
            rawNodeId: null,
            phantomTitle: null,
            kind: "tag",
            label: displayTag,
            folderPath: "",
            tags: [clean],
            excerpt: "Tag",
            color: grpColor ?? GRAPH_PALETTE.tag,
            hasCustomColor: Boolean(grpColor),
            degree: 0,
            inDegree: 0,
            outDegree: 0,
            radius: 4,
            hopDistance: null,
            createdAtMs: srcSim.createdAtMs,
            createdBy: srcSim.createdBy,
            isPinned: false,
            x: srcSim.x + Math.cos(ang) * 68,
            y: srcSim.y + Math.sin(ang) * 68,
            vx: 0,
            vy: 0,
            fx: null,
            fy: null,
            spawnProgress: 1,
          };
          candidateNodes.set(tagId, tagNode);
        } else if (srcSim.createdAtMs < tagNode.createdAtMs) {
          tagNode.createdAtMs = srcSim.createdAtMs;
        }

        addLinkUnique({
          id: `tlink:${n.id}:${tagId}`,
          sourceId: n.id,
          targetId: tagId,
          kind: "tag",
          label: null,
          createdAtMs: srcSim.createdAtMs,
        });
      }
    }
  }

  // Synthesize attachment nodes when enabled
  if (settings.showAttachments) {
    for (const n of nodes) {
      const srcSim = candidateNodes.get(n.id);
      if (!srcSim || !n.attachments?.length) continue;
      for (const rawAtt of n.attachments) {
        const trimmedAtt = rawAtt.trim();
        if (!trimmedAtt) continue;
        const attId = `att:${trimmedAtt}`;
        const attLabel = basenameOfPath(trimmedAtt);
        let attNode = candidateNodes.get(attId);
        if (!attNode) {
          const aTarget: QueryMatchTarget = {
            kind: "attachment",
            title: attLabel,
            folderPath: trimmedAtt,
            tags: [],
            excerpt: "Attachment",
          };
          const grpColor = resolveGroupColor(aTarget, settings.groups);
          const h = hashString(attId);
          const ang = (h % 628) / 100;
          attNode = {
            id: attId,
            rawNodeId: null,
            phantomTitle: null,
            kind: "attachment",
            label: attLabel,
            folderPath: trimmedAtt,
            tags: [],
            excerpt: "Attachment",
            color: grpColor ?? GRAPH_PALETTE.attachment,
            hasCustomColor: Boolean(grpColor),
            degree: 0,
            inDegree: 0,
            outDegree: 0,
            radius: 3.9,
            hopDistance: null,
            createdAtMs: srcSim.createdAtMs,
            createdBy: srcSim.createdBy,
            isPinned: false,
            x: srcSim.x + Math.cos(ang) * 62,
            y: srcSim.y + Math.sin(ang) * 62,
            vx: 0,
            vy: 0,
            fx: null,
            fy: null,
            spawnProgress: 1,
          };
          candidateNodes.set(attId, attNode);
        } else if (srcSim.createdAtMs < attNode.createdAtMs) {
          attNode.createdAtMs = srcSim.createdAtMs;
        }

        addLinkUnique({
          id: `alink:${n.id}:${attId}`,
          sourceId: n.id,
          targetId: attId,
          kind: "attachment",
          label: null,
          createdAtMs: srcSim.createdAtMs,
        });
      }
    }
  }

  // 2. Apply Search Query Filter if non-empty
  const allowedIds = new Set<string>();
  const hasSearch = settings.searchQuery.trim().length > 0;

  if (!hasSearch) {
    for (const id of candidateNodes.keys()) {
      allowedIds.add(id);
    }
  } else {
    // Match real note nodes & direct virtual matches first
    const matchedNotes = new Set<string>();
    for (const [id, simNode] of candidateNodes.entries()) {
      const rawNote = simNode.rawNodeId ? rawNoteById.get(simNode.rawNodeId) : undefined;
      const target: QueryMatchTarget = {
        kind: simNode.kind,
        title: simNode.label,
        folderPath: simNode.folderPath,
        tags: simNode.tags,
        excerpt: simNode.excerpt,
        contentMd: rawNote?.content_md,
      };
      if (matchesObsidianQuery(target, settings.searchQuery)) {
        allowedIds.add(id);
        if (simNode.kind === "note") {
          matchedNotes.add(id);
        }
      }
    }
    // Keep synthesized tag/attachment/phantom nodes connected to matched notes
    for (const lnk of candidateLinks) {
      if (matchedNotes.has(lnk.sourceId)) {
        const tgt = candidateNodes.get(lnk.targetId);
        if (tgt && tgt.kind !== "note") {
          allowedIds.add(tgt.id);
        }
      }
    }
  }

  // 3. Apply Local Graph BFS filter if enabled and selectedNodeId exists
  const hopMap = new Map<string, number>();
  if (
    settings.localGraphEnabled &&
    selectedNodeId &&
    candidateNodes.has(selectedNodeId)
  ) {
    const maxDepth = clamp(Math.round(settings.localGraphDepth || 1), 1, 5);
    // Build undirected adjacency across allowedIds (always include selectedNodeId as root)
    allowedIds.add(selectedNodeId);
    const tempAdj = new Map<string, string[]>();
    for (const lnk of candidateLinks) {
      if (!allowedIds.has(lnk.sourceId) || !allowedIds.has(lnk.targetId)) continue;
      let a = tempAdj.get(lnk.sourceId);
      if (!a) {
        a = [];
        tempAdj.set(lnk.sourceId, a);
      }
      a.push(lnk.targetId);

      let b = tempAdj.get(lnk.targetId);
      if (!b) {
        b = [];
        tempAdj.set(lnk.targetId, b);
      }
      b.push(lnk.sourceId);
    }

    const bfsKeep = new Set<string>([selectedNodeId]);
    hopMap.set(selectedNodeId, 0);
    const queue: Array<{ id: string; depth: number }> = [{ id: selectedNodeId, depth: 0 }];

    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr.depth >= maxDepth) continue;
      const neighbors = tempAdj.get(curr.id);
      if (!neighbors) continue;
      for (const nId of neighbors) {
        if (!bfsKeep.has(nId)) {
          bfsKeep.add(nId);
          hopMap.set(nId, curr.depth + 1);
          queue.push({ id: nId, depth: curr.depth + 1 });
        }
      }
    }

    for (const id of Array.from(allowedIds)) {
      if (!bfsKeep.has(id)) {
        allowedIds.delete(id);
      }
    }
  }

  // 4. Filter links to surviving endpoints and compute degrees
  let activeLinks = candidateLinks.filter(
    (lnk) => allowedIds.has(lnk.sourceId) && allowedIds.has(lnk.targetId)
  );

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const lnk of activeLinks) {
    outDeg.set(lnk.sourceId, (outDeg.get(lnk.sourceId) ?? 0) + 1);
    inDeg.set(lnk.targetId, (inDeg.get(lnk.targetId) ?? 0) + 1);
  }

  // 5. Orphan filtering (evaluated after virtual nodes & filters, matching Obsidian)
  if (!settings.showOrphans) {
    for (const id of Array.from(allowedIds)) {
      const total = (inDeg.get(id) ?? 0) + (outDeg.get(id) ?? 0);
      const isFocalRoot = settings.localGraphEnabled && id === selectedNodeId;
      if (total === 0 && !isFocalRoot) {
        allowedIds.delete(id);
      }
    }
    activeLinks = activeLinks.filter(
      (lnk) => allowedIds.has(lnk.sourceId) && allowedIds.has(lnk.targetId)
    );
  }

  // 6. Finalize SimNodes, degree sizing, and 1-hop lookup maps
  const adjacency = new Map<string, Set<string>>();
  const incidentLinks = new Map<string, Set<string>>();

  for (const id of allowedIds) {
    adjacency.set(id, new Set<string>());
    incidentLinks.set(id, new Set<string>());
  }

  for (const lnk of activeLinks) {
    adjacency.get(lnk.sourceId)?.add(lnk.targetId);
    adjacency.get(lnk.targetId)?.add(lnk.sourceId);
    incidentLinks.get(lnk.sourceId)?.add(lnk.id);
    incidentLinks.get(lnk.targetId)?.add(lnk.id);
  }

  const sizeMult = clamp(settings.nodeSizeMultiplier || 1, 0.35, 3.0);
  const finalNodes: SimNode[] = [];

  for (const id of allowedIds) {
    const node = candidateNodes.get(id)!;
    const iDeg = inDeg.get(id) ?? 0;
    const oDeg = outDeg.get(id) ?? 0;
    const deg = iDeg + oDeg;

    node.inDegree = iDeg;
    node.outDegree = oDeg;
    node.degree = deg;
    node.hopDistance = hopMap.get(id) ?? null;

    const baseR =
      node.kind === "note"
        ? 4.6
        : node.kind === "tag"
          ? 3.85
          : node.kind === "phantom"
            ? 4.0
            : 3.75;

    node.radius = clamp(
      baseR * sizeMult * (1 + Math.sqrt(deg) * 0.38),
      3.2,
      24
    );

    if (node.kind === "note" && !node.hasCustomColor && deg >= 5) {
      node.color = GRAPH_PALETTE.noteHub;
    }

    finalNodes.push(node);
  }

  return {
    nodes: finalNodes,
    links: activeLinks,
    adjacency,
    incidentLinks,
  };
}

// ============================================================================
// Barnes-Hut Quadtree for O(N log N) Many-Body Repulsion on Large Second Brains
// ============================================================================

interface QuadCell {
  cx: number;
  cy: number;
  half: number;
  mass: number;
  comX: number;
  comY: number;
  body: SimNode | null;
  nw: QuadCell | null;
  ne: QuadCell | null;
  sw: QuadCell | null;
  se: QuadCell | null;
}

function createQuadCell(cx: number, cy: number, half: number): QuadCell {
  return {
    cx,
    cy,
    half,
    mass: 0,
    comX: 0,
    comY: 0,
    body: null,
    nw: null,
    ne: null,
    sw: null,
    se: null,
  };
}

function insertIntoQuad(cell: QuadCell, node: SimNode, depth: number): void {
  const nodeMass = 1 + Math.min(2.2, node.degree * 0.08);
  const nextMass = cell.mass + nodeMass;
  cell.comX = (cell.comX * cell.mass + node.x * nodeMass) / nextMass;
  cell.comY = (cell.comY * cell.mass + node.y * nodeMass) / nextMass;
  cell.mass = nextMass;

  const isLeaf = !cell.nw && !cell.ne && !cell.sw && !cell.se;
  if (isLeaf && cell.body === null) {
    cell.body = node;
    return;
  }

  if (depth > 14 || cell.half < 0.5) {
    return;
  }

  const prevBody = cell.body;
  if (isLeaf && prevBody !== null) {
    cell.body = null;
    insertChild(cell, prevBody, depth + 1);
  }
  insertChild(cell, node, depth + 1);
}

function insertChild(cell: QuadCell, node: SimNode, depth: number): void {
  const h = cell.half * 0.5;
  const east = node.x >= cell.cx;
  const south = node.y >= cell.cy;

  if (!east && !south) {
    if (!cell.nw) cell.nw = createQuadCell(cell.cx - h, cell.cy - h, h);
    insertIntoQuad(cell.nw, node, depth);
  } else if (east && !south) {
    if (!cell.ne) cell.ne = createQuadCell(cell.cx + h, cell.cy - h, h);
    insertIntoQuad(cell.ne, node, depth);
  } else if (!east && south) {
    if (!cell.sw) cell.sw = createQuadCell(cell.cx - h, cell.cy + h, h);
    insertIntoQuad(cell.sw, node, depth);
  } else {
    if (!cell.se) cell.se = createQuadCell(cell.cx + h, cell.cy + h, h);
    insertIntoQuad(cell.se, node, depth);
  }
}

function applyBarnesHutRepulsion(
  cell: QuadCell,
  node: SimNode,
  repelStrength: number,
  alpha: number
): void {
  if (cell.mass === 0 || cell.body === node) return;

  let dx = node.x - cell.comX;
  let dy = node.y - cell.comY;
  let distSq = dx * dx + dy * dy;

  const isLeaf = !cell.nw && !cell.ne && !cell.sw && !cell.se;
  const size = cell.half * 2;

  if (isLeaf || (size * size) / Math.max(distSq, 1) < 0.56) {
    if (distSq < 1) {
      const jitter = ((hashString(node.id) % 100) - 50) * 0.02;
      dx = jitter || 0.4;
      dy = -jitter || 0.4;
      distSq = dx * dx + dy * dy;
    }
    // Softened inverse-square repulsion with gentle long-range falloff
    if (distSq > 420000) return;
    const softened = distSq + 52;
    const force = (repelStrength * cell.mass * alpha) / softened;
    const invDist = 1 / Math.sqrt(softened);
    node.vx += dx * invDist * force;
    node.vy += dy * invDist * force;
    return;
  }

  if (cell.nw) applyBarnesHutRepulsion(cell.nw, node, repelStrength, alpha);
  if (cell.ne) applyBarnesHutRepulsion(cell.ne, node, repelStrength, alpha);
  if (cell.sw) applyBarnesHutRepulsion(cell.sw, node, repelStrength, alpha);
  if (cell.se) applyBarnesHutRepulsion(cell.se, node, repelStrength, alpha);
}

// ============================================================================
// ForceSimulationEngine
// ============================================================================

export class ForceSimulationEngine {
  private nodes: SimNode[] = [];
  private nodeById = new Map<string, SimNode>();
  private links: SimLink[] = [];
  private persistedMemory = new Map<
    string,
    { x: number; y: number; vx: number; vy: number }
  >();

  private settings: ObsidianGraphSettings;
  private alpha = 1;
  private alphaMin = 0.0012;
  private alphaDecay = 0.024;
  private alphaTarget = 0;
  private velocityDecay = 0.38;
  private draggedNodeId: string | null = null;
  private visibleNodeFilter: Set<string> | null = null;

  constructor(initialSettings: ObsidianGraphSettings) {
    this.settings = initialSettings;
  }

  public setTimelapseVisibleIds(ids: Set<string> | null): void {
    this.visibleNodeFilter = ids;
    if (ids) {
      this.reheat(0.42);
    }
  }

  public syncGraph(
    derived: DerivedGraphData,
    settings: ObsidianGraphSettings
  ): { addedCount: number } {
    this.settings = settings;

    const prevCount = this.nodeById.size;
    let addedCount = 0;

    // Build quick neighbor map to spawn brand-new nodes near their linked neighbors
    const neighborPositions = new Map<string, Array<{ x: number; y: number }>>();
    for (const lnk of derived.links) {
      const memSrc = this.persistedMemory.get(lnk.sourceId);
      const memTgt = this.persistedMemory.get(lnk.targetId);
      if (memSrc) {
        const arr = neighborPositions.get(lnk.targetId) ?? [];
        arr.push(memSrc);
        neighborPositions.set(lnk.targetId, arr);
      }
      if (memTgt) {
        const arr = neighborPositions.get(lnk.sourceId) ?? [];
        arr.push(memTgt);
        neighborPositions.set(lnk.sourceId, arr);
      }
    }

    const nextNodeById = new Map<string, SimNode>();

    for (const incoming of derived.nodes) {
      const prev = this.persistedMemory.get(incoming.id);
      if (prev) {
        if (incoming.isPinned && incoming.fx !== null && incoming.fy !== null) {
          incoming.x = incoming.fx;
          incoming.y = incoming.fy;
          incoming.vx = 0;
          incoming.vy = 0;
        } else {
          incoming.x = prev.x;
          incoming.y = prev.y;
          incoming.vx = prev.vx;
          incoming.vy = prev.vy;
          if (this.draggedNodeId === incoming.id) {
            const currDragged = this.nodeById.get(incoming.id);
            if (currDragged) {
              incoming.fx = currDragged.fx;
              incoming.fy = currDragged.fy;
            }
          }
        }
        incoming.spawnProgress = this.nodeById.get(incoming.id)?.spawnProgress ?? 1;
      } else {
        addedCount++;
        const near = neighborPositions.get(incoming.id);
        if (near && near.length > 0 && !incoming.isPinned) {
          let cx = 0;
          let cy = 0;
          for (const p of near) {
            cx += p.x;
            cy += p.y;
          }
          cx /= near.length;
          cy /= near.length;
          const h = hashString(incoming.id);
          const ang = ((h % 360) * Math.PI) / 180;
          const dist = 44 + (h % 38);
          incoming.x = cx + Math.cos(ang) * dist;
          incoming.y = cy + Math.sin(ang) * dist;
        }
        incoming.spawnProgress = prevCount === 0 ? 0.35 : 0.08;
        this.persistedMemory.set(incoming.id, {
          x: incoming.x,
          y: incoming.y,
          vx: 0,
          vy: 0,
        });
      }

      nextNodeById.set(incoming.id, incoming);
    }

    this.nodes = derived.nodes;
    this.nodeById = nextNodeById;
    this.links = derived.links;

    if (prevCount === 0 && derived.nodes.length > 0) {
      this.alpha = 0.92;
      // Pre-warm initial layout slightly so first paint already looks balanced
      for (let i = 0; i < 28; i++) {
        this.stepPhysics(1);
      }
      for (const n of this.nodes) {
        n.spawnProgress = 1;
      }
      this.alpha = 0.36;
    } else if (addedCount > 0 || prevCount !== derived.nodes.length) {
      this.reheat(0.45);
    }

    return { addedCount };
  }

  public updateSettings(next: ObsidianGraphSettings): void {
    const forcesChanged =
      next.centerForce !== this.settings.centerForce ||
      next.repelForce !== this.settings.repelForce ||
      next.linkForce !== this.settings.linkForce ||
      next.linkDistance !== this.settings.linkDistance ||
      next.nodeSizeMultiplier !== this.settings.nodeSizeMultiplier;

    this.settings = next;
    if (forcesChanged) {
      this.reheat(0.48);
    }
  }

  public reheat(minAlpha = 0.4): void {
    if (this.alpha < minAlpha) {
      this.alpha = minAlpha;
    }
  }

  public setAlphaTarget(target: number): void {
    this.alphaTarget = clamp(target, 0, 0.8);
    if (target > this.alpha) {
      this.alpha = target;
    }
  }

  public startDrag(id: string, worldX: number, worldY: number): void {
    const node = this.nodeById.get(id);
    if (!node) return;
    this.draggedNodeId = id;
    node.fx = worldX;
    node.fy = worldY;
    node.x = worldX;
    node.y = worldY;
    node.vx = 0;
    node.vy = 0;
    this.setAlphaTarget(0.32);
  }

  public moveDrag(id: string, worldX: number, worldY: number): void {
    const node = this.nodeById.get(id);
    if (!node) return;
    node.fx = worldX;
    node.fy = worldY;
    node.x = worldX;
    node.y = worldY;
    this.persistedMemory.set(id, { x: worldX, y: worldY, vx: 0, vy: 0 });
    if (this.alpha < 0.25) {
      this.alpha = 0.28;
    }
  }

  public endDrag(id: string, keepPinned: boolean): void {
    const node = this.nodeById.get(id);
    if (this.draggedNodeId === id) {
      this.draggedNodeId = null;
    }
    this.setAlphaTarget(0);
    if (!node) return;
    if (keepPinned || node.isPinned) {
      node.isPinned = true;
      node.fx = node.x;
      node.fy = node.y;
    } else {
      node.fx = null;
      node.fy = null;
    }
  }

  public pinNode(id: string, x: number | null, y: number | null): void {
    const node = this.nodeById.get(id);
    if (!node) return;
    if (x !== null && y !== null) {
      node.isPinned = true;
      node.fx = x;
      node.fy = y;
      node.x = x;
      node.y = y;
      node.vx = 0;
      node.vy = 0;
    } else {
      node.isPinned = false;
      node.fx = null;
      node.fy = null;
    }
    this.reheat(0.26);
  }

  public getNodes(): SimNode[] {
    return this.nodes;
  }

  public getNodeById(id: string): SimNode | undefined {
    return this.nodeById.get(id);
  }

  public getLinks(): SimLink[] {
    return this.links;
  }

  public getAlpha(): number {
    return this.alpha;
  }

  public triggerNodeBloom(id: string): void {
    const node = this.nodeById.get(id);
    if (node) {
      node.spawnProgress = 0.04;
    }
  }

  public tick(dtFactor = 1): boolean {
    let blooming = false;
    const bloomStep = 0.085 * clamp(dtFactor, 0.5, 2.2);
    for (const n of this.nodes) {
      if (this.visibleNodeFilter && !this.visibleNodeFilter.has(n.id)) continue;
      if (n.spawnProgress < 1) {
        n.spawnProgress = Math.min(1, n.spawnProgress + bloomStep * (1.25 - n.spawnProgress * 0.45));
        if (n.spawnProgress < 0.999) blooming = true;
      }
    }

    if (this.alpha <= this.alphaMin && this.alphaTarget === 0) {
      return blooming;
    }

    this.stepPhysics(clamp(dtFactor, 0.5, 1.8));
    return true;
  }

  private stepPhysics(dtFactor: number): void {
    const activeNodes = this.visibleNodeFilter
      ? this.nodes.filter((n) => this.visibleNodeFilter!.has(n.id))
      : this.nodes;

    const count = activeNodes.length;
    if (count === 0) return;

    this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay * dtFactor;
    const a = this.alpha * dtFactor;

    const centerStrength = clamp(this.settings.centerForce, 0, 2) * 0.052;
    const repelStrength = clamp(this.settings.repelForce, 5, 800) * 2.35;
    const linkStrengthBase = clamp(this.settings.linkForce, 0.02, 2.2) * 0.24;
    const targetDistance = clamp(this.settings.linkDistance, 24, 420);

    // 1. Center gravity force
    for (let i = 0; i < count; i++) {
      const n = activeNodes[i];
      if (n.fx !== null && n.fy !== null) continue;
      n.vx -= n.x * centerStrength * a;
      n.vy -= n.y * centerStrength * a;
    }

    // 2. Many-body repulsion + soft collision anti-overlap
    if (count <= 160) {
      for (let i = 0; i < count; i++) {
        const nA = activeNodes[i];
        const massA = 1 + Math.min(2.0, nA.degree * 0.07);
        for (let j = i + 1; j < count; j++) {
          const nB = activeNodes[j];
          let dx = nB.x - nA.x;
          let dy = nB.y - nA.y;
          let distSq = dx * dx + dy * dy;

          if (distSq < 0.5) {
            dx = (i % 2 === 0 ? 0.6 : -0.6);
            dy = (j % 2 === 0 ? 0.6 : -0.6);
            distSq = dx * dx + dy * dy;
          }

          if (distSq < 420000) {
            const massB = 1 + Math.min(2.0, nB.degree * 0.07);
            const softened = distSq + 48;
            const invDist = 1 / Math.sqrt(softened);
            const force = (repelStrength * a) / softened;
            const fx = dx * invDist * force;
            const fy = dy * invDist * force;

            if (nA.fx === null) {
              nA.vx -= fx * massB;
              nA.vy -= fy * massB;
            }
            if (nB.fx === null) {
              nB.vx += fx * massA;
              nB.vy += fy * massA;
            }
          }

          // Anti-overlap collision separation
          const minSep = nA.radius + nB.radius + 9;
          if (distSq < minSep * minSep) {
            const dist = Math.sqrt(distSq) || 0.5;
            const overlap = ((minSep - dist) / dist) * 0.42;
            const ox = dx * overlap;
            const oy = dy * overlap;
            if (nA.fx === null) {
              nA.vx -= ox;
              nA.vy -= oy;
            }
            if (nB.fx === null) {
              nB.vx += ox;
              nB.vy += oy;
            }
          }
        }
      }
    } else {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < count; i++) {
        const n = activeNodes[i];
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
      }
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;
      const half = Math.max(maxX - minX, maxY - minY, 200) * 0.55;
      const root = createQuadCell(cx, cy, half);
      for (let i = 0; i < count; i++) {
        insertIntoQuad(root, activeNodes[i], 0);
      }
      for (let i = 0; i < count; i++) {
        const n = activeNodes[i];
        if (n.fx === null) {
          applyBarnesHutRepulsion(root, n, repelStrength, a);
        }
      }
    }

    // 3. Hooke spring link attraction/repulsion
    for (let i = 0; i < this.links.length; i++) {
      const lnk = this.links[i];
      if (
        this.visibleNodeFilter &&
        (!this.visibleNodeFilter.has(lnk.sourceId) ||
          !this.visibleNodeFilter.has(lnk.targetId))
      ) {
        continue;
      }

      const src = this.nodeById.get(lnk.sourceId);
      const tgt = this.nodeById.get(lnk.targetId);
      if (!src || !tgt) continue;

      const dx = tgt.x + tgt.vx - (src.x + src.vx);
      const dy = tgt.y + tgt.vy - (src.y + src.vy);
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;

      const kindRestMult =
        lnk.kind === "tag" || lnk.kind === "attachment"
          ? 0.78
          : lnk.kind === "phantom"
            ? 0.9
            : 1.0;
      const desired =
        targetDistance * kindRestMult + (src.radius + tgt.radius) * 0.85;

      const minDeg = Math.max(1, Math.min(src.degree, tgt.degree));
      const springK = linkStrengthBase / Math.pow(minDeg, 0.35);
      const displacement = ((dist - desired) / dist) * springK * a;

      const degSum = Math.max(1, src.degree + tgt.degree);
      const srcBias = tgt.degree / degSum;
      const tgtBias = 1 - srcBias;

      const fx = dx * displacement;
      const fy = dy * displacement;

      if (src.fx === null) {
        src.vx += fx * clamp(srcBias, 0.22, 0.78);
        src.vy += fy * clamp(srcBias, 0.22, 0.78);
      }
      if (tgt.fx === null) {
        tgt.vx -= fx * clamp(tgtBias, 0.22, 0.78);
        tgt.vy -= fy * clamp(tgtBias, 0.22, 0.78);
      }
    }

    // 4. Velocity integration & damping
    const damp = 1 - this.velocityDecay;
    for (let i = 0; i < count; i++) {
      const n = activeNodes[i];
      if (n.fx !== null && n.fy !== null) {
        n.x = n.fx;
        n.y = n.fy;
        n.vx = 0;
        n.vy = 0;
      } else {
        n.vx = clamp(n.vx * damp, -36, 36);
        n.vy = clamp(n.vy * damp, -36, 36);
        n.x = clamp(n.x + n.vx, -12000, 12000);
        n.y = clamp(n.y + n.vy, -12000, 12000);
      }

      this.persistedMemory.set(n.id, {
        x: n.x,
        y: n.y,
        vx: n.vx,
        vy: n.vy,
      });
    }
  }
}
