import { invoke } from "@tauri-apps/api/core";

export interface PlaybackEvents {
  onStart?: () => void;
  onPlayback?: (audio: HTMLAudioElement) => void;
}

export function isNeuralVoiceId(voiceId: string): boolean {
  return voiceId.startsWith("kitten:") || voiceId.startsWith("piper:");
}

export function cleanSpeechError(raw: unknown): string {
  const text = (raw instanceof Error ? raw.message : String(raw ?? "")).trim();
  if (!text) return "Voice operation failed. Please try again.";
  if (text === "Speech stopped." || text === "Speech stopped" || text === "Voice download was cancelled.") {
    return text;
  }

  const lines = text
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith("^") && !line.startsWith("~") && !line.startsWith("File "));
  const candidate = (text.includes("Traceback (most recent call last)") ? lines[lines.length - 1] : lines[lines.length - 1]) || text;

  const withoutPrefix = candidate
    .replace(/^Error:\s*/iu, "")
    .replace(/^[A-Za-z0-9_.]+Error:\s*/u, "")
    .trim();

  const redacted = withoutPrefix
    .split(/\s+/u)
    .map(token => {
      const bare = token.replace(/^['"(]+|['"),.;:]+$/gu, "");
      if (/^https?:\/\//iu.test(bare)) return "";
      if (/^[A-Za-z]:[\\/]/u.test(bare) || /^\/(?:home|usr|tmp|var|opt|etc)\//u.test(bare)) {
        const parts = bare.split(/[\\/]/u);
        return parts[parts.length - 1] || "";
      }
      return token;
    })
    .filter(Boolean)
    .join(" ")
    .trim();

  const finalText = redacted || "Voice operation failed. Please try again.";
  return finalText.length > 180 ? `${finalText.slice(0, 180)}…` : finalText;
}

const abortedError = () => new DOMException("Speech stopped.", "AbortError");

function toWavBlob(data: ArrayBuffer | Uint8Array | number[]): Blob {
  let bytes: Uint8Array;
  if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else if (data instanceof Uint8Array) {
    bytes = data;
  } else if (Array.isArray(data)) {
    bytes = new Uint8Array(data);
  } else {
    throw new Error("Audio engine returned an unrecognized clip format.");
  }
  if (bytes.byteLength <= 44) {
    throw new Error("Audio engine returned an empty speech clip.");
  }
  return new Blob([bytes as BlobPart], { type: "audio/wav" });
}

/** Synthesizes a native WAV clip into memory without playing it yet (used for playback & lookahead prefetching). */
export function synthesizeNativeBlob(
  text: string,
  voiceId: string,
  rate: number,
  signal: AbortSignal,
): Promise<Blob> {
  if (signal.aborted) return Promise.reject(abortedError());

  const neural = isNeuralVoiceId(voiceId);
  const synthCommand = neural ? "narrator_pack_clip" : "reading_speech_clip";
  const cancelCommand = neural ? "cancel_narrator_pack_clip" : "cancel_reading_speech";
  const clampedRate = neural ? Math.min(3, Math.max(0.5, rate)) : Math.min(6, Math.max(0.5, rate));
  const requestId = crypto.randomUUID();

  return new Promise<Blob>((resolve, reject) => {
    let settled = false;
    let synthesizing = true;

    const finish = (result?: Blob, error?: unknown) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      if (error !== undefined) reject(error);
      else if (result) resolve(result);
    };

    const onAbort = () => {
      if (synthesizing) {
        void invoke(cancelCommand, { requestId }).catch(() => {});
      }
      finish(undefined, abortedError());
    };

    signal.addEventListener("abort", onAbort, { once: true });

    void invoke<ArrayBuffer | Uint8Array | number[]>(synthCommand, {
      text,
      voiceId,
      rate: clampedRate,
      requestId,
    })
      .then(raw => {
        synthesizing = false;
        if (settled) return;
        try {
          finish(toWavBlob(raw));
        } catch (err) {
          finish(undefined, new Error(cleanSpeechError(err)));
        }
      })
      .catch(err => {
        synthesizing = false;
        if (settled) return;
        const msg = cleanSpeechError(err);
        if (msg === "Speech stopped." || msg === "Speech stopped") {
          finish(undefined, abortedError());
        } else {
          finish(undefined, new Error(msg));
        }
      });
  });
}

function awaitWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortedError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortedError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      error => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function playWavBlob(blob: Blob, signal: AbortSignal, events: PlaybackEvents = {}): Promise<void> {
  if (signal.aborted) return Promise.reject(abortedError());
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const url = URL.createObjectURL(blob);
    const player = new Audio(url);

    function finish(error?: unknown) {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      player.onplaying = player.onended = player.onerror = null;
      player.pause();
      player.removeAttribute("src");
      player.load();
      URL.revokeObjectURL(url);
      if (error !== undefined) reject(error);
      else resolve();
    }

    function cancel() {
      finish(abortedError());
    }

    signal.addEventListener("abort", cancel, { once: true });

    player.onplaying = () => {
      player.onplaying = null;
      events.onStart?.();
    };
    player.onended = () => finish();
    player.onerror = () =>
      finish(new Error(cleanSpeechError(player.error?.message || "Could not play this narrator.")));

    const playing = player.play();
    events.onPlayback?.(player);
    void playing.catch((error: Error) => {
      // Pausing during startup rejects play(), but the same clip can still be resumed.
      if (error.name !== "AbortError" || !player.paused) {
        finish(new Error(cleanSpeechError(error)));
      }
    });
  });
}

/** Resolves when the sound ends. Pass an AbortSignal to stop synthesis or playback. */
export async function speakNative(
  text: string,
  voiceId: string,
  rate: number,
  signal: AbortSignal,
  events: PlaybackEvents = {},
  prefetchedBlob?: Promise<Blob> | Blob,
): Promise<void> {
  if (signal.aborted) throw abortedError();

  let blob: Blob;
  if (prefetchedBlob instanceof Blob) {
    blob = prefetchedBlob;
  } else if (prefetchedBlob) {
    try {
      blob = await awaitWithAbort(prefetchedBlob, signal);
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        throw abortedError();
      }
      // If background prefetch failed transiently, synthesize fresh on demand.
      blob = await synthesizeNativeBlob(text, voiceId, rate, signal);
    }
  } else {
    blob = await synthesizeNativeBlob(text, voiceId, rate, signal);
  }

  await playWavBlob(blob, signal, events);
}
