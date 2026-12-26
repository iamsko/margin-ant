import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import {
  isPermissionGranted,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openExternalUrl } from "./api";
import { getAllWindows } from "@tauri-apps/api/window";
import { flushEditors } from "./windowCloseSave";
import { runUpdate, type InstallResult } from "./updateFlow";

export const APP_VERSION = "0.1.0-beta.4";
export const DOWNLOAD_PAGE_URL = "https://marginant.com/download";
const SKIPPED_TAG_KEY = "sko.update.skipped-tag";
const NOTIFIED_TAG_KEY = "sko.update.notified-tag";
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // Every 6 hours

export interface ReleaseUpdateCheck {
  currentVersion: string;
  updateAvailable: boolean;
  latestVersion: string | null;
  tagName: string | null;
  releaseName: string | null;
  releaseNotes: string | null;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  assetSha256: string | null;
  isPrerelease: boolean;
  publishedAt: string | null;
}

export interface UpdateProgress {
  stage: string;
  received: number;
  total: number;
}

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "restarting"
  | "saved-to-downloads"
  | "error";

export interface UpdateStateSnapshot {
  status: UpdateStatus;
  info: ReleaseUpdateCheck | null;
  progress: UpdateProgress | null;
  statusMessage: string;
  error: string;
  dismissedForSession: boolean;
  skippedTag: string;
  lastCheckedAt: string | null;
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Optional in restricted sessions
  }
}

let state: UpdateStateSnapshot = {
  status: "idle",
  info: null,
  progress: null,
  statusMessage: "",
  error: "",
  dismissedForSession: false,
  skippedTag: readStorage(SKIPPED_TAG_KEY),
  lastCheckedAt: null,
};

const listeners = new Set<() => void>();
let checkInFlight: Promise<ReleaseUpdateCheck | null> | null = null;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function patchState(partial: Partial<UpdateStateSnapshot>) {
  state = { ...state, ...partial };
  emit();
}

export function subscribeUpdateStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getUpdateSnapshot(): UpdateStateSnapshot {
  return state;
}

async function notifyDesktopOnce(info: ReleaseUpdateCheck) {
  if (!isTauri() || !info.tagName) return;
  if (readStorage(NOTIFIED_TAG_KEY) === info.tagName) return;
  writeStorage(NOTIFIED_TAG_KEY, info.tagName);
  try {
    const granted = await isPermissionGranted();
    if (granted) {
      sendNotification({
        title: `Margin Ant ${info.latestVersion || info.tagName} is available`,
        body: "Open Margin Ant to install the latest release.",
      });
    }
  } catch {
    // Non-fatal if desktop notifications are disabled
  }
}

export async function checkForReleaseUpdates(options?: {
  manual?: boolean;
}): Promise<ReleaseUpdateCheck | null> {
  const manual = Boolean(options?.manual);
  if (!isTauri()) {
    if (manual) {
      patchState({
        status: "up-to-date",
        lastCheckedAt: new Date().toISOString(),
        error: "",
        statusMessage: `Margin Ant ${APP_VERSION} is up to date.`,
      });
    }
    return null;
  }

  if (state.status === "downloading" || state.status === "restarting") {
    return state.info;
  }

  if (checkInFlight) {
    return checkInFlight;
  }

  if (manual) {
    patchState({
      status: "checking",
      error: "",
      statusMessage: "",
      dismissedForSession: false,
    });
  }

  checkInFlight = (async () => {
    try {
      const info = await invoke<ReleaseUpdateCheck>("check_for_updates");
      const now = new Date().toISOString();

      if (info.updateAvailable) {
        if (manual && state.skippedTag === info.tagName) {
          writeStorage(SKIPPED_TAG_KEY, "");
        }
        patchState({
          status: "available",
          info,
          error: "",
          statusMessage: "",
          lastCheckedAt: now,
          skippedTag: manual ? "" : state.skippedTag,
          dismissedForSession: manual ? false : state.dismissedForSession,
        });
        if (!manual && info.tagName !== state.skippedTag) {
          void notifyDesktopOnce(info);
        }
      } else {
        patchState({
          status: "up-to-date",
          info,
          error: "",
          statusMessage: `Youâ€™re on the latest release (${info.currentVersion}).`,
          lastCheckedAt: now,
        });
      }
      return info;
    } catch (err) {
      if (manual) {
        patchState({
          status: "error",
          error:
            err instanceof Error
              ? err.message
              : typeof err === "string"
                ? err
                : "Could not check for updates.",
        });
      }
      return null;
    } finally {
      checkInFlight = null;
    }
  })();

  return checkInFlight;
}

export async function installAvailableUpdate(
  onBeforeRestart?: () => Promise<void>
): Promise<void> {
  const info = state.info;
  if (!info || state.status === "downloading" || state.status === "restarting") {
    return;
  }

  if (!isTauri() || !info.downloadUrl) {
    await openExternalUrl(info.releaseUrl || DOWNLOAD_PAGE_URL);
    return;
  }

  patchState({
    status: "downloading",
    error: "",
    statusMessage: "",
    progress: {
      stage: "Connecting to marginant.comâ€¦",
      received: 0,
      total: info.assetSize ?? 0,
    },
  });

  try {
    const channel = new Channel<UpdateProgress>();
    channel.onmessage = (progress) => {
      patchState({ progress });
    };

    const result = await runUpdate({
      save: async () => {
        // Updates can also start from Settings. The restart exits all windows
        // without a close event, so check before download and again on restart.
        if ((await getAllWindows()).some(w => /^item-room-(pdf|writer)$/.test(w.label))) {
          throw new Error("Save and close separate PDF and Writer windows before updating.");
        }
        await onBeforeRestart?.();
        if (!await flushEditors()) {
          throw new Error("Save your open documents and finish any pending edits before updating.");
        }
      },
      install: () =>
        invoke<InstallResult>("install_release_update", {
          downloadUrl: info.downloadUrl,
          assetName: info.assetName ?? null,
          expectedSize: info.assetSize ?? null,
          expectedSha256: info.assetSha256 ?? null,
          progress: channel,
        }),
      restart: async ({ message }) => {
        patchState({ status: "restarting", progress: null, statusMessage: message });
        await invoke("restart_after_update");
      },
    });

    if (!result.readyToRestart) {
      patchState({
        status: "saved-to-downloads",
        progress: null,
        statusMessage: result.message,
      });
    }
  } catch (err) {
    patchState({
      status: "available",
      progress: null,
      error:
        err instanceof Error
          ? err.message
          : typeof err === "string"
            ? err
            : "Update could not be installed.",
    });
  }
}

export function dismissUpdateForSession() {
  patchState({ dismissedForSession: true, error: "" });
}

export function skipCurrentUpdateVersion() {
  const tag = state.info?.tagName || "";
  if (tag) {
    writeStorage(SKIPPED_TAG_KEY, tag);
  }
  patchState({ skippedTag: tag, dismissedForSession: true, error: "" });
}

export async function openReleasesPage(url?: string | null) {
  const target = url || state.info?.releaseUrl || DOWNLOAD_PAGE_URL;
  if (isTauri()) {
    await openExternalUrl(target);
  } else {
    window.open(target, "_blank", "noopener,noreferrer");
  }
}

export function startReleaseUpdateWatcher(): () => void {
  if (!isTauri()) return () => {};

  const initialTimer = window.setTimeout(() => {
    void checkForReleaseUpdates({ manual: false });
  }, 4_000);

  const periodicTimer = window.setInterval(() => {
    void checkForReleaseUpdates({ manual: false });
  }, CHECK_INTERVAL_MS);

  return () => {
    window.clearTimeout(initialTimer);
    window.clearInterval(periodicTimer);
  };
}
