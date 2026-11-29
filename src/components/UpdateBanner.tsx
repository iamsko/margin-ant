import { useSyncExternalStore } from "react";
import { ArrowDownToLine, ExternalLink, X } from "lucide-react";
import {
  dismissUpdateForSession,
  getUpdateSnapshot,
  installAvailableUpdate,
  openReleasesPage,
  skipCurrentUpdateVersion,
  subscribeUpdateStore,
} from "../lib/updater";
import "../styles/updater.css";

interface UpdateBannerProps {
  onBeforeRestart?: () => Promise<void>;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function summarizeReleaseNotes(notes: string | null): string {
  if (!notes) return "A new release of Margin Ant is ready to download and install.";
  const firstMeaningful = notes
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^#+\s*/, "")
        .replace(/^[-*]\s*/, "")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim()
    )
    .find((line) => line.length > 0);
  if (!firstMeaningful) {
    return "A new release of Margin Ant is ready to download and install.";
  }
  return firstMeaningful.length > 130
    ? `${firstMeaningful.slice(0, 130).trimEnd()}…`
    : firstMeaningful;
}

export function UpdateBanner({ onBeforeRestart }: UpdateBannerProps) {
  const snapshot = useSyncExternalStore(
    subscribeUpdateStore,
    getUpdateSnapshot
  );

  const { status, info, progress, error, statusMessage, dismissedForSession, skippedTag } =
    snapshot;

  const isBusy = status === "downloading" || status === "restarting";
  const isSaved = status === "saved-to-downloads";

  if (!info || !info.updateAvailable) return null;
  if (!isBusy && !isSaved) {
    if (dismissedForSession) return null;
    if (info.tagName && info.tagName === skippedTag) return null;
  }

  const versionLabel = info.latestVersion || info.tagName || "New version";
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.received / progress.total) * 100))
      : null;

  return (
    <aside
      className="sko-update-banner"
      role="region"
      aria-label="Application update available"
      data-testid="update-banner"
    >
      <div className="sko-update-head">
        <div className="sko-update-title-row">
          <span className="sko-update-pill">New release</span>
          <strong>Margin Ant {versionLabel}</strong>
        </div>
        {!isBusy && (
          <button
            type="button"
            className="sko-update-close"
            onClick={dismissUpdateForSession}
            aria-label="Remind me later"
            title="Remind me later"
          >
            <X size={15} />
          </button>
        )}
      </div>

      <p className="sko-update-summary">
        {isSaved || status === "restarting"
          ? statusMessage
          : summarizeReleaseNotes(info.releaseNotes)}
      </p>

      {progress && (
        <div className="sko-update-progress">
          <div className="sko-update-progress-meta">
            <span>{progress.stage}</span>
            <span>
              {progress.total > 0
                ? `${formatMegabytes(progress.received)} / ${formatMegabytes(progress.total)}${pct !== null ? ` · ${pct}%` : ""}`
                : formatMegabytes(progress.received)}
            </span>
          </div>
          <progress
            value={progress.total > 0 ? progress.received : undefined}
            max={progress.total > 0 ? progress.total : 1}
          />
        </div>
      )}

      {error && (
        <p className="sko-update-error" role="alert">
          {error}
        </p>
      )}

      {!isSaved && status !== "restarting" && (
        <div className="sko-update-actions">
          <button
            type="button"
            className="sko-update-primary"
            disabled={isBusy}
            onClick={() => void installAvailableUpdate(onBeforeRestart)}
            data-testid="update-install-btn"
          >
            <ArrowDownToLine size={14} />
            <span>
              {isBusy
                ? "Updating…"
                : info.downloadUrl
                  ? "Update & restart"
                  : "Download release"}
            </span>
          </button>
          <button
            type="button"
            className="sko-update-link"
            disabled={isBusy}
            onClick={() => void openReleasesPage(info.releaseUrl)}
          >
            <span>Release notes</span>
            <ExternalLink size={12} />
          </button>
          <button
            type="button"
            className="sko-update-skip"
            disabled={isBusy}
            onClick={skipCurrentUpdateVersion}
          >
            Skip
          </button>
        </div>
      )}
    </aside>
  );
}
