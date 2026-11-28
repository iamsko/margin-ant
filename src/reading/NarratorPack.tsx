import { open } from "@tauri-apps/plugin-dialog";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { Download, FolderOpen, RotateCcw, X } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { cleanSpeechError } from "./nativeSpeech";

export interface NarratorVoiceInfo {
  id: string;
  name: string;
  description: string;
  lang: string;
  engine: string;
}

export interface PackStatus {
  supported: boolean;
  installed: boolean;
  installing: boolean;
  stage: string;
  received: number;
  total: number;
  voices: NarratorVoiceInfo[];
}

export interface DownloadProgress {
  stage: string;
  received: number;
  total: number;
}

interface PackStoreSnapshot {
  pack: PackStatus | null;
  progress: DownloadProgress | null;
  installing: boolean;
  cancelling: boolean;
  error: string;
  lastSource: string | null;
  lastForce: boolean;
}

function normalizeVoices(raw: unknown): NarratorVoiceInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: NarratorVoiceInfo[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      out.push({
        id: item,
        name: item,
        description: "Offline neural narrator",
        lang: "en-US",
        engine: item.startsWith("piper:") ? "piper" : "kitten",
      });
    } else if (item && typeof item === "object" && typeof (item as NarratorVoiceInfo).id === "string") {
      const v = item as Partial<NarratorVoiceInfo> & { id: string };
      out.push({
        id: v.id,
        name: v.name || v.id,
        description: v.description || (v.id.startsWith("piper:") ? "Studio neural narrator" : "Offline neural narrator"),
        lang: v.lang || "en-US",
        engine: v.engine || (v.id.startsWith("piper:") ? "piper" : "kitten"),
      });
    }
  }
  return out;
}

function normalizeStatus(raw: PackStatus): PackStatus {
  return {
    supported: Boolean(raw.supported),
    installed: Boolean(raw.installed),
    installing: Boolean(raw.installing),
    stage: raw.stage || "",
    received: Number(raw.received) || 0,
    total: Number(raw.total) || 0,
    voices: normalizeVoices(raw.voices),
  };
}

// Module-level singleton store so closing/reopening the settings drawer never loses live install progress.
let snapshot: PackStoreSnapshot = {
  pack: null,
  progress: null,
  installing: false,
  cancelling: false,
  error: "",
  lastSource: null,
  lastForce: false,
};

const listeners = new Set<() => void>();
const installedCallbacks = new Set<() => void>();
let activeInstallPromise: Promise<void> | null = null;
let statusPollTimer: ReturnType<typeof setInterval> | null = null;
let initialFetchStarted = false;

function emit() {
  listeners.forEach(notify => notify());
}

function setStore(patch: Partial<PackStoreSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  emit();
}

function subscribeStore(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getStoreSnapshot(): PackStoreSnapshot {
  return snapshot;
}

function stopStatusPolling() {
  if (statusPollTimer !== null) {
    clearInterval(statusPollTimer);
    statusPollTimer = null;
  }
}

function ensureStatusPolling() {
  if (statusPollTimer !== null || !isTauri()) return;
  statusPollTimer = setInterval(() => {
    if (activeInstallPromise) {
      stopStatusPolling();
      return;
    }
    void fetchPackStatus().catch(() => {});
  }, 550);
}

async function fetchPackStatus(): Promise<PackStatus | null> {
  if (!isTauri()) return null;
  const raw = await invoke<PackStatus>("narrator_pack_status");
  const next = normalizeStatus(raw);
  const wasInstalled = Boolean(snapshot.pack?.installed);

  if (activeInstallPromise) {
    setStore({ pack: next });
  } else if (next.installing) {
    setStore({
      pack: next,
      installing: true,
      progress: {
        stage: next.stage || "Installing neural voices",
        received: next.received,
        total: next.total,
      },
    });
    ensureStatusPolling();
  } else {
    stopStatusPolling();
    setStore({
      pack: next,
      installing: false,
      cancelling: false,
      progress: null,
    });
  }

  if (!wasInstalled && next.installed) {
    installedCallbacks.forEach(cb => cb());
  }
  return next;
}

export async function listNarratorVoices(): Promise<NarratorVoiceInfo[]> {
  if (!isTauri()) return [];
  const next = await fetchPackStatus();
  return next ? next.voices : [];
}

export function installNarratorPack(source: string | null = null, force = false): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  if (activeInstallPromise) return activeInstallPromise;

  stopStatusPolling();
  setStore({
    error: "",
    installing: true,
    cancelling: false,
    lastSource: source,
    lastForce: force,
    progress: {
      stage: source ? "Verifying voice archive" : force ? "Repairing neural voices" : "Connecting",
      received: 0,
      total: 0,
    },
  });

  const channel = new Channel<DownloadProgress>();
  channel.onmessage = value => {
    setStore({
      installing: true,
      progress: {
        stage: value.stage || "Downloading neural voices",
        received: Number(value.received) || 0,
        total: Number(value.total) || 0,
      },
    });
  };

  const task = invoke<PackStatus>("install_narrator_pack", {
    progress: channel,
    source,
    force,
  })
    .then(raw => {
      const updated = normalizeStatus(raw);
      setStore({
        pack: updated,
        installing: false,
        cancelling: false,
        progress: null,
        error: "",
      });
      installedCallbacks.forEach(cb => cb());
    })
    .catch(reason => {
      const msg = cleanSpeechError(reason);
      const cancelled = msg === "Voice download was cancelled." || /cancelled/iu.test(msg);
      setStore({
        installing: false,
        cancelling: false,
        progress: null,
        error: cancelled ? "" : msg,
      });
      void fetchPackStatus().catch(() => {});
    })
    .finally(() => {
      activeInstallPromise = null;
    });

  activeInstallPromise = task;
  return task;
}

export async function cancelNarratorPackInstall(): Promise<void> {
  if (!isTauri() || !snapshot.installing) return;
  setStore({ cancelling: true });
  try {
    await invoke("cancel_narrator_pack_install");
  } catch {
    // Backend resets install state automatically when the worker stops.
  }
}

function formatTransfer(received: number, total: number): { detail: string; percent: number | null } {
  const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
  if (total > 0) {
    const clamped = Math.min(received, total);
    const percent = Math.min(100, Math.max(0, Math.round((clamped / total) * 100)));
    return { detail: `${mb(clamped)} / ${mb(total)} MB`, percent };
  }
  if (received > 0) {
    return { detail: `${mb(received)} MB transferred`, percent: null };
  }
  return { detail: "Offline runtime check", percent: null };
}

export function NarratorPackButton({ onInstalled }: { onInstalled: () => void }) {
  const state = useSyncExternalStore(subscribeStore, getStoreSnapshot);

  useEffect(() => {
    installedCallbacks.add(onInstalled);
    if (isTauri() && (!initialFetchStarted || !snapshot.pack)) {
      initialFetchStarted = true;
      void fetchPackStatus().catch(() => {});
    } else if (isTauri()) {
      void fetchPackStatus().catch(() => {});
    }
    return () => {
      installedCallbacks.delete(onInstalled);
    };
  }, [onInstalled]);

  if (!isTauri() || !state.pack?.supported) return null;

  const { pack, installing, cancelling, progress, error, lastSource, lastForce } = state;
  const kittenCount = pack.voices.filter(v => v.engine === "kitten").length;
  const readyCount = kittenCount || pack.voices.length || 10;

  async function choosePackArchive() {
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        title: "Import English neural voice pack",
        filters: [{ name: "Folio Voice Pack", extensions: ["foliovoice"] }],
      });
      if (typeof selected === "string" && selected.trim()) {
        await installNarratorPack(selected, false);
      }
    } catch (reason) {
      setStore({ error: cleanSpeechError(reason) });
    }
  }

  if (pack.installed && !installing) {
    return (
      <div className="narrator-pack narrator-pack-installed">
        <div className="narrator-pack-ready-row">
          <span className="narrator-pack-ready-status">
            <span className="narrator-pack-dot" aria-hidden="true" />
            <span>{readyCount} Neural Voices Ready</span>
          </span>
          <span className="narrator-pack-sep" aria-hidden="true">·</span>
          <button
            type="button"
            className="narrator-pack-link"
            onClick={() => void installNarratorPack(null, true)}
            title="Verify and repair offline neural voice files"
          >
            Repair
          </button>
        </div>
        {error && (
          <p role="alert" className="narrator-pack-alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (installing) {
    const stageLabel = cancelling
      ? "Cancelling download…"
      : progress?.stage || "Preparing neural voices";
    const { detail, percent } = formatTransfer(progress?.received ?? 0, progress?.total ?? 0);

    return (
      <div className="narrator-pack narrator-pack-active" aria-live="polite">
        <div className="narrator-pack-head">
          <strong className="narrator-pack-stage">{stageLabel}</strong>
          {percent !== null && <span className="narrator-pack-percent">{percent}%</span>}
        </div>
        <progress
          className="narrator-pack-progress"
          aria-label={stageLabel}
          value={percent !== null && progress ? progress.received : undefined}
          max={percent !== null && progress && progress.total > 0 ? progress.total : undefined}
        />
        <div className="narrator-pack-foot">
          <span className="narrator-pack-bytes">{detail}</span>
          <button
            type="button"
            className="narrator-pack-btn is-secondary is-compact"
            disabled={cancelling}
            onClick={() => void cancelNarratorPackInstall()}
          >
            <X size={13} aria-hidden="true" />
            <span>{cancelling ? "Stopping…" : "Cancel"}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="narrator-pack">
      <div className="narrator-pack-head">
        <strong>Neural Audiobook Voices</strong>
        <span className="narrator-pack-spec">Offline · CPU</span>
      </div>
      <p className="narrator-pack-copy">
        Download 10 natural English narrators powered locally by KittenTTS. Plays offline with shared pronunciation lexicon.
      </p>
      <div className="narrator-pack-actions">
        <button
          type="button"
          className="narrator-pack-btn is-primary"
          data-testid="install-narrator-pack"
          onClick={() => void installNarratorPack(error ? lastSource : null, error ? lastForce : false)}
        >
          {error ? <RotateCcw size={13} aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}
          <span>{error ? "Retry" : "Download voices"}</span>
        </button>
        <button
          type="button"
          className="narrator-pack-btn is-secondary"
          onClick={() => void choosePackArchive()}
        >
          <FolderOpen size={13} aria-hidden="true" />
          <span>Import .foliovoice</span>
        </button>
      </div>
      {error && (
        <p role="alert" className="narrator-pack-alert">
          {error}
        </p>
      )}
    </div>
  );
}
