import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Globe,
  X,
} from "lucide-react";
import { fetchLinkPreview, openExternalUrl } from "../lib/api";
import type { LinkPreview } from "../types";

export type ReferenceTarget = { kind: "web-link"; url: string; title?: string };

interface LinkPreviewSidebarProps {
  target: ReferenceTarget;
  onClose: () => void;
  onError: (msg: string) => void;
}

export function LinkPreviewSidebar({
  target,
  onClose,
  onError,
}: LinkPreviewSidebarProps) {
  const [width, setWidth] = useState(420);
  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [mode, setMode] = useState<"web" | "reader">("web");
  const [copied, setCopied] = useState(false);

  const draggingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setPreview(null);

    const url = target.url;
    (async () => {
      try {
        const result = await fetchLinkPreview(url);
        if (cancelled) return;
        setPreview(result);
        setMode(result.blocks_iframe ? "reader" : "web");
        setLoading(false);
      } catch {
        if (cancelled) return;
        setPreview({
          url,
          title: target.title || url,
          description: "",
          site_name: (() => {
            try {
              return new URL(url).hostname;
            } catch {
              return url;
            }
          })(),
          favicon_url: null,
          blocks_iframe: true,
          reader_paragraphs: [],
        });
        setMode("reader");
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [target, onError]);

  const startResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    const startX = e.clientX;
    const startW = width;

    const onMove = (ev: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(720, Math.max(320, startW + (startX - ev.clientX)));
      setWidth(next);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onError("Could not copy URL to clipboard");
    }
  };

  const handleOpenExternal = async (url: string) => {
    try {
      await openExternalUrl(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed to open in browser");
    }
  };

  const url = target.url;
  const displayTitle = preview?.title || target.title || url;

  return (
    <aside
      className="link-preview-sidebar"
      style={{ width }}
      aria-label="Link Preview"
      data-testid="link-preview-sidebar"
    >
      <div
        className="link-preview-resize-handle"
        onMouseDown={startResize}
        title="Drag to resize preview"
      />

      <header className="link-preview-header">
        <div className="link-preview-title-block">
          <div className="link-preview-title" title={displayTitle}>
            <span className="link-preview-title-text">{displayTitle}</span>
          </div>
          <div className="link-preview-url" title={url}>
            {url}
          </div>
        </div>

        <button
          type="button"
          className="dialog-close-btn"
          aria-label="Close link preview"
          onClick={onClose}
          data-testid="link-preview-close-btn"
        >
          <X size={15} />
        </button>
      </header>

      <div className="link-preview-controls">
        <div
          className="link-preview-mode-toggle"
          role="group"
          aria-label="Preview mode"
        >
          <button
            type="button"
            className={`search-scope-btn link-preview-mode-btn${mode === "web" ? " is-active" : ""}`}
            onClick={() => setMode("web")}
            data-testid="link-preview-mode-web"
          >
            <Globe size={12} />
            <span>Web</span>
          </button>
          <button
            type="button"
            className={`search-scope-btn link-preview-mode-btn${mode === "reader" ? " is-active" : ""}`}
            onClick={() => setMode("reader")}
            data-testid="link-preview-mode-reader"
          >
            <BookOpen size={12} />
            <span>Reader</span>
          </button>
        </div>

        <div className="link-preview-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void handleCopy(url)}
            title="Copy URL"
            data-testid="link-preview-copy-btn"
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => void handleOpenExternal(url)}
            title="Open in default browser"
            data-testid="link-preview-external-btn"
          >
            <ExternalLink size={13} />
            <span>Open</span>
          </button>
        </div>
      </div>

      <div className="link-preview-body">
        {loading ? (
          <div className="link-preview-loading">Loading preview…</div>
        ) : mode === "web" ? (
          <iframe
            src={url}
            title={displayTitle}
            className="link-preview-iframe"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            data-testid="link-preview-iframe"
          />
        ) : (
          <article
            className="link-preview-reader scroller"
            data-testid="link-preview-reader"
          >
            {preview?.site_name ? (
              <div className="reader-site-name">{preview.site_name}</div>
            ) : null}
            <h2 className="reader-title">{displayTitle}</h2>
            {preview?.description ? (
              <p className="reader-lead">{preview.description}</p>
            ) : null}
            {preview?.blocks_iframe ? (
              <div className="reader-notice">
                Showing Reader View because this site restricts embedded frames.
              </div>
            ) : null}
            {preview && preview.reader_paragraphs.length > 0 ? (
              <div className="reader-paragraphs">
                {preview.reader_paragraphs.map((para, idx) => (
                  <p key={idx}>{para}</p>
                ))}
              </div>
            ) : (
              <div className="reader-empty">
                <p>
                  No article text could be extracted from this address. You can
                  open it directly in your browser.
                </p>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleOpenExternal(url)}
                >
                  <ExternalLink size={13} />
                  Open in Browser
                </button>
              </div>
            )}
          </article>
        )}
      </div>
    </aside>
  );
}
