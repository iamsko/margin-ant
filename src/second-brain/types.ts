export interface SecondBrain {
  id: string;
  name: string;
  description: string;
  accent_color: string;
  ai_access_enabled: boolean;
  node_count: number;
  link_count: number;
  tag_count: number;
  last_agent_activity_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BrainNode {
  id: string;
  brain_id: string;
  title: string;
  folder_path: string;
  content_md: string;
  excerpt: string;
  tags: string[];
  attachments: string[];
  color: string | null;
  is_pinned: boolean;
  pinned_x: number | null;
  pinned_y: number | null;
  created_by: "user" | "agent";
  created_at: string;
  updated_at: string;
}

export interface BrainLink {
  id: string;
  brain_id: string;
  source_node_id: string;
  target_node_id: string | null;
  target_title: string;
  link_type: "wikilink" | "manual" | "agent";
  label: string | null;
  created_at: string;
}

export interface ObsidianColorGroup {
  id: string;
  query: string;
  color: string;
}

export interface ObsidianGraphSettings {
  // Filters
  searchQuery: string;
  showTags: boolean;
  showAttachments: boolean;
  existingFilesOnly: boolean;
  showOrphans: boolean;
  // Color Groups
  groups: ObsidianColorGroup[];
  // Display
  showArrows: boolean;
  textFadeThreshold: number;
  nodeSizeMultiplier: number;
  linkThicknessMultiplier: number;
  // Forces
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
  // Local Graph
  localGraphEnabled: boolean;
  localGraphDepth: number;
}

export interface SecondBrainSnapshot {
  brain: SecondBrain;
  nodes: BrainNode[];
  links: BrainLink[];
  settings: ObsidianGraphSettings;
}

export interface CreateSecondBrainInput {
  name: string;
  description?: string;
  accent_color?: string;
  ai_access_enabled?: boolean;
}

export interface UpdateSecondBrainInput {
  id: string;
  name?: string;
  description?: string;
  accent_color?: string;
}

export interface CreateBrainNodeInput {
  brain_id: string;
  title: string;
  folder_path?: string;
  content_md?: string;
  tags?: string[];
  color?: string | null;
  pinned_x?: number | null;
  pinned_y?: number | null;
}

export interface UpdateBrainNodeInput {
  id: string;
  title?: string;
  folder_path?: string;
  content_md?: string;
  tags?: string[];
  color?: string | null;
  is_pinned?: boolean;
  pinned_x?: number | null;
  pinned_y?: number | null;
}

export interface McpServerStatus {
  enabled: boolean;
  running: boolean;
  host: string;
  port: number;
  http_base_url: string;
  stdio_script_path: string;
  /** Private key agents send with every request. */
  access_key?: string;
  total_requests: number;
  last_request_at: string | null;
  last_client_name: string | null;
  last_error: string | null;
}

export interface McpPingResult {
  ok: boolean;
  latency_ms: number;
  brain_accessible: boolean;
  protocol_version: string;
  tools_count: number;
  message: string;
}

export interface SecondBrainChangedEvent {
  brain_id: string;
  source: "user" | "mcp";
  action: string;
}

export const DEFAULT_OBSIDIAN_GRAPH_SETTINGS: ObsidianGraphSettings = {
  searchQuery: "",
  showTags: false,
  showAttachments: false,
  existingFilesOnly: false,
  showOrphans: true,
  groups: [
    { id: "grp-moc", query: "tag:#moc", color: "#e6c894" },
    { id: "grp-research", query: "path:Research", color: "#7aa2f7" },
    { id: "grp-idea", query: "tag:#idea", color: "#9ece6a" },
  ],
  showArrows: false,
  textFadeThreshold: -0.4,
  nodeSizeMultiplier: 1.0,
  linkThicknessMultiplier: 1.0,
  centerForce: 0.45,
  repelForce: 185,
  linkForce: 0.65,
  linkDistance: 115,
  localGraphEnabled: false,
  localGraphDepth: 1,
};

export const BRAIN_ACCENT_PALETTE = [
  { id: "champagne", label: "Synaptic Gold", hex: "#e6c894" },
  { id: "cobalt", label: "Cortical Blue", hex: "#7aa2f7" },
  { id: "sage", label: "Dendrite Sage", hex: "#8bd5ca" },
  { id: "iris", label: "Axon Violet", hex: "#b49bf8" },
  { id: "ember", label: "Myelin Amber", hex: "#e09f67" },
] as const;
