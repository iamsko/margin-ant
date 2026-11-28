import { rangeAt } from "./locations";
import { revealPrintedOffset } from "./printPagination";
import { readSentences, selectedOffset, sentenceAt, sentenceClips, visibleSentence, type SpokenSentence } from "./narrationText";
import { speakClip, type ClipControl, type ReadingVoice } from "./narrationSpeech";

type PlaybackState = "stopped" | "loading" | "playing" | "paused" | "ended" | "error";
interface Snapshot { state: PlaybackState; message: string; caption: string }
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

const highlight = "folio-narration-sentence";

export class NarrationPlayer {
  private snapshot: Snapshot = { state: "stopped", message: "", caption: "" };
  private listeners = new Set<() => void>();
  private abort: AbortController | null = null;
  private control: ClipControl | null = null;
  private sentences: SpokenSentence[] = [];
  private index = 0;
  private section = -1;
  private part: SpokenSentence | null = null;
  private waiting: number | null = null;
  private click: { section: number; offset: number; top: number; left: number } | null = null;

  constructor(private host: () => NarrationHost, private utter = speakClip) {}
  subscribe = (cb: () => void) => { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; };
  getSnapshot = () => this.snapshot;

  private update(state: PlaybackState, message = "", caption = this.snapshot.caption) {
    this.snapshot = { state, message, caption: ["ended", "stopped", "error"].includes(state) ? "" : caption };
    this.listeners.forEach(notify => notify());
  }
  private cancel() {
    this.abort?.abort(); this.abort = null; this.control = null;
  }
  private clearInk() {
    this.part = null;
    globalThis.CSS?.highlights?.delete(highlight);
    globalThis.CSS?.highlights?.delete("folio-narration-clip");
  }
  stop = () => { this.cancel(); this.clearInk(); this.waiting = null; this.update("stopped"); };

  rememberClick(root: HTMLElement) {
    const h = this.host();
    const at = selectedOffset(root, true);
    if (at !== undefined && h.stage) this.click = { section: h.section, offset: at, top: h.stage.scrollTop, left: h.stage.scrollLeft };
  }

  private ink(follow = true) {
    const h = this.host(), current = this.sentences[this.index];
    if (!h.root || !h.stage || !current || h.section !== this.section) return;
    const range = rangeAt(h.root, current.start, current.end);
    if (!range) return;
    const partial = this.part && (this.part.start !== current.start || this.part.end !== current.end)
      ? rangeAt(h.root, this.part.start, this.part.end) : null;
    if (typeof Highlight !== "undefined" && globalThis.CSS?.highlights) {
      const layer = new Highlight(range);
      layer.priority = 2;
      CSS.highlights.set(highlight, layer);
      if (partial) {
        const clip = new Highlight(partial); clip.priority = 3;
        CSS.highlights.set("folio-narration-clip", clip);
      } else CSS.highlights.delete("folio-narration-clip");
    }
    if (!follow) return;
    const spoken = partial || range;
    if (h.onReveal) { h.onReveal(spoken); return; }
    if (revealPrintedOffset(h.root, this.part?.start ?? current.start)) return;
    const frame = h.stage.getBoundingClientRect();
    const first = Array.from(spoken.getClientRects()).find(rect => rect.width && rect.height);
    if (first && (first.top < frame.top + 4 || first.bottom > frame.bottom - 10)) {
      h.stage.scrollTop += first.top - frame.top - Math.min(45, frame.height * .12);
    }
  }

  start(offset?: number) {
    this.cancel(); this.waiting = null; this.clearInk();
    const h = this.host();
    if (!h.root || !h.stage || !h.ready || h.pageError) { this.update("error", h.pageError || "Open a readable page first."); return; }
    if (!h.voice) { this.update("error", "A speech voice is needed. Check the voice list and try again."); return; }
    this.section = h.section; this.sentences = readSentences(h.root, h.language);
    if (!this.sentences.length) {
      this.update("error", "This page has no readable text. Recognize the page text or choose another page."); return;
    }
    let start = offset ?? selectedOffset(h.root);
    if (start === undefined && this.click?.section === h.section &&
      Math.abs(this.click.top - h.stage.scrollTop) < 2 && Math.abs(this.click.left - h.stage.scrollLeft) < 2) start = this.click.offset;
    this.index = start === undefined ? visibleSentence(h.root, h.stage, this.sentences) : sentenceAt(this.sentences, start);
    this.click = null;
    this.play();
  }

  toggle() {
    if (this.snapshot.state === "paused") {
      if (!this.control) { this.play(); return; }
      const active = this.abort;
      this.update("playing");
      void this.control.resume().catch(() => { if (active === this.abort) this.play(); });
    } else if (this.snapshot.state === "playing" || this.snapshot.state === "loading") {
      if (this.control) this.control.pause();
      else this.cancel();
      this.update("paused");
    } else this.start();
  }

  settingsChanged() {
    if (this.waiting !== null) return;
    if (this.snapshot.state === "playing" || this.snapshot.state === "loading") this.play();
    else if (this.snapshot.state === "paused") this.cancel();
  }

  pauseForPreview() {
    if (!["loading", "playing", "paused"].includes(this.snapshot.state)) return;
    this.cancel();
    this.update("paused");
  }

  pageChanged() {
    const h = this.host();
    if (this.waiting !== null) {
      if (h.section !== this.waiting) {
        if (h.section !== this.section) this.stop();
        return;
      }
      if (h.pageError) { this.waiting = null; this.update("error", h.pageError); return; }
      if (h.ready && h.root && h.stage) {
        const paused = this.snapshot.state === "paused";
        this.waiting = null; this.section = h.section; this.index = 0;
        this.sentences = readSentences(h.root, h.language);
        if (!this.sentences.length) {
          this.update("error", "This page has no readable text. Recognize the page text or choose another page."); return;
        }
        if (paused) this.ink();
        else this.play();
      }
    } else if (this.section !== h.section && ["loading", "playing", "paused"].includes(this.snapshot.state)) this.stop();
    else if (h.ready && ["loading", "playing", "paused"].includes(this.snapshot.state)) this.ink(false);
  }

  private play() {
    if (this.waiting !== null) { this.update("loading"); return; }
    const h = this.host(), sentence = this.sentences[this.index];
    if (!sentence || !h.voice || !h.root || !h.ready || h.section !== this.section) { this.stop(); return; }
    this.cancel();
    const active = new AbortController();
    this.abort = active;
    this.update("loading");
    const voice = h.voice;
    const parts = sentenceClips(h.root, sentence);
    void (async () => {
      try {
        for (const chunk of parts) {
          if (active.signal.aborted) return;
          await this.utter(voice, chunk.text, h.rate, active.signal, {
            control: control => { if (this.abort === active) this.control = control; },
            started: () => {
              if (this.abort !== active || this.snapshot.state === "paused") return;
              this.part = chunk;
              this.ink();
              this.update("playing", "", chunk.text);
            },
          });
          if (active.signal.aborted) return;
          this.control = null;
        }
        if (this.abort !== active) return;
        this.abort = null;
        if (this.index + 1 < this.sentences.length) { this.index++; this.play(); return; }
        this.clearInk();
        const now = this.host();
        if (now.sleep || this.section + 1 >= now.count) { this.update("ended"); return; }
        this.waiting = this.section + 1; this.update("loading"); now.onSection(this.waiting);
      } catch (error) {
        if (active.signal.aborted || this.abort !== active) return;
        this.abort = null; this.control = null; this.clearInk();
        this.update("error", error instanceof Error ? error.message : String(error));
      }
    })();
  }
}
