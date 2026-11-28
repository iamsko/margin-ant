import { invoke, isTauri } from "@tauri-apps/api/core";
import { cleanSpeechError, speakNative, synthesizeNativeBlob } from "./nativeSpeech";
import { listNarratorVoices } from "./NarratorPack";

export type VoiceEngine = "kitten" | "piper" | "system" | "web";

export interface ReadingVoice {
  id: string;
  name: string;
  lang: string;
  description?: string;
  engine: VoiceEngine;
  gender?: string | null;
  isDefault?: boolean;
}

interface NativeSystemVoice {
  id: string;
  name: string;
  lang: string;
  gender?: string | null;
  isDefault?: boolean;
}

export interface ClipControl {
  pause: () => void;
  resume: () => Promise<void>;
}

export interface ClipEvents {
  started: () => void;
  control: (value: ClipControl) => void;
}

const abortError = () => new DOMException("Speech stopped.", "AbortError");

export function isNeuralVoice(voice: ReadingVoice): boolean {
  return voice.engine === "kitten" || voice.engine === "piper" || voice.id.startsWith("kitten:") || voice.id.startsWith("piper:");
}

export function canPrefetchVoice(voice: ReadingVoice): boolean {
  return isTauri() && voice.engine !== "web" && !voice.id.startsWith("web:");
}

function cleanSystemVoiceName(name: string): string {
  return name.replace(/^Microsoft\s+/iu, "").replace(/\s+Desktop(?:\s*-\s*.*)?$/iu, "").trim() || name;
}

async function readBrowserSpeechVoices(includeDefaultFallback: boolean): Promise<ReadingVoice[]> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const synth = window.speechSynthesis;
  let raw = synth.getVoices();
  if (raw.length === 0) {
    raw = await new Promise<SpeechSynthesisVoice[]>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        synth.removeEventListener?.("voiceschanged", onVoicesChanged);
        resolve(synth.getVoices());
      };
      const onVoicesChanged = () => done();
      synth.addEventListener?.("voiceschanged", onVoicesChanged);
      setTimeout(done, 260);
    });
  }

  if (raw.length === 0) {
    if (!includeDefaultFallback) return [];
    const fallbackLang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
    return [
      {
        id: "web:default",
        name: "System Default",
        lang: fallbackLang,
        description: "Browser speech synthesis",
        engine: "web",
        isDefault: true,
      },
    ];
  }

  const seen = new Set<string>();
  const mapped: ReadingVoice[] = [];
  for (const item of raw) {
    const uri = item.voiceURI || item.name;
    if (!uri) continue;
    const id = `web:${uri}`;
    if (seen.has(id)) continue;
    seen.add(id);
    mapped.push({
      id,
      name: cleanSystemVoiceName(item.name),
      lang: item.lang || "en-US",
      description: item.localService ? "System browser voice" : "Browser voice",
      engine: "web",
      isDefault: item.default,
    });
  }
  return mapped;
}

export async function systemVoices(): Promise<ReadingVoice[]> {
  if (!isTauri()) {
    return readBrowserSpeechVoices(true);
  }

  const [neuralResult, osResult] = await Promise.allSettled([
    listNarratorVoices(),
    invoke<NativeSystemVoice[]>("reading_voices"),
  ]);

  const combined: ReadingVoice[] = [];
  const seen = new Set<string>();

  if (neuralResult.status === "fulfilled") {
    for (const v of neuralResult.value) {
      if (seen.has(v.id)) continue;
      seen.add(v.id);
      const engine: VoiceEngine = v.engine === "piper" || v.id.startsWith("piper:") ? "piper" : "kitten";
      combined.push({
        id: v.id,
        name: v.name,
        lang: v.lang || "en-US",
        description: v.description || (engine === "piper" ? "Studio neural narrator" : "Offline neural narrator"),
        engine,
      });
    }
  }

  if (osResult.status === "fulfilled" && Array.isArray(osResult.value)) {
    for (const v of osResult.value) {
      if (!v?.id || seen.has(v.id)) continue;
      seen.add(v.id);
      const isLinuxEspeak = v.id.startsWith("espeak:");
      combined.push({
        id: v.id,
        name: isLinuxEspeak ? v.name.replace(/\s*·\s*System$/iu, "").trim() : cleanSystemVoiceName(v.name),
        lang: v.lang || "en-US",
        description: isLinuxEspeak ? "Linux system voice" : "System voice",
        engine: "system",
        gender: v.gender ?? null,
        isDefault: Boolean(v.isDefault),
      });
    }
  }

  if (combined.length > 0) {
    return combined;
  }

  // Fallback to Web Speech API if neither neural nor OS speech returned voices.
  return readBrowserSpeechVoices(false);
}

/**
 * Selects a working voice automatically:
 * saved voice -> Serena (neural) -> any neural voice -> English system voice -> first available.
 */
export function pickPreferredVoice(voices: ReadingVoice[], savedId?: string): ReadingVoice | undefined {
  if (voices.length === 0) return undefined;
  if (savedId) {
    const exact = voices.find(v => v.id === savedId);
    if (exact) return exact;
  }
  const serena = voices.find(v => isNeuralVoice(v) && v.name.toLowerCase() === "serena");
  if (serena) return serena;

  const anyNeural = voices.find(isNeuralVoice);
  if (anyNeural) return anyNeural;

  const isEnglish = (lang: string) => /^en(?:[-_]|$)/iu.test(lang);
  return (
    voices.find(v => v.isDefault && isEnglish(v.lang)) ??
    voices.find(v => isEnglish(v.lang)) ??
    voices.find(v => v.isDefault) ??
    voices[0]
  );
}

export function prefetchClip(
  voice: ReadingVoice,
  text: string,
  rate: number,
  signal: AbortSignal,
): Promise<Blob> | null {
  if (!canPrefetchVoice(voice) || signal.aborted || !text.trim()) return null;
  return synthesizeNativeBlob(text, voice.id, rate, signal);
}

function speakWebSpeech(
  voice: ReadingVoice,
  text: string,
  rate: number,
  signal: AbortSignal,
  events: ClipEvents,
): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return Promise.reject(new Error("Speech synthesis is unavailable in this browser."));
  }

  const synth = window.speechSynthesis;
  return new Promise<void>((resolve, reject) => {
    let finished = false;
    const utterance = new SpeechSynthesisUtterance(text);
    const targetUri = voice.id.startsWith("web:") ? voice.id.slice(4) : voice.id;
    if (targetUri !== "default") {
      const match = synth.getVoices().find(item => item.voiceURI === targetUri || item.name === targetUri);
      if (match) utterance.voice = match;
    }
    utterance.lang = voice.lang || "en-US";
    utterance.rate = Math.min(2, Math.max(0.5, rate));

    const finish = (error?: unknown) => {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", cancel);
      utterance.onstart = utterance.onend = utterance.onerror = null;
      if (error !== undefined) reject(error);
      else resolve();
    };

    const cancel = () => {
      try {
        synth.cancel();
      } catch {
        // Ignore browser cleanup failures.
      }
      finish(abortError());
    };

    signal.addEventListener("abort", cancel, { once: true });

    utterance.onstart = () => {
      events.started();
      events.control({
        pause: () => synth.pause(),
        resume: async () => {
          synth.resume();
        },
      });
    };
    utterance.onend = () => finish();
    utterance.onerror = event => {
      if (event.error === "canceled" || event.error === "interrupted") {
        finish(abortError());
      } else {
        finish(new Error(cleanSpeechError(event.error || "Browser speech could not play this passage.")));
      }
    };

    try {
      synth.cancel();
      synth.speak(utterance);
    } catch (err) {
      finish(new Error(cleanSpeechError(err)));
    }
  });
}

export function speakClip(
  voice: ReadingVoice,
  text: string,
  rate: number,
  signal: AbortSignal,
  events: ClipEvents,
  prefetched?: Promise<Blob> | null,
): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  if (voice.engine === "web" || voice.id.startsWith("web:") || !isTauri()) {
    return speakWebSpeech(voice, text, rate, signal, events);
  }
  return speakNative(
    text,
    voice.id,
    rate,
    signal,
    {
      onStart: events.started,
      onPlayback: audio =>
        events.control({
          pause: () => audio.pause(),
          resume: () => audio.play(),
        }),
    },
    prefetched ?? undefined,
  );
}
