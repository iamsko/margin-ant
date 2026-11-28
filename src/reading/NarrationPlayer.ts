import { rangeAt } from "./locations";
import { revealPrintedOffset } from "./printPagination";
import {
  readSentences,
  selectedOffset,
  sentenceAt,
  sentenceClips,
  visibleSentence,
  type SpokenSentence,
} from "./narrationText";
import {
  prefetchClip,
  speakClip,
  type ClipControl,
  type ReadingVoice,
} from "./narrationSpeech";
import { cleanSpeechError } from "./nativeSpeech";

export type PlaybackState = "stopped" | "loading" | "playing" | "paused" | "ended" | "error";

export interface NarrationSnapshot {
  state: PlaybackState;
  message: string;
  caption: string;
  index: number;
  total: number;
}

export interface NarrationHost {
  root: HTMLElement | null;
  stage: HTMLElement | null;
  section: number;
  count: number;
  ready: boolean;
  pageError?: string;
  language: string;
  voice?: ReadingVoice;
  rate: number;
  sleep: boolean;
  onSection: (section: number) => void;
  onReveal?: (range: Range) => void;
}

interface PrefetchEntry {
  promise: Promise<Blob>;
  abort: AbortController;
}

const highlight = "folio-narration-sentence";
const clipHighlight = "folio-narration-clip";

function makePrefetchKey(voiceId: string, rate: number, text: string): string {
  return `${voiceId}|${rate}|${text}`;
}

export class NarrationPlayer {
  private snapshot: NarrationSnapshot = {
    state: "stopped",
    message: "",
    caption: "",
    index: 0,
    total: 0,
  };
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private control: ClipControl | null = null;
  private sentences: SpokenSentence[] = [];
  private index = 0;
  private section = -1;
  private part: SpokenSentence | null = null;
  private waiting: number | null = null;
  private waitingPosition: "start" | "end" = "start";
  private click: { section: number; offset: number; top: number; left: number } | null = null;
  private prefetched = new Map<string, PrefetchEntry>();

  constructor(
    private host: () => NarrationHost,
    private utter = speakClip,
    private prefetcher = prefetchClip,
  ) {}

  subscribe = (cb: () => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  getSnapshot = () => this.snapshot;

  private update(state: PlaybackState, message = "", caption = this.snapshot.caption) {
    const total = state === "stopped" ? 0 : this.sentences.length;
    const index = total > 0 ? Math.min(Math.max(0, this.index), total - 1) : 0;
    this.snapshot = {
      state,
      message,
      caption: ["ended", "stopped", "error"].includes(state) ? "" : caption,
      index,
      total,
    };
    this.listeners.forEach(notify => notify());
  }

  private clearPrefetch() {
    for (const entry of this.prefetched.values()) {
      entry.abort.abort();
    }
    this.prefetched.clear();
  }

  private takePrefetch(voiceId: string, rate: number, text: string): PrefetchEntry | undefined {
    const key = makePrefetchKey(voiceId, rate, text);
    const entry = this.prefetched.get(key);
    if (entry) {
      this.prefetched.delete(key);
    }
    return entry;
  }

  private schedulePrefetch(voice: ReadingVoice, rate: number, nextText: string | undefined) {
    if (!nextText || !nextText.trim()) return;
    const key = makePrefetchKey(voice.id, rate, nextText);
    if (this.prefetched.has(key)) return;

    // Keep at most 2 lookahead clips cached at any time.
    while (this.prefetched.size >= 2) {
      const oldestKey = this.prefetched.keys().next().value;
      if (oldestKey === undefined) break;
      this.prefetched.get(oldestKey)?.abort.abort();
      this.prefetched.delete(oldestKey);
    }

    const controller = new AbortController();
    const promise = this.prefetcher(voice, nextText, rate, controller.signal);
    if (!promise) return;
    // Prevent unhandled rejection noise if cancelled or retried later.
    promise.catch(() => {});
    this.prefetched.set(key, { promise, abort: controller });
  }

  private cancel() {
    this.abort?.abort();
    this.abort = null;
    this.control = null;
  }

  private clearInk() {
    this.part = null;
    globalThis.CSS?.highlights?.delete(highlight);
    globalThis.CSS?.highlights?.delete(clipHighlight);
  }

  stop = () => {
    this.clearPrefetch();
    this.cancel();
    this.clearInk();
    this.waiting = null;
    this.sentences = [];
    this.index = 0;
    this.section = -1;
    this.update("stopped");
  };

  rememberClick(root: HTMLElement) {
    const h = this.host();
    const at = selectedOffset(root, true);
    if (at !== undefined && h.stage) {
      this.click = {
        section: h.section,
        offset: at,
        top: h.stage.scrollTop,
        left: h.stage.scrollLeft,
      };
    }
  }

  private ink(follow = true) {
    const h = this.host();
    const current = this.sentences[this.index];
    if (!h.root || !h.stage || !current || h.section !== this.section) return;
    const range = rangeAt(h.root, current.start, current.end);
    if (!range) return;
    const partial =
      this.part && (this.part.start !== current.start || this.part.end !== current.end)
        ? rangeAt(h.root, this.part.start, this.part.end)
        : null;
    if (typeof Highlight !== "undefined" && globalThis.CSS?.highlights) {
      const layer = new Highlight(range);
      layer.priority = 2;
      CSS.highlights.set(highlight, layer);
      if (partial) {
        const clip = new Highlight(partial);
        clip.priority = 3;
        CSS.highlights.set(clipHighlight, clip);
      } else {
        CSS.highlights.delete(clipHighlight);
      }
    }
    if (!follow) return;
    const spoken = partial || range;
    if (h.onReveal) {
      h.onReveal(spoken);
      return;
    }
    if (revealPrintedOffset(h.root, this.part?.start ?? current.start)) return;
    const frame = h.stage.getBoundingClientRect();
    const first = Array.from(spoken.getClientRects()).find(rect => rect.width && rect.height);
    if (first && (first.top < frame.top + 4 || first.bottom > frame.bottom - 10)) {
      h.stage.scrollTop += first.top - frame.top - Math.min(45, frame.height * 0.12);
    }
  }

  private ensureSentencesLoaded(h: NarrationHost): boolean {
    if (!h.root || !h.stage || !h.ready || h.pageError) return false;
    if (this.section !== h.section || this.sentences.length === 0) {
      this.section = h.section;
      this.sentences = readSentences(h.root, h.language);
      this.index = Math.min(this.index, Math.max(0, this.sentences.length - 1));
    }
    return this.sentences.length > 0;
  }

  start(offset?: number) {
    this.clearPrefetch();
    this.cancel();
    this.waiting = null;
    this.clearInk();
    const h = this.host();
    if (!h.root || !h.stage || !h.ready || h.pageError) {
      this.update("error", h.pageError || "Open a readable page first.");
      return;
    }
    if (!h.voice) {
      this.update("error", "Choose a reading voice to start listening.");
      return;
    }
    this.section = h.section;
    this.sentences = readSentences(h.root, h.language);
    if (!this.sentences.length) {
      this.update("error", "This page has no readable text. Recognize the page text or choose another page.");
      return;
    }
    let start = offset ?? selectedOffset(h.root);
    if (
      start === undefined &&
      this.click?.section === h.section &&
      Math.abs(this.click.top - h.stage.scrollTop) < 2 &&
      Math.abs(this.click.left - h.stage.scrollLeft) < 2
    ) {
      start = this.click.offset;
    }
    this.index = start === undefined ? visibleSentence(h.root, h.stage, this.sentences) : sentenceAt(this.sentences, start);
    this.click = null;
    this.play();
  }

  toggle() {
    if (this.snapshot.state === "paused") {
      if (!this.control) {
        this.play();
        return;
      }
      const active = this.abort;
      this.update("playing");
      void this.control.resume().catch(() => {
        if (active === this.abort) this.play();
      });
    } else if (this.snapshot.state === "playing" || this.snapshot.state === "loading") {
      if (this.control) this.control.pause();
      else this.cancel();
      this.update("paused");
    } else {
      this.start();
    }
  }

  previous = () => {
    this.clearPrefetch();
    const h = this.host();
    if (this.waiting !== null) return;
    if (!this.ensureSentencesLoaded(h)) return;

    const wasPaused = this.snapshot.state === "paused";
    if (this.index > 0) {
      this.index--;
      if (wasPaused) {
        this.cancel();
        this.part = null;
        this.ink();
        this.update("paused", "", this.sentences[this.index]?.text ?? "");
      } else {
        this.play();
      }
      return;
    }

    if (this.section > 0) {
      this.cancel();
      this.clearInk();
      this.waiting = this.section - 1;
      this.waitingPosition = "end";
      if (!wasPaused) this.update("loading");
      h.onSection(this.waiting);
      return;
    }

    if (wasPaused) {
      this.cancel();
      this.part = null;
      this.ink();
      this.update("paused", "", this.sentences[0]?.text ?? "");
    } else {
      this.play();
    }
  };

  next = () => {
    this.clearPrefetch();
    const h = this.host();
    if (this.waiting !== null) return;
    if (!this.ensureSentencesLoaded(h)) return;

    const wasPaused = this.snapshot.state === "paused";
    if (this.index + 1 < this.sentences.length) {
      this.index++;
      if (wasPaused) {
        this.cancel();
        this.part = null;
        this.ink();
        this.update("paused", "", this.sentences[this.index]?.text ?? "");
      } else {
        this.play();
      }
      return;
    }

    if (this.section + 1 < h.count) {
      this.cancel();
      this.clearInk();
      this.waiting = this.section + 1;
      this.waitingPosition = "start";
      if (!wasPaused) this.update("loading");
      h.onSection(this.waiting);
      return;
    }

    this.cancel();
    this.clearInk();
    this.update("ended");
  };

  settingsChanged() {
    this.clearPrefetch();
    if (this.waiting !== null) return;
    if (this.snapshot.state === "playing" || this.snapshot.state === "loading") {
      this.play();
    } else if (this.snapshot.state === "paused") {
      this.cancel();
    }
  }

  pauseForPreview() {
    if (!["loading", "playing", "paused"].includes(this.snapshot.state)) return;
    this.clearPrefetch();
    this.cancel();
    this.update("paused");
  }

  pageChanged() {
    this.clearPrefetch();
    const h = this.host();
    if (this.waiting !== null) {
      if (h.section !== this.waiting) {
        if (h.section !== this.section) this.stop();
        return;
      }
      if (h.pageError) {
        this.waiting = null;
        this.update("error", h.pageError);
        return;
      }
      if (h.ready && h.root && h.stage) {
        const paused = this.snapshot.state === "paused";
        const targetPos = this.waitingPosition;
        this.waiting = null;
        this.waitingPosition = "start";
        this.section = h.section;
        this.sentences = readSentences(h.root, h.language);
        if (!this.sentences.length) {
          this.update("error", "This page has no readable text. Recognize the page text or choose another page.");
          return;
        }
        this.index = targetPos === "end" ? Math.max(0, this.sentences.length - 1) : 0;
        if (paused) {
          this.ink();
          this.update("paused", "", this.sentences[this.index]?.text ?? "");
        } else {
          this.play();
        }
      }
    } else if (this.section !== h.section && ["loading", "playing", "paused"].includes(this.snapshot.state)) {
      this.stop();
    } else if (h.ready && ["loading", "playing", "paused"].includes(this.snapshot.state)) {
      this.ink(false);
    }
  }

  private nextClipTextAfter(root: HTMLElement, parts: SpokenSentence[], partIndex: number): string | undefined {
    if (partIndex + 1 < parts.length) {
      return parts[partIndex + 1].text;
    }
    const upcomingSentence = this.sentences[this.index + 1];
    if (!upcomingSentence) return undefined;
    const upcomingParts = sentenceClips(root, upcomingSentence);
    return upcomingParts[0]?.text;
  }

  private play() {
    if (this.waiting !== null) {
      this.update("loading");
      return;
    }
    const h = this.host();
    const sentence = this.sentences[this.index];
    if (!sentence || !h.voice || !h.root || !h.ready || h.section !== this.section) {
      this.stop();
      return;
    }
    this.cancel();
    const active = new AbortController();
    this.abort = active;
    this.update("loading");
    const voice = h.voice;
    const rate = h.rate;
    const root = h.root;
    const parts = sentenceClips(root, sentence);

    void (async () => {
      try {
        for (let partIndex = 0; partIndex < parts.length; partIndex++) {
          const chunk = parts[partIndex];
          if (active.signal.aborted) return;

          const cached = this.takePrefetch(voice.id, rate, chunk.text);
          const onAbortForward = cached ? () => cached.abort.abort() : null;
          if (onAbortForward) {
            active.signal.addEventListener("abort", onAbortForward, { once: true });
          }

          try {
            await this.utter(
              voice,
              chunk.text,
              rate,
              active.signal,
              {
                control: control => {
                  if (this.abort === active) this.control = control;
                },
                started: () => {
                  if (this.abort !== active || this.snapshot.state === "paused") return;
                  this.part = chunk;
                  this.ink();
                  this.update("playing", "", chunk.text);

                  // While clip N plays on <audio>, prefetch clip N + 1 in the background for gapless playback.
                  const latestHost = this.host();
                  if (latestHost.root && latestHost.section === this.section && latestHost.voice?.id === voice.id) {
                    const lookaheadText = this.nextClipTextAfter(latestHost.root, parts, partIndex);
                    this.schedulePrefetch(voice, latestHost.rate, lookaheadText);
                  }
                },
              },
              cached?.promise ?? null,
            );
          } finally {
            if (onAbortForward) {
              active.signal.removeEventListener("abort", onAbortForward);
            }
          }

          if (active.signal.aborted) return;
          this.control = null;
        }

        if (this.abort !== active) return;
        this.abort = null;

        if (this.index + 1 < this.sentences.length) {
          this.index++;
          this.play();
          return;
        }

        this.clearInk();
        const now = this.host();
        if (now.sleep || this.section + 1 >= now.count) {
          this.update("ended");
          return;
        }
        this.waiting = this.section + 1;
        this.waitingPosition = "start";
        this.update("loading");
        now.onSection(this.waiting);
      } catch (error) {
        if (active.signal.aborted || this.abort !== active) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        this.abort = null;
        this.control = null;
        this.clearInk();
        this.update("error", cleanSpeechError(error));
      }
    })();
  }
}
