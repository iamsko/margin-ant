import { invoke } from "@tauri-apps/api/core";

interface PlaybackEvents {
  onStart?: () => void;
  onPlayback?: (audio: HTMLAudioElement) => void;
}

/** Resolves when the sound ends. Pass an AbortSignal to stop synthesis or playback. */
export function speakNative(text: string, voiceId: string, rate: number, signal: AbortSignal, events: PlaybackEvents = {}): Promise<void> {
  const aborted = () => new DOMException("Speech stopped.", "AbortError");
  if (signal.aborted) return Promise.reject(aborted());
  const requestId = crypto.randomUUID();
  return new Promise<void>((resolve, reject) => {
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    let synthesizing = true;
    let finished = false;

    function finish(error?: unknown) {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      if (audio) {
        audio.onplaying = audio.onended = audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      if (url) URL.revokeObjectURL(url);
      if (error !== undefined) reject(error);
      else resolve();
    }
    function cancel() {
      if (synthesizing) void invoke("cancel_narrator_pack_clip", { requestId }).catch(() => {});
      finish(aborted());
    }
    signal.addEventListener("abort", cancel, { once: true });
    void invoke<ArrayBuffer | number[]>("narrator_pack_clip", { text, voiceId, rate, requestId })
      .then(data => {
        synthesizing = false;
        if (finished) return;
        const bytes = data instanceof ArrayBuffer ? data : new Uint8Array(data);
        url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        const player = new Audio(url);
        audio = player;
        player.onplaying = () => {
          player.onplaying = null;
          events.onStart?.();
        };
        player.onended = () => finish();
        player.onerror = () => finish(new Error(player.error?.message || "Could not play this narrator."));
        const playing = player.play();
        events.onPlayback?.(player);
        void playing.catch((error: Error) => {
          // Pausing during startup rejects play(), but the same clip can still be resumed.
          if (error.name !== "AbortError" || !player.paused) finish(error);
        });
      })
      .catch(finish);
  });
}
