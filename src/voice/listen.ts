// Voice typing: the microphone, the pieces of speech, and the words that come back. One session at a time.
// The sound is turned into words by the app's core on this computer (src-tauri/src/listen.rs); it is never saved or sent anywhere.
import { useSyncExternalStore } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { encode, RATE, Segmenter, type Piece } from "./segments";
import { readSpoken, type Spoken } from "./spoken";

export interface VoiceSetup {
  supported: boolean;
  ready: boolean;
  /** How much still has to be downloaded, in megabytes. */
  megabytes: number;
}
type Phase = "off" | "opening" | "listening" | "finishing";
export interface Voice {
  setup: VoiceSetup | null;
  phase: Phase;
  /** Which note is being spoken into. */
  owner: string | null;
  /** Pieces that are being turned into words. */
  waiting: number;
  /** The model is loaded. Until then sound is kept, not lost. */
  warm: boolean;
  /** The words being said right now, before they are written. */
  hearing: string;
  /** The microphone in use, and the others that could be. */
  mic: string;
  mics: { id: string; name: string }[];
  /** It has been listening for a while and nothing was loud enough to be a voice. */
  silent: boolean;
  error: string;
  /** The one-time download. */
  install: { stage: string; part: number | null } | null;
}

const MIC = "marginant.voice.mic";
const read = () => { try { return localStorage.getItem(MIC) ?? ""; } catch { return ""; } };

let state: Voice = { setup: null, phase: "off", owner: null, waiting: 0, warm: false, hearing: "", mic: read(), mics: [], silent: false, error: "", install: null };
const watchers = new Set<() => void>();
const set = (change: Partial<Voice>) => { state = { ...state, ...change }; watchers.forEach((w) => w()); };
export const useVoice = () => useSyncExternalStore((w) => { watchers.add(w); return () => { watchers.delete(w); }; }, () => state);

/** How loud it is right now, 0 to 1. Read on every frame by the bars, so it stays out of React. */
export const voiceLevel = { now: 0 };

let asked: Promise<void> | null = null;
export function checkVoice(): Promise<void> {
  asked ??= (isTauri() ? invoke<VoiceSetup>("listen_status") : Promise.resolve({ supported: false, ready: false, megabytes: 0 }))
    // An older core does not know voice typing. Then there is no button.
    .catch(() => ({ supported: false, ready: false, megabytes: 0 }))
    .then((setup) => set({ setup }));
  return asked;
}

/** Loads the engine ahead of time, for example when the pointer comes near the microphone. */
export function warmVoice() {
  if (state.setup?.ready) void invoke("listen_start").catch(() => {});
}
export function chooseMic(id: string) {
  try { localStorage.setItem(MIC, id); } catch { /* lasts until the app closes */ }
  set({ mic: id });
  again?.();
}
/** Starts the running session again, with another microphone. */
let again: (() => void) | null = null;
export const dismissVoiceError = () => set({ error: "" });

export async function installVoice() {
  if (state.install) return;
  set({ install: { stage: "Getting ready", part: null }, error: "" });
  try {
    const progress = new Channel<{ stage: string; received: number; total: number }>();
    progress.onmessage = ({ stage, received, total }) => set({ install: { stage, part: total > 0 ? received / total : null } });
    const setup = await invoke<VoiceSetup>("listen_install", { progress });
    set({ setup, install: null });
  } catch (error) {
    set({ install: null, error: String(error) });
  }
}
export const cancelInstall = () => { void invoke("cancel_narrator_pack_install").catch(() => {}); };

// Runs beside the page and hands over the sound in small pieces.
const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.kept = new Float32Array(1920); this.at = 0; }
  process([input]) {
    const sound = input[0];
    if (sound) for (const v of sound) { this.kept[this.at++] = v; if (this.at === 1920) { this.port.postMessage(this.kept.slice()); this.at = 0; } }
    return true;
  }
});`;

interface Session { stop: () => void; alive: boolean }
let session: Session | null = null;

const why = (error: unknown) => {
  const name = (error as DOMException)?.name;
  if (name === "NotAllowedError") return "Margin Ant can't use the microphone. Allow it in Windows Settings, under Privacy & security, Microphone.";
  if (name === "NotFoundError") return "No microphone was found.";
  if (name === "NotReadableError") return "The microphone is busy in another app.";
  return String((error as Error)?.message ?? error);
};

/** Browser sound cleaning is made for calls: it mutes soft voices. Only the volume help is wanted here. */
const sound = (mic: string): MediaStreamConstraints => ({ audio: { ...(mic ? { deviceId: { exact: mic } } : {}), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });

async function openMic(): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia(sound(state.mic)); } catch (error) {
    // The chosen microphone was unplugged: use the computer's own choice.
    if (!state.mic || !["OverconstrainedError", "NotFoundError"].includes((error as DOMException)?.name)) throw error;
    return navigator.mediaDevices.getUserMedia(sound(""));
  }
}

/** Starts listening. `onSpoken` gets each sentence, in the order it was said. `onHearing` gets the words while they are being said. */
export async function startVoice(owner: string, onSpoken: (spoken: Spoken) => void, onHearing: (text: string) => void) {
  stopVoice();
  const mine: Session = { stop: () => {}, alive: true };
  session = mine;
  const hear = (text: string) => { if (state.hearing !== text) { set({ hearing: text }); onHearing(text); } };
  set({ phase: "opening", owner, error: "", waiting: 0, warm: false, hearing: "", silent: false });
  const over = (error = "") => {
    if (session === mine) { session = null; again = null; hear(""); set({ phase: "off", owner: null, waiting: 0, error }); }
    mine.alive = false;
    voiceLevel.now = 0;
  };
  again = () => { mine.stop(); void startVoice(owner, onSpoken, onHearing); };
  // Loading the engine takes a second or two. It loads while the person already talks.
  const warm = invoke("listen_start").then(() => { if (session === mine) set({ warm: true }); });
  warm.catch(() => {});

  let stream: MediaStream, audio: AudioContext;
  try { stream = await openMic(); } catch (error) { over(why(error)); return; }
  if (!mine.alive) { stream.getTracks().forEach((t) => t.stop()); return; }
  void navigator.mediaDevices.enumerateDevices?.().then((all) => {
    const mics = all.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "communications").map((d) => ({ id: d.deviceId === "default" ? "" : d.deviceId, name: d.label.replace(/^Default - /, "").replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, "") }));
    if (session === mine) set({ mics });
  }).catch(() => {});

  const cutter = new Segmenter();
  let line: Promise<void> = warm as Promise<void>;
  let failed = false, busy = false;
  /** Words worked out while the person paused. If nothing more is said they are the answer. */
  let early: { said: number; text: Promise<string> } | null = null;
  const words = (piece: Piece) => invoke<string>("listen_words", { pcm: encode(piece.sound) });

  /** Shows what has been said so far. Only one look at a time, so finished sentences never wait in a queue. */
  const peek = () => {
    if (busy || !state.warm || state.waiting) return;
    const now = cutter.current();
    if (!now || early?.said === now.said) return;
    busy = true;
    const text = words(now);
    early = { said: now.said, text };
    text.then((t) => { if (session === mine && !state.waiting && cutter.current()) { const s = readSpoken(t); hear(s.do === "write" ? s.text : ""); } })
      .catch(() => { if (early?.text === text) early = null; })
      .finally(() => { busy = false; });
  };

  const send = (piece: Piece) => {
    set({ waiting: state.waiting + 1 });
    const known = early?.said === piece.said ? early.text : null;
    early = null;
    line = line.then(async () => {
      const text = await (known ? known.catch(() => words(piece)) : words(piece));
      if (session !== mine) return;
      const spoken = readSpoken(text, piece.sound.length / RATE);
      // The grey words go and the real ones come in the same moment.
      hear("");
      if (spoken.do === "stop") mine.stop();
      else if (spoken.do !== "nothing") onSpoken(spoken);
    }).catch((error) => {
      if (failed) return;
      failed = true;
      mine.stop();
      over(String(error));
    }).finally(() => { if (session === mine) set({ waiting: Math.max(0, state.waiting - 1) }); });
  };

  let closed = false, heardFor = 0, lastPeek = 0;
  const close = () => {
    if (closed) return false;
    closed = true;
    stream.getTracks().forEach((t) => t.stop());
    void audio?.close().catch(() => {});
    voiceLevel.now = 0;
    return true;
  };
  try {
    audio = new AudioContext({ sampleRate: RATE });
    const file = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
    await audio.audioWorklet.addModule(file).finally(() => URL.revokeObjectURL(file));
    const tap = new AudioWorkletNode(audio, "tap", { numberOfOutputs: 0 });
    tap.port.onmessage = ({ data }) => {
      if (closed) return;
      const samples = data as Float32Array;
      heardFor += samples.length / RATE;
      for (const piece of cutter.push(samples)) send(piece);
      voiceLevel.now = cutter.level;
      if (state.silent === cutter.heard || (!state.silent && heardFor > 5 && !cutter.heard)) set({ silent: heardFor > 5 && !cutter.heard });
      // Look often while they talk, and at once when they pause.
      if (heardFor - lastPeek > (cutter.quietFor >= 240 ? 0 : 0.7)) { lastPeek = heardFor; peek(); }
    };
    audio.createMediaStreamSource(stream).connect(tap);
  } catch (error) { close(); over(why(error)); return; }
  // Stopped while the microphone was opening.
  if (!mine.alive) { close(); return; }

  mine.stop = () => {
    if (!close()) return;
    const last = cutter.finish();
    if (last) send(last);
    if (session !== mine) return;
    set({ phase: "finishing" });
    // The last words are still written.
    void line.finally(() => over(state.error));
  };
  // The microphone was unplugged.
  stream.getAudioTracks()[0]?.addEventListener("ended", () => mine.stop());
  set({ phase: "listening" });
}

/** Stops listening and writes what was still being said. */
export function stopVoice() {
  const now = session;
  if (!now) return;
  if (state.phase === "opening") { now.alive = false; session = null; set({ phase: "off", owner: null }); return; }
  now.stop();
}

/** Stops at once. Words that have not arrived are dropped: their note is gone. */
export function dropVoice(owner: string) {
  if (state.owner !== owner || !session) return;
  const now = session;
  session = null;
  now.alive = false;
  now.stop();
  again = null;
  set({ phase: "off", owner: null, waiting: 0, hearing: "" });
}
