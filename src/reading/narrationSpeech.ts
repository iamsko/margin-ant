import { isTauri } from "@tauri-apps/api/core";
import { speakNative } from "./nativeSpeech";
import { listNarratorVoices } from "./NarratorPack";

export interface ReadingVoice {
  id: string;
  name: string;
  lang: string;
}

export async function systemVoices(): Promise<ReadingVoice[]> {
  if (!isTauri()) return [];
  return listNarratorVoices();
}

export interface ClipControl { pause: () => void; resume: () => Promise<void> }
export interface ClipEvents { started: () => void; control: (value: ClipControl) => void }
const abortError = () => new DOMException("Speech stopped", "AbortError");

export function speakClip(voice: ReadingVoice, text: string, rate: number, signal: AbortSignal, events: ClipEvents): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError());
  return speakNative(text, voice.id, rate, signal, {
    onStart: events.started,
    onPlayback: audio => events.control({ pause: () => audio.pause(), resume: () => audio.play() }),
  });
}
