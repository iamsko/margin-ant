import { AppSelect } from "../components/AppSelect";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  KeyRound,
  Lock,
  Play,
  Server,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import type { McpPingResult, McpServerStatus, SecondBrain } from "./types";

export type AgentTabId =
  | "claude-code"
  | "cursor"
  | "claude-desktop"
  | "codex"
  | "antigravity"
  | "http-stdio";

export const AGENT_TABS: readonly { id: AgentTabId; label: string; hint: string }[] = [
  { id: "claude-code", label: "Claude Code", hint: "CLI command" },
  { id: "cursor", label: "Cursor", hint: ".cursor/mcp.json" },
  { id: "claude-desktop", label: "Claude Desktop", hint: "claude_desktop_config.json" },
  { id: "codex", label: "Codex", hint: "~/.codex/config.toml" },
  { id: "antigravity", label: "Antigravity", hint: "mcp_config.json" },
  { id: "http-stdio", label: "HTTP / Stdio", hint: "Direct endpoint & Node bridge" },
];

export function sanitizeBrainSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "brain";
}

export function buildBrainMcpHttpUrl(mcpStatus: McpServerStatus, brainId: string): string {
  const base = (mcpStatus.http_base_url || `http://127.0.0.1:${mcpStatus.port || 38475}`).replace(
    /\/+$/,
    ""
  );
  const key = mcpStatus.access_key ? `?key=${mcpStatus.access_key}` : "";
  return `${base}/mcp/brain/${brainId}${key}`;
}

export function buildBrainStdioCommand(mcpStatus: McpServerStatus, brainId: string): string {
  const port = mcpStatus.port || 38475;
  return `node "${mcpStatus.stdio_script_path}" --brain "${brainId}" --port ${port}`;
}

export interface AgentConfigBlock {
  title: string;
  fileHint: string;
  transportLabel: string;
  primaryCode: string;
  altTransportLabel?: string;
  altCode?: string;
}

export function buildAgentConfigBlock(
  agent: AgentTabId,
  brain: SecondBrain,
  mcpStatus: McpServerStatus
): AgentConfigBlock {
  const slug = `folionotes-${sanitizeBrainSlug(brain.name)}`;
  const slugUnderscore = slug.replace(/-/g, "_");
  const url = buildBrainMcpHttpUrl(mcpStatus, brain.id);
  const port = String(mcpStatus.port || 38475);
  const scriptPath = mcpStatus.stdio_script_path;
  const stdioJson = JSON.stringify(
    {
      mcpServers: {
        [slug]: {
          command: "node",
          args: [scriptPath, "--brain", brain.id, "--port", port],
        },
      },
    },
    null,
    2
  );
  const httpJson = JSON.stringify(
    {
      mcpServers: {
        [slug]: {
          url,
        },
      },
    },
    null,
    2
  );

  switch (agent) {
    case "claude-code":
      return {
        title: "Claude Code CLI",
        fileHint: "Run in your terminal",
        transportLabel: "Streamable HTTP (Recommended)",
        primaryCode: `claude mcp add --transport http ${slug} ${url}`,
        altTransportLabel: "Node Stdio Bridge",
        altCode: `claude mcp add --transport stdio ${slug} -- node "${scriptPath}" --brain "${brain.id}" --port ${port}`,
      };
    case "cursor":
      return {
        title: "Cursor MCP Configuration",
        fileHint: ".cursor/mcp.json or ~/.cursor/mcp.json",
        transportLabel: "Streamable HTTP JSON",
        primaryCode: httpJson,
        altTransportLabel: "Node Stdio JSON",
        altCode: stdioJson,
      };
    case "claude-desktop":
      return {
        title: "Claude Desktop Configuration",
        fileHint: "%APPDATA%\\Claude\\claude_desktop_config.json",
        transportLabel: "Node Stdio Bridge (Native)",
        primaryCode: stdioJson,
        altTransportLabel: "Streamable HTTP JSON",
        altCode: httpJson,
      };
    case "codex":
      return {
        title: "OpenAI Codex Configuration",
        fileHint: "~/.codex/config.toml (or run: codex mcp add)",
        transportLabel: "TOML Streamable HTTP",
        primaryCode: `[mcp_servers.${slugUnderscore}]\nurl = ${JSON.stringify(url)}\n\n# Or via CLI:\n# codex mcp add ${slug} --url ${url}`,
        altTransportLabel: "TOML Node Stdio",
        altCode: `[mcp_servers.${slugUnderscore}]\ncommand = "node"\nargs = [${JSON.stringify(scriptPath)}, "--brain", ${JSON.stringify(brain.id)}, "--port", ${JSON.stringify(port)}]`,
      };
    case "antigravity":
      return {
        title: "Antigravity MCP Configuration",
        fileHint: "~/.gemini/config/mcp_config.json",
        transportLabel: "Streamable HTTP JSON",
        primaryCode: httpJson,
        altTransportLabel: "Node Stdio JSON",
        altCode: stdioJson,
      };
    case "http-stdio":
    default:
      return {
        title: "Direct Streamable HTTP & Stdio Endpoints",
        fileHint: "MCP Protocol 2025-03-26 · Loopback 127.0.0.1 only",
        transportLabel: "Brain-Scoped HTTP Endpoint",
        primaryCode: url,
        altTransportLabel: "Zero-Dependency Node Stdio Bridge",
        altCode: buildBrainStdioCommand(mcpStatus, brain.id),
      };
  }
}

export function buildStarterAgentPrompt(brain: SecondBrain, focusTopic: string): string {
  const customFocus = focusTopic.trim();
  const baseDomain = customFocus || brain.description?.trim() || brain.name;
  const mocTitle = customFocus || brain.name;

  return [
    `Connect to my FolioNotes Second Brain "${brain.name}" via the configured MCP server and build a deeply interconnected Markdown knowledge graph focused on: ${baseDomain}.`,
    ``,
    `Workflow:`,
    `1. Call \`get_brain_overview\` first to inspect existing folders, tags, and notes in "${brain.name}".`,
    `2. Create a central Map of Content note titled "00 - ${mocTitle} MOC" inside folder "MOCs" tagged with #moc that synthesizes the core pillars and links out to every cluster.`,
    `3. Populate rich, atomic Markdown notes organized into clean folders ("Concepts", "Research", "Syntheses") using \`batch_populate_brain\` or \`create_node\` + \`connect_nodes\`.`,
    `4. Cross-link concepts organically using Obsidian \`[[WikiLinks]]\` (2–5 meaningful links per note, e.g. \`[[Target Concept]]\` or \`[[Target Concept|contextual phrase]]\`) and semantic inline tags (#moc, #idea, #research, #synthesis).`,
    `5. Avoid orphan notes—ensure every concept connects cleanly into the graph topology with concise explanations, callouts (\`> [!NOTE]\`), and structured synthesis.`,
  ].join("\n");
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      document.body.removeChild(area);
      return true;
    } catch {
      return false;
    }
  }
}

export interface McpConnectModalProps {
  open: boolean;
  brains: SecondBrain[];
  initialBrainId?: string | null;
  mcpStatus: McpServerStatus;
  onToggleMcpServer: (enabled: boolean) => Promise<void>;
  onChangeMcpPort?: (port: number) => Promise<void>;
  onToggleBrainAiAccess: (brainId: string, enabled: boolean) => Promise<void>;
  onPingBrain: (brainId: string) => Promise<McpPingResult>;
  onClose: () => void;
}

export function McpConnectModal({
  open,
  brains,
  initialBrainId,
  mcpStatus,
  onToggleMcpServer,
  onChangeMcpPort,
  onToggleBrainAiAccess,
  onPingBrain,
  onClose,
}: McpConnectModalProps) {
  const [selectedBrainId, setSelectedBrainId] = useState<string>(
    initialBrainId || brains[0]?.id || ""
  );
  const [activeAgent, setActiveAgent] = useState<AgentTabId>("claude-code");
  const [useAltTransport, setUseAltTransport] = useState(false);
  const [focusTopic, setFocusTopic] = useState("");
  const [pingResult, setPingResult] = useState<McpPingResult | null>(null);
  const [pingBusy, setPingBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [portDraft, setPortDraft] = useState<string>(String(mcpStatus.port || 38475));
  const [editingPort, setEditingPort] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedBrainId(initialBrainId || "");
  }, [open, initialBrainId]);

  useEffect(() => {
    setPortDraft(String(mcpStatus.port || 38475));
  }, [mcpStatus.port]);

  useEffect(() => {
    setUseAltTransport(false);
  }, [activeAgent]);

  const selectedBrain = useMemo(
    () => brains.find((b) => b.id === selectedBrainId) ?? brains[0] ?? null,
    [brains, selectedBrainId]
  );

  const brainId = selectedBrain?.id;
  const accessible = selectedBrain?.ai_access_enabled;
  const currentRequest = useRef(0);
  const runVerification = useCallback(async () => {
    if (!brainId) return;
    const request = ++currentRequest.current;
    setPingBusy(true);
    try {
      const result = await onPingBrain(brainId);
      if (request === currentRequest.current) setPingResult(result);
    } catch (error) {
      if (request === currentRequest.current) setPingResult({
        ok: false, latency_ms: 0, brain_accessible: false, protocol_version: "",
        tools_count: 0, message: String(error),
      });
    } finally {
      if (request === currentRequest.current) setPingBusy(false);
    }
  }, [brainId, onPingBrain]);

  useEffect(() => {
    setPingResult(null);
    setPingBusy(false);
    if (open && accessible && mcpStatus.running) void runVerification();
    return () => { currentRequest.current++; };
  }, [open, accessible, mcpStatus.running, mcpStatus.port, runVerification]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const markCopied = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const configBlock = selectedBrain
    ? buildAgentConfigBlock(activeAgent, selectedBrain, mcpStatus)
    : null;
  const brainUrl = selectedBrain ? buildBrainMcpHttpUrl(mcpStatus, selectedBrain.id) : "";
  const starterPrompt = selectedBrain ? buildStarterAgentPrompt(selectedBrain, focusTopic) : "";
  const displayedCode =
    configBlock && useAltTransport && configBlock.altCode
      ? configBlock.altCode
      : configBlock?.primaryCode ?? "";

  const handleSavePort = async () => {
    if (!onChangeMcpPort) return;
    const parsed = Number.parseInt(portDraft, 10);
    if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) return;
    await onChangeMcpPort(parsed);
    setEditingPort(false);
  };

  return (
    <div
      className="sb-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="sb-modal sb-mcp-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Connect Agent via MCP"
        data-testid="mcp-connect-modal"
      >
        <header className="sb-modal-header">
          <div className="sb-modal-title-group">
            <span className="sb-eyebrow">
              <Terminal size={12} /> Model Context Protocol · Isolated Scope
            </span>
            <h2>Connect an AI Agent</h2>
          </div>
          <button
            type="button"
            className="sb-icon-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </header>

        <div className="sb-modal-body scroller">
          {brains.length === 0 ? (
            <div className="sb-empty-inline">
              <p>Create a Second Brain first to generate an isolated MCP endpoint for your agent.</p>
            </div>
          ) : (
            selectedBrain && (
              <>
                {/* Target Brain Picker + Isolation Guarantee */}
                <section className="sb-mcp-scope-bar">
                  <div className="sb-mcp-scope-field">
                    <label htmlFor="sb-mcp-target-select">Target Second Brain</label>
                    <AppSelect
                      id="sb-mcp-target-select"
                      className="sb-select"
                      value={selectedBrain.id}
                      onChange={(e) => setSelectedBrainId(e.target.value)}
                      data-testid="mcp-target-brain-select"
                    >
                      {brains.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} {b.ai_access_enabled ? "(AI ON)" : "(AI OFF)"}
                        </option>
                      ))}
                    </AppSelect>
                  </div>
                  <div className="sb-mcp-isolation-note">
                    <Lock size={13} />
                    <span>
                      Your agent only sees <strong>{selectedBrain.name}</strong> — never your other
                      FolioNotes spaces or turned-off brains.
                    </span>
                  </div>
                </section>

                {/* Step 1: Live System & Brain Access Health Check */}
                <section className="sb-mcp-section">
                  <div className="sb-mcp-section-head">
                    <span className="sb-step-index">01</span>
                    <h3>Verify MCP Server &amp; Brain Access</h3>
                  </div>

                  <div className="sb-check-grid">
                    <div className="sb-check-row">
                      <div className="sb-check-meta">
                        <Server size={14} />
                        <div>
                          <div className="sb-check-label">
                            Local MCP Server
                            <span
                              className={`sb-status-pill ${
                                mcpStatus.running ? "is-online" : "is-offline"
                              }`}
                            >
                              <span className="sb-status-dot" />
                              {mcpStatus.running
                                ? `Running · ${mcpStatus.host}:${mcpStatus.port}`
                                : "Stopped"}
                            </span>
                          </div>
                          <p className="sb-check-sub">
                            Bound strictly to loopback <code>127.0.0.1</code>.
                            {onChangeMcpPort && !editingPort && (
                              <button
                                type="button"
                                className="sb-inline-link"
                                onClick={() => setEditingPort(true)}
                              >
                                Change port
                              </button>
                            )}
                          </p>
                          {editingPort && onChangeMcpPort && (
                            <div className="sb-port-editor">
                              <input
                                type="number"
                                min={1024}
                                max={65535}
                                value={portDraft}
                                onChange={(e) => setPortDraft(e.target.value)}
                                className="sb-input is-compact"
                                aria-label="MCP Port"
                              />
                              <button
                                type="button"
                                className="sb-btn is-subtle is-sm"
                                onClick={() => void handleSavePort()}
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                className="sb-btn is-ghost is-sm"
                                onClick={() => {
                                  setEditingPort(false);
                                  setPortDraft(String(mcpStatus.port || 38475));
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="sb-check-actions">
                        {!mcpStatus.running && (
                          <button
                            type="button"
                            className="sb-btn is-primary is-sm"
                            onClick={() => void onToggleMcpServer(true)}
                          >
                            Turn On Server
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={mcpStatus.enabled}
                          aria-label="Master MCP Server switch"
                          className={`sb-switch ${mcpStatus.enabled ? "is-on" : ""}`}
                          onClick={() => void onToggleMcpServer(!mcpStatus.enabled)}
                        >
                          <span className="sb-switch-thumb" />
                        </button>
                      </div>
                    </div>

                    <div className="sb-check-row">
                      <div className="sb-check-meta">
                        <KeyRound size={14} />
                        <div>
                          <div className="sb-check-label">
                            AI Access for &ldquo;{selectedBrain.name}&rdquo;
                            <span
                              className={`sb-status-pill ${
                                selectedBrain.ai_access_enabled ? "is-online" : "is-offline"
                              }`}
                            >
                              {selectedBrain.ai_access_enabled ? "ON" : "OFF"}
                            </span>
                          </div>
                          <p className="sb-check-sub">
                            Turning this off immediately blocks MCP reads and writes to this brain.
                          </p>
                        </div>
                      </div>
                      <div className="sb-check-actions">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={selectedBrain.ai_access_enabled}
                          aria-label={`AI access for ${selectedBrain.name}`}
                          className={`sb-switch ${selectedBrain.ai_access_enabled ? "is-on" : ""}`}
                          onClick={() =>
                            void onToggleBrainAiAccess(
                              selectedBrain.id,
                              !selectedBrain.ai_access_enabled
                            )
                          }
                        >
                          <span className="sb-switch-thumb" />
                        </button>
                      </div>
                    </div>

                    <div className="sb-verify-bar">
                      <button
                        type="button"
                        className="sb-btn is-subtle is-sm"
                        onClick={() => void runVerification()}
                        disabled={pingBusy}
                        data-testid="mcp-verify-connection-btn"
                      >
                        {pingBusy ? <Activity size={13} /> : <Play size={13} />}
                        {pingBusy ? "Verifying…" : "Verify Connection"}
                      </button>

                      {pingResult && (
                        <div
                          className={`sb-verify-badge ${
                            pingResult.ok && pingResult.brain_accessible
                              ? "is-verified"
                              : "is-warn"
                          }`}
                          data-testid="mcp-verify-result"
                        >
                          {pingResult.ok && pingResult.brain_accessible ? (
                            <>
                              <ShieldCheck size={14} />
                              <span>
                                Verified · Protocol {pingResult.protocol_version} ·{" "}
                                {pingResult.latency_ms}ms · Scoped only to &ldquo;
                                {selectedBrain.name}&rdquo;
                              </span>
                            </>
                          ) : (
                            <span>{pingResult.message}</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </section>

                {/* Step 2: Agent Selector + Brain-Scoped Config */}
                <section className="sb-mcp-section">
                  <div className="sb-mcp-section-head">
                    <span className="sb-step-index">02</span>
                    <h3>Configure Your MCP Client</h3>
                  </div>

                  <div className="sb-url-strip">
                    <div className="sb-url-strip-label">Brain MCP URL</div>
                    <code className="sb-url-code">{brainUrl}</code>
                    <button
                      type="button"
                      className="sb-btn is-subtle is-sm"
                      onClick={() => void markCopied("url", brainUrl)}
                      data-testid="mcp-copy-url-btn"
                    >
                      {copiedKey === "url" ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === "url" ? "Copied" : "Copy URL"}
                    </button>
                  </div>

                  <div className="sb-agent-tabs" role="tablist" aria-label="Select MCP agent">
                    {AGENT_TABS.map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={activeAgent === tab.id}
                        className={`sb-agent-tab ${activeAgent === tab.id ? "is-active" : ""}`}
                        onClick={() => setActiveAgent(tab.id)}
                        data-testid={`mcp-tab-${tab.id}`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {configBlock && (
                    <div className="sb-code-card">
                      <div className="sb-code-card-head">
                        <div className="sb-code-card-meta">
                          <strong>{configBlock.title}</strong>
                          <span>{configBlock.fileHint}</span>
                        </div>
                        <div className="sb-code-card-actions">
                          {configBlock.altCode && (
                            <div className="sb-transport-pill-group">
                              <button
                                type="button"
                                className={`sb-mini-tab ${!useAltTransport ? "is-active" : ""}`}
                                onClick={() => setUseAltTransport(false)}
                              >
                                {configBlock.transportLabel}
                              </button>
                              <button
                                type="button"
                                className={`sb-mini-tab ${useAltTransport ? "is-active" : ""}`}
                                onClick={() => setUseAltTransport(true)}
                              >
                                {configBlock.altTransportLabel}
                              </button>
                            </div>
                          )}
                          <button
                            type="button"
                            className="sb-btn is-primary is-sm"
                            onClick={() => void markCopied("config", displayedCode)}
                            data-testid="mcp-copy-config-btn"
                          >
                            {copiedKey === "config" ? <Check size={13} /> : <Copy size={13} />}
                            {copiedKey === "config" ? "Copied" : "Copy Config"}
                          </button>
                        </div>
                      </div>
                      <pre className="sb-code-pre">
                        <code>{displayedCode}</code>
                      </pre>
                    </div>
                  )}
                </section>

                {/* Step 3: Ready-to-Copy Agent Starter Prompt */}
                <section className="sb-mcp-section">
                  <div className="sb-mcp-section-head">
                    <span className="sb-step-index">03</span>
                    <h3>Starter Prompt for Your Agent</h3>
                  </div>

                  <div className="sb-prompt-focus-row">
                    <label htmlFor="sb-modal-focus-topic">Optional focus or research domain</label>
                    <input
                      id="sb-modal-focus-topic"
                      type="text"
                      className="sb-input"
                      placeholder={`e.g. Distributed consensus protocols, ${selectedBrain.name}…`}
                      value={focusTopic}
                      onChange={(e) => setFocusTopic(e.target.value)}
                    />
                  </div>

                  <div className="sb-code-card">
                    <div className="sb-code-card-head">
                      <div className="sb-code-card-meta">
                        <strong>Agent Instructions</strong>
                        <span>
                          Uses <code>get_brain_overview</code>, <code>batch_populate_brain</code>,{" "}
                          <code>[[WikiLinks]]</code>, and <code>#moc</code> clusters
                        </span>
                      </div>
                      <button
                        type="button"
                        className="sb-btn is-primary is-sm"
                        onClick={() => void markCopied("prompt", starterPrompt)}
                        data-testid="mcp-copy-prompt-btn"
                      >
                        {copiedKey === "prompt" ? <Check size={13} /> : <Copy size={13} />}
                        {copiedKey === "prompt" ? "Copied Prompt" : "Copy Prompt"}
                      </button>
                    </div>
                    <pre className="sb-code-pre is-prompt">
                      <code>{starterPrompt}</code>
                    </pre>
                  </div>
                </section>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}
