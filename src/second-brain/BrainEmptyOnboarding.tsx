import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Check,
  Copy,
  KeyRound,
  Lock,
  PanelLeftOpen,
  Play,
  Server,
  ShieldCheck,
} from "lucide-react";
import {
  AGENT_TABS,
  buildAgentConfigBlock,
  buildBrainMcpHttpUrl,
  buildStarterAgentPrompt,
  copyTextToClipboard,
  type AgentTabId,
} from "./McpConnectModal";
import type { McpPingResult, McpServerStatus, SecondBrain } from "./types";

export interface BrainEmptyOnboardingProps {
  brain: SecondBrain;
  mcpStatus: McpServerStatus;
  onToggleMcpServer: (enabled: boolean) => Promise<void>;
  onToggleBrainAiAccess: (enabled: boolean) => Promise<void>;
  onPingBrain: () => Promise<McpPingResult>;
  onDismissToManualStudio: () => void;
}

export function BrainEmptyOnboarding({
  brain,
  mcpStatus,
  onToggleMcpServer,
  onToggleBrainAiAccess,
  onPingBrain,
  onDismissToManualStudio,
}: BrainEmptyOnboardingProps) {
  const [activeAgent, setActiveAgent] = useState<AgentTabId>("claude-code");
  const [useAltTransport, setUseAltTransport] = useState(false);
  const [focusTopic, setFocusTopic] = useState("");
  const [pingResult, setPingResult] = useState<McpPingResult | null>(null);
  const [pingBusy, setPingBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    setUseAltTransport(false);
  }, [activeAgent]);

  const runVerification = useCallback(async () => {
    setPingBusy(true);
    try {
      const res = await onPingBrain();
      setPingResult(res);
    } finally {
      setPingBusy(false);
    }
  }, [onPingBrain]);

  useEffect(() => {
    if (mcpStatus.running && brain.ai_access_enabled) {
      void runVerification();
    } else {
      setPingResult(null);
    }
  }, [brain.id, mcpStatus.running, brain.ai_access_enabled, runVerification]);

  const markCopied = async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    if (!ok) return;
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const brainUrl = buildBrainMcpHttpUrl(mcpStatus, brain.id);
  const configBlock = buildAgentConfigBlock(activeAgent, brain, mcpStatus);
  const displayedCode =
    useAltTransport && configBlock.altCode ? configBlock.altCode : configBlock.primaryCode;
  const starterPrompt = buildStarterAgentPrompt(brain, focusTopic);

  return (
    <div className="sb-onboarding-overlay" data-testid="brain-empty-onboarding">
      <div className="sb-onboarding-card scroller">
        <header className="sb-onboarding-header">
          <div className="sb-onboarding-eyebrow">
            <span
              className="sb-brain-swatch-dot"
              style={{ backgroundColor: brain.accent_color || "#e6c894" }}
            />
            <span>Blank Second Brain · Ready for Agent Synthesis</span>
          </div>
          <h2>Initialize &ldquo;{brain.name}&rdquo;</h2>
          <p>
            Verify your local MCP bridge, connect your preferred AI agent, and hand it the starter
            prompt below. Nodes and synaptic links will materialize live on this graph as your agent
            writes.
          </p>
        </header>

        {/* Step 1 — Verify MCP System */}
        <section className="sb-onboarding-step" data-testid="onboarding-step-1">
          <div className="sb-onboarding-step-title">
            <span className="sb-step-index">01</span>
            <h3>Verify MCP System</h3>
          </div>

          <div className="sb-check-grid">
            <div className="sb-check-row">
              <div className="sb-check-meta">
                <Server size={14} />
                <div>
                  <div className="sb-check-label">
                    Local MCP Server
                    <span
                      className={`sb-status-pill ${mcpStatus.running ? "is-online" : "is-offline"}`}
                    >
                      <span className="sb-status-dot" />
                      {mcpStatus.running
                        ? `Running · ${mcpStatus.host}:${mcpStatus.port}`
                        : "Stopped"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="sb-check-actions">
                {!mcpStatus.running ? (
                  <button
                    type="button"
                    className="sb-btn is-primary is-sm"
                    onClick={() => void onToggleMcpServer(true)}
                    data-testid="onboarding-turn-on-server-btn"
                  >
                    Turn On Server
                  </button>
                ) : (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={mcpStatus.enabled}
                    aria-label="Local MCP Server switch"
                    className={`sb-switch ${mcpStatus.enabled ? "is-on" : ""}`}
                    onClick={() => void onToggleMcpServer(!mcpStatus.enabled)}
                  >
                    <span className="sb-switch-thumb" />
                  </button>
                )}
              </div>
            </div>

            <div className="sb-check-row">
              <div className="sb-check-meta">
                <KeyRound size={14} />
                <div>
                  <div className="sb-check-label">
                    This Brain&apos;s AI Access
                    <span
                      className={`sb-status-pill ${
                        brain.ai_access_enabled ? "is-online" : "is-offline"
                      }`}
                    >
                      {brain.ai_access_enabled ? "ON" : "OFF"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="sb-check-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={brain.ai_access_enabled}
                  aria-label={`AI access for ${brain.name}`}
                  className={`sb-switch ${brain.ai_access_enabled ? "is-on" : ""}`}
                  onClick={() => void onToggleBrainAiAccess(!brain.ai_access_enabled)}
                  data-testid="onboarding-brain-ai-switch"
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
                data-testid="onboarding-verify-btn"
              >
                {pingBusy ? <Activity size={13} /> : <Play size={13} />}
                {pingBusy ? "Testing…" : "Verify Connection"}
              </button>

              {pingResult && (
                <div
                  className={`sb-verify-badge ${
                    pingResult.ok && pingResult.brain_accessible ? "is-verified" : "is-warn"
                  }`}
                  data-testid="onboarding-verify-badge"
                >
                  {pingResult.ok && pingResult.brain_accessible ? (
                    <>
                      <ShieldCheck size={14} />
                      <span>
                        ✓ Verified · Protocol {pingResult.protocol_version} · Scoped only to &ldquo;
                        {brain.name}&rdquo;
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

        {/* Step 2 — Connect Your Agent via MCP */}
        <section className="sb-onboarding-step" data-testid="onboarding-step-2">
          <div className="sb-onboarding-step-title">
            <span className="sb-step-index">02</span>
            <h3>Connect Your Agent via MCP</h3>
          </div>

          <div className="sb-url-strip">
            <div className="sb-url-strip-label">Brain Endpoint</div>
            <code className="sb-url-code">{brainUrl}</code>
            <button
              type="button"
              className="sb-btn is-subtle is-sm"
              onClick={() => void markCopied("url", brainUrl)}
              data-testid="onboarding-copy-url-btn"
            >
              {copiedKey === "url" ? <Check size={13} /> : <Copy size={13} />}
              {copiedKey === "url" ? "Copied" : "Copy URL"}
            </button>
          </div>

          <div className="sb-agent-tabs" role="tablist" aria-label="Agent configuration tabs">
            {AGENT_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeAgent === tab.id}
                className={`sb-agent-tab ${activeAgent === tab.id ? "is-active" : ""}`}
                onClick={() => setActiveAgent(tab.id)}
                data-testid={`onboarding-agent-tab-${tab.id}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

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
                  data-testid="onboarding-copy-config-btn"
                >
                  {copiedKey === "config" ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === "config" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <pre className="sb-code-pre">
              <code>{displayedCode}</code>
            </pre>
          </div>

          <p className="sb-isolation-reassurance">
            <Lock size={12} />
            <span>
              Your agent only sees <strong>{brain.name}</strong> — never your other FolioNotes
              spaces or turned-off brains.
            </span>
          </p>
        </section>

        {/* Step 3 — Give This Prompt to Your Agent */}
        <section className="sb-onboarding-step" data-testid="onboarding-step-3">
          <div className="sb-onboarding-step-title">
            <span className="sb-step-index">03</span>
            <h3>Give This Prompt to Your Agent</h3>
          </div>

          <div className="sb-prompt-focus-row">
            <label htmlFor="sb-onboarding-focus-input">
              Focus topic <span className="sb-muted-inline">(optional — tailors prompt live)</span>
            </label>
            <input
              id="sb-onboarding-focus-input"
              type="text"
              className="sb-input"
              placeholder={`e.g. Neuroscience of memory consolidation, ${brain.name}…`}
              value={focusTopic}
              onChange={(e) => setFocusTopic(e.target.value)}
              data-testid="onboarding-focus-input"
            />
          </div>

          <div className="sb-code-card">
            <div className="sb-code-card-head">
              <div className="sb-code-card-meta">
                <strong>Starter Agent Prompt</strong>
                <span>Copy and paste into Claude Code, Cursor, Codex, or Antigravity</span>
              </div>
              <button
                type="button"
                className="sb-btn is-primary is-sm"
                onClick={() => void markCopied("prompt", starterPrompt)}
                data-testid="onboarding-copy-prompt-btn"
              >
                {copiedKey === "prompt" ? <Check size={13} /> : <Copy size={13} />}
                {copiedKey === "prompt" ? "Copied Prompt" : "Copy Starter Prompt"}
              </button>
            </div>
            <pre className="sb-code-pre is-prompt">
              <code>{starterPrompt}</code>
            </pre>
          </div>
        </section>

        <footer className="sb-onboarding-footer">
          <button
            type="button"
            className="sb-manual-fallback-btn"
            onClick={onDismissToManualStudio}
            data-testid="onboarding-open-manual-studio-btn"
          >
            <PanelLeftOpen size={14} />
            <span>Or open the top-left Studio menu to write notes manually</span>
          </button>
        </footer>
      </div>
    </div>
  );
}
