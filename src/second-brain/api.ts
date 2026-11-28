import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import {
  DEFAULT_OBSIDIAN_GRAPH_SETTINGS,
  type BrainLink,
  type BrainNode,
  type CreateBrainNodeInput,
  type CreateSecondBrainInput,
  type McpPingResult,
  type McpServerStatus,
  type ObsidianGraphSettings,
  type SecondBrain,
  type SecondBrainChangedEvent,
  type SecondBrainSnapshot,
  type UpdateBrainNodeInput,
  type UpdateSecondBrainInput,
} from "./types";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// --- Browser Preview Fallback Store (used only when running outside Tauri webview, e.g. Vite dev preview) ---
const PREVIEW_STORAGE_KEY = "folio.second-brain.preview.v1";

interface PreviewStore {
  brains: SecondBrain[];
  nodes: BrainNode[];
  links: BrainLink[];
  settingsByBrain: Record<string, ObsidianGraphSettings>;
  mcpEnabled: boolean;
  mcpPort: number;
}

function parseWikiLinks(md: string): string[] {
  const out = new Set<string>();
  const re = /\[\[([^\[\]|#\n]+?)(?:\|[^\[\]\n]+?)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(md)) !== null) {
    const title = match[1].trim();
    if (title) out.add(title);
  }
  return Array.from(out);
}

function parseInlineTags(md: string): string[] {
  const out = new Set<string>();
  const stripped = md.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]+`/g, " ");
  const re = /(?:^|\s)#([a-zA-Z0-9_\-/]+)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(stripped)) !== null) {
    const tag = match[1].trim().toLowerCase();
    if (tag) out.add(tag);
  }
  return Array.from(out);
}

function parseAttachments(md: string): string[] {
  const out = new Set<string>();
  const re = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(md)) !== null) {
    const src = match[1].trim();
    if (src) out.add(src);
  }
  return Array.from(out);
}

function makeExcerpt(md: string): string {
  const clean = md
    .replace(/^---[\s\S]*?---\n?/, "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[\[([^\[\]|]+?)(?:\|([^\[\]]+?))?\]\]/g, (_, a, b) => b || a)
    .replace(/[#>*_`~-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 140 ? `${clean.slice(0, 140).trimEnd()}…` : clean;
}

function loadPreviewStore(): PreviewStore {
  try {
    const raw = localStorage.getItem(PREVIEW_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PreviewStore;
      if (Array.isArray(parsed.brains)) return parsed;
    }
  } catch {
    // Ignore storage read errors
  }
  const now = new Date().toISOString();
  const initial: PreviewStore = {
    brains: [
      {
        id: "brain-default-research",
        name: "Cognitive Architecture",
        description: "Agent-curated synthesis of systems design, mental models, and research literature.",
        accent_color: "#e6c894",
        ai_access_enabled: true,
        node_count: 0,
        link_count: 0,
        tag_count: 0,
        last_agent_activity_at: null,
        created_at: now,
        updated_at: now,
      },
    ],
    nodes: [],
    links: [],
    settingsByBrain: {},
    mcpEnabled: true,
    mcpPort: 38475,
  };
  savePreviewStore(initial);
  return initial;
}

function recomputeBrainCounts(store: PreviewStore, brainId: string) {
  const nodes = store.nodes.filter((n) => n.brain_id === brainId);
  const byTitle = new Map(nodes.map((n) => [n.title.trim().toLowerCase(), n]));

  // Keep manual/agent links + regenerate wikilink edges
  const explicitLinks = store.links.filter(
    (l) => l.brain_id === brainId && l.link_type !== "wikilink"
  );
  const otherBrainLinks = store.links.filter((l) => l.brain_id !== brainId);

  const wikiLinks: BrainLink[] = [];
  for (const node of nodes) {
    for (const targetTitle of parseWikiLinks(node.content_md)) {
      const target = byTitle.get(targetTitle.toLowerCase()) ?? null;
      if (target && target.id === node.id) continue;
      const duplicateExplicit = explicitLinks.some(
        (e) =>
          e.source_node_id === node.id &&
          ((target && e.target_node_id === target.id) ||
            e.target_title.toLowerCase() === targetTitle.toLowerCase())
      );
      if (duplicateExplicit) continue;
      wikiLinks.push({
        id: `wl-${node.id}-${targetTitle.toLowerCase()}`,
        brain_id: brainId,
        source_node_id: node.id,
        target_node_id: target?.id ?? null,
        target_title: target?.title ?? targetTitle,
        link_type: "wikilink",
        label: null,
        created_at: node.updated_at,
      });
    }
  }

  for (const link of explicitLinks) {
    if (!link.target_node_id) {
      const resolved = byTitle.get(link.target_title.toLowerCase());
      if (resolved) link.target_node_id = resolved.id;
    }
  }

  const brainLinks = [...explicitLinks, ...wikiLinks];
  store.links = [...otherBrainLinks, ...brainLinks];

  const tags = new Set<string>();
  for (const n of nodes) {
    for (const t of n.tags) tags.add(t.toLowerCase());
  }

  const brain = store.brains.find((b) => b.id === brainId);
  if (brain) {
    brain.node_count = nodes.length;
    brain.link_count = brainLinks.length;
    brain.tag_count = tags.size;
  }
}

function savePreviewStore(store: PreviewStore) {
  try {
    localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Non-fatal
  }
}

// --- Public API ---

export async function listSecondBrains(): Promise<SecondBrain[]> {
  if (isTauriRuntime()) {
    return invoke<SecondBrain[]>("list_second_brains");
  }
  const store = loadPreviewStore();
  return store.brains;
}

export async function createSecondBrain(
  input: CreateSecondBrainInput
): Promise<SecondBrain> {
  if (isTauriRuntime()) {
    return invoke<SecondBrain>("create_second_brain", {
      name: input.name,
      description: input.description ?? "",
      accentColor: input.accent_color ?? "#e6c894",
      aiAccessEnabled: input.ai_access_enabled ?? true,
    });
  }
  const store = loadPreviewStore();
  const now = new Date().toISOString();
  const created: SecondBrain = {
    id: crypto.randomUUID(),
    name: input.name.trim() || "Untitled Brain",
    description: (input.description ?? "").trim(),
    accent_color: input.accent_color ?? "#e6c894",
    ai_access_enabled: input.ai_access_enabled ?? true,
    node_count: 0,
    link_count: 0,
    tag_count: 0,
    last_agent_activity_at: null,
    created_at: now,
    updated_at: now,
  };
  store.brains.unshift(created);
  savePreviewStore(store);
  return created;
}

export async function updateSecondBrain(
  input: UpdateSecondBrainInput
): Promise<SecondBrain> {
  if (isTauriRuntime()) {
    return invoke<SecondBrain>("update_second_brain", {
      id: input.id,
      name: input.name ?? null,
      description: input.description ?? null,
      accentColor: input.accent_color ?? null,
    });
  }
  const store = loadPreviewStore();
  const brain = store.brains.find((b) => b.id === input.id);
  if (!brain) throw new Error("Second Brain not found");
  if (typeof input.name === "string" && input.name.trim()) {
    brain.name = input.name.trim();
  }
  if (typeof input.description === "string") {
    brain.description = input.description.trim();
  }
  if (typeof input.accent_color === "string") {
    brain.accent_color = input.accent_color;
  }
  brain.updated_at = new Date().toISOString();
  savePreviewStore(store);
  return { ...brain };
}

export async function setSecondBrainAiAccess(
  brainId: string,
  enabled: boolean
): Promise<SecondBrain> {
  if (isTauriRuntime()) {
    return invoke<SecondBrain>("set_second_brain_ai_access", {
      brainId,
      enabled,
    });
  }
  const store = loadPreviewStore();
  const brain = store.brains.find((b) => b.id === brainId);
  if (!brain) throw new Error("Second Brain not found");
  brain.ai_access_enabled = enabled;
  brain.updated_at = new Date().toISOString();
  savePreviewStore(store);
  return { ...brain };
}

export async function deleteSecondBrain(brainId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("delete_second_brain", { brainId });
  }
  const store = loadPreviewStore();
  store.brains = store.brains.filter((b) => b.id !== brainId);
  store.nodes = store.nodes.filter((n) => n.brain_id !== brainId);
  store.links = store.links.filter((l) => l.brain_id !== brainId);
  delete store.settingsByBrain[brainId];
  savePreviewStore(store);
}

export async function getSecondBrainSnapshot(
  brainId: string
): Promise<SecondBrainSnapshot> {
  if (isTauriRuntime()) {
    return invoke<SecondBrainSnapshot>("get_second_brain_snapshot", { brainId });
  }
  const store = loadPreviewStore();
  recomputeBrainCounts(store, brainId);
  const brain = store.brains.find((b) => b.id === brainId);
  if (!brain) throw new Error("Second Brain not found");
  const settings = {
    ...DEFAULT_OBSIDIAN_GRAPH_SETTINGS,
    ...(store.settingsByBrain[brainId] ?? {}),
  };
  return {
    brain: { ...brain },
    nodes: store.nodes.filter((n) => n.brain_id === brainId),
    links: store.links.filter((l) => l.brain_id === brainId),
    settings,
  };
}

export async function createBrainNode(
  input: CreateBrainNodeInput
): Promise<BrainNode> {
  if (isTauriRuntime()) {
    return invoke<BrainNode>("create_brain_node", {
      brainId: input.brain_id,
      title: input.title,
      folderPath: input.folder_path ?? "",
      contentMd: input.content_md ?? "",
      tags: input.tags ?? null,
      color: input.color ?? null,
      pinnedX: input.pinned_x ?? null,
      pinnedY: input.pinned_y ?? null,
    });
  }
  const store = loadPreviewStore();
  const now = new Date().toISOString();
  const md = input.content_md ?? "";
  const mergedTags = Array.from(
    new Set([...(input.tags ?? []), ...parseInlineTags(md)])
  );
  const node: BrainNode = {
    id: crypto.randomUUID(),
    brain_id: input.brain_id,
    title: input.title.trim() || "Untitled Node",
    folder_path: (input.folder_path ?? "").trim(),
    content_md: md,
    excerpt: makeExcerpt(md),
    tags: mergedTags,
    attachments: parseAttachments(md),
    color: input.color ?? null,
    is_pinned: false,
    pinned_x: input.pinned_x ?? null,
    pinned_y: input.pinned_y ?? null,
    created_by: "user",
    created_at: now,
    updated_at: now,
  };
  store.nodes.push(node);
  recomputeBrainCounts(store, input.brain_id);
  const brain = store.brains.find((b) => b.id === input.brain_id);
  if (brain) brain.updated_at = now;
  savePreviewStore(store);
  return node;
}

export async function updateBrainNode(
  input: UpdateBrainNodeInput
): Promise<BrainNode> {
  if (isTauriRuntime()) {
    return invoke<BrainNode>("update_brain_node", {
      id: input.id,
      title: input.title ?? null,
      folderPath: input.folder_path ?? null,
      contentMd: input.content_md ?? null,
      tags: input.tags ?? null,
      color: input.color === undefined ? undefined : input.color,
      isPinned: input.is_pinned ?? null,
      pinnedX: input.pinned_x === undefined ? undefined : input.pinned_x,
      pinnedY: input.pinned_y === undefined ? undefined : input.pinned_y,
    });
  }
  const store = loadPreviewStore();
  const node = store.nodes.find((n) => n.id === input.id);
  if (!node) throw new Error("Node not found");
  if (typeof input.title === "string" && input.title.trim()) {
    node.title = input.title.trim();
  }
  if (typeof input.folder_path === "string") {
    node.folder_path = input.folder_path.trim();
  }
  if (typeof input.content_md === "string") {
    node.content_md = input.content_md;
    node.excerpt = makeExcerpt(input.content_md);
    node.attachments = parseAttachments(input.content_md);
  }
  const inline = parseInlineTags(node.content_md);
  if (Array.isArray(input.tags)) {
    node.tags = Array.from(new Set([...input.tags, ...inline]));
  } else {
    node.tags = Array.from(new Set([...node.tags, ...inline]));
  }
  if (input.color !== undefined) node.color = input.color;
  if (typeof input.is_pinned === "boolean") node.is_pinned = input.is_pinned;
  if (input.pinned_x !== undefined) node.pinned_x = input.pinned_x;
  if (input.pinned_y !== undefined) node.pinned_y = input.pinned_y;
  node.updated_at = new Date().toISOString();
  recomputeBrainCounts(store, node.brain_id);
  savePreviewStore(store);
  return { ...node };
}

export async function deleteBrainNode(nodeId: string): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("delete_brain_node", { nodeId });
  }
  const store = loadPreviewStore();
  const target = store.nodes.find((n) => n.id === nodeId);
  store.nodes = store.nodes.filter((n) => n.id !== nodeId);
  store.links = store.links.filter(
    (l) => l.source_node_id !== nodeId && l.target_node_id !== nodeId
  );
  if (target) recomputeBrainCounts(store, target.brain_id);
  savePreviewStore(store);
}

export async function connectBrainNodes(
  brainId: string,
  sourceNodeId: string,
  targetNodeId: string,
  label?: string | null
): Promise<BrainLink> {
  if (isTauriRuntime()) {
    return invoke<BrainLink>("connect_brain_nodes", {
      brainId,
      sourceNodeId,
      targetNodeId,
      label: label ?? null,
    });
  }
  const store = loadPreviewStore();
  const source = store.nodes.find((n) => n.id === sourceNodeId);
  const target = store.nodes.find((n) => n.id === targetNodeId);
  if (!source || !target) throw new Error("Source or target node not found");

  // Also append [[Target]] into source markdown if not already linked
  const wikiRef = `[[${target.title}]]`;
  if (!source.content_md.toLowerCase().includes(wikiRef.toLowerCase())) {
    source.content_md = source.content_md.trim()
      ? `${source.content_md.trimEnd()}\n\nRelated: ${wikiRef}`
      : `Related: ${wikiRef}`;
    source.excerpt = makeExcerpt(source.content_md);
  }

  const existing = store.links.find(
    (l) =>
      l.brain_id === brainId &&
      l.source_node_id === sourceNodeId &&
      l.target_node_id === targetNodeId
  );
  if (existing) {
    savePreviewStore(store);
    return existing;
  }

  const created: BrainLink = {
    id: crypto.randomUUID(),
    brain_id: brainId,
    source_node_id: sourceNodeId,
    target_node_id: targetNodeId,
    target_title: target.title,
    link_type: "manual",
    label: label ?? null,
    created_at: new Date().toISOString(),
  };
  store.links.push(created);
  recomputeBrainCounts(store, brainId);
  savePreviewStore(store);
  return created;
}

export async function disconnectBrainNodes(
  brainId: string,
  sourceNodeId: string,
  targetNodeIdOrTitle: string
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("disconnect_brain_nodes", {
      brainId,
      sourceNodeId,
      targetNodeIdOrTitle,
    });
  }
  const store = loadPreviewStore();
  const target = store.nodes.find((n) => n.id === targetNodeIdOrTitle);
  const targetTitle = target?.title ?? targetNodeIdOrTitle;
  const source = store.nodes.find((n) => n.id === sourceNodeId);
  if (source && targetTitle) {
    const escaped = targetTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    source.content_md = source.content_md.replace(
      new RegExp(`\\[\\[${escaped}(?:\\|[^\\]]+)?\\]\\]`, "gi"),
      targetTitle
    );
    source.excerpt = makeExcerpt(source.content_md);
  }
  store.links = store.links.filter(
    (l) =>
      !(
        l.brain_id === brainId &&
        l.source_node_id === sourceNodeId &&
        (l.target_node_id === targetNodeIdOrTitle ||
          l.target_title.toLowerCase() === targetTitle.toLowerCase())
      )
  );
  recomputeBrainCounts(store, brainId);
  savePreviewStore(store);
}

export async function saveBrainGraphSettings(
  brainId: string,
  settings: ObsidianGraphSettings
): Promise<ObsidianGraphSettings> {
  if (isTauriRuntime()) {
    return invoke<ObsidianGraphSettings>("save_brain_graph_settings", {
      brainId,
      settingsJson: JSON.stringify(settings),
    });
  }
  const store = loadPreviewStore();
  store.settingsByBrain[brainId] = settings;
  savePreviewStore(store);
  return settings;
}

export async function exportSecondBrainZip(
  brainId: string,
  brainName: string
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const safeBase =
    brainName.replace(/[<>:"/\\|?*]+/g, "-").trim() || "second-brain";
  const destPath = await save({
    defaultPath: `${safeBase}-second-brain.zip`,
    filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
  });
  if (!destPath) return null;
  return invoke<string>("export_second_brain_zip", { brainId, destPath });
}

// --- MCP Server Controls ---

export async function getMcpServerStatus(): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>("get_mcp_server_status");
  }
  const store = loadPreviewStore();
  const port = store.mcpPort || 38475;
  return {
    enabled: store.mcpEnabled,
    running: store.mcpEnabled,
    host: "127.0.0.1",
    port,
    http_base_url: `http://127.0.0.1:${port}`,
    stdio_script_path:
      "C:\\Users\\LocalUser\\AppData\\Local\\com.folionotes.desktop\\mcp\\folio-brain-mcp.mjs",
    total_requests: 0,
    last_request_at: null,
    last_client_name: null,
    last_error: null,
  };
}

export async function setMcpServerEnabled(
  enabled: boolean
): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>("set_mcp_server_enabled", { enabled });
  }
  const store = loadPreviewStore();
  store.mcpEnabled = enabled;
  savePreviewStore(store);
  return getMcpServerStatus();
}

export async function setMcpServerPort(port: number): Promise<McpServerStatus> {
  if (isTauriRuntime()) {
    return invoke<McpServerStatus>("set_mcp_server_port", { port });
  }
  const store = loadPreviewStore();
  store.mcpPort = port;
  savePreviewStore(store);
  return getMcpServerStatus();
}

export async function pingMcpServer(brainId: string): Promise<McpPingResult> {
  if (isTauriRuntime()) {
    return invoke<McpPingResult>("ping_mcp_server", { brainId });
  }
  const store = loadPreviewStore();
  const brain = store.brains.find((b) => b.id === brainId);
  if (!store.mcpEnabled) {
    return {
      ok: false,
      latency_ms: 0,
      brain_accessible: false,
      protocol_version: "2025-03-26",
      tools_count: 10,
      message: "Local MCP Server is turned OFF. Enable it in Step 1.",
    };
  }
  if (!brain || !brain.ai_access_enabled) {
    return {
      ok: true,
      latency_ms: 2,
      brain_accessible: false,
      protocol_version: "2025-03-26",
      tools_count: 10,
      message: `MCP Server is running, but AI access is turned OFF for "${brain?.name ?? "this brain"}".`,
    };
  }
  return {
    ok: true,
    latency_ms: 3,
    brain_accessible: true,
    protocol_version: "2025-03-26",
    tools_count: 10,
    message: `MCP Server ready · Scoped exclusively to "${brain.name}"`,
  };
}

export async function subscribeSecondBrainChanges(
  handler: (payload: SecondBrainChangedEvent) => void
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<SecondBrainChangedEvent>("second-brain-changed", (event) => {
      handler(event.payload);
    });
  }
  return () => {};
}
