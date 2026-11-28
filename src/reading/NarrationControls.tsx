import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import { Headphones, Pause, Play, SlidersHorizontal, Volume2, X } from "lucide-react";
import { NarrationPlayer } from "./NarrationPlayer";
import { speakClip, systemVoices, type ReadingVoice } from "./narrationSpeech";
import { NarratorPackButton } from "./NarratorPack";
import { selectedOffset } from "./narrationText";
import "./narration.css";

interface Props {
  bookId: string;
  section: number;
  sections: number;
  sectionTitle: string;
  isPdf: boolean;
  pageReady: boolean;
  pageError?: string;
  article: RefObject<HTMLElement | null>;
  viewport: RefObject<HTMLElement | null>;
  onSection: (index: number) => void;
  onReveal?: (range: Range) => void;
}
const requestRead = "folio-read-from-selection";
export function readFromSelection(article: HTMLElement | null) {
  if (article) article.dispatchEvent(new CustomEvent(requestRead, { bubbles: true, detail: selectedOffset(article, true) }));
}
const speeds = [.75, 1, 1.15, 1.25, 1.5, 1.75, 2];
function preference(key: string) {
  try { return localStorage.getItem("folio.listen." + key) || ""; } catch { return ""; }
}
function remember(key: string, value: string) {
  try { localStorage.setItem("folio.listen." + key, value); } catch { /* Settings are optional in private sessions. */ }
}
export function NarrationControls(props: Props) {
  const button = useRef<HTMLButtonElement>(null), playButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false), [settings, setSettings] = useState(false);
  const [native, setNative] = useState<ReadingVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true), [voiceError, setVoiceError] = useState("");
  const [requestedVoice, setVoice] = useState(() => preference("voice"));
  const [rate, setRate] = useState(() => speeds.includes(Number(preference("rate"))) ? Number(preference("rate")) : 1);
  const [sleep, setSleep] = useState(false);
  const [focus, setFocus] = useState(() => preference("focus") !== "off");
  const [previewing, setPreviewing] = useState(false), [previewError, setPreviewError] = useState("");
  const preview = useRef<AbortController | null>(null), libraryVersion = useRef(0);
  const requestedStart = useRef<{ offset?: number } | null>(null);
  const language = props.article.current?.querySelector("[lang]")?.getAttribute("lang")
    || props.article.current?.closest("[lang]")?.getAttribute("lang") || navigator.language;
  const voices = native;
  const voice = voices.find(item => item.id === requestedVoice) ?? voices.find(item => item.name === "Serena") ?? voices[0];
  const host = useRef({ props, language, voice, rate, sleep });
  host.current = { props, language, voice, rate, sleep };
  const [player] = useState(() => new NarrationPlayer(() => {
    const { props: view, language, voice, rate, sleep } = host.current;
    return { root: view.article.current, stage: view.viewport.current, ready: view.pageReady,
      pageError: view.pageError, section: view.section, count: view.sections,
      onSection: view.onSection, onReveal: view.onReveal, language, voice, rate, sleep };
  }));
  const { state, message, caption: spokenText } = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const isPlaying = state === "playing" || state === "loading";
  const portal = button.current?.closest(".book-reader");
  const reloadVoices = useCallback(() => {
    const revision = ++libraryVersion.current;
    setLoadingVoices(true);
    void systemVoices().then(list => {
      if (revision === libraryVersion.current) { setNative(list); setVoiceError(""); }
    }).catch(error => {
      if (revision === libraryVersion.current) setVoiceError(error instanceof Error ? error.message : String(error));
    }).finally(() => { if (revision === libraryVersion.current) setLoadingVoices(false); });
  }, []);

  useEffect(() => {
    reloadVoices();
    return () => { libraryVersion.current++; };
  }, [reloadVoices]);
  useEffect(() => () => { player.stop(); preview.current?.abort(); }, [player, props.bookId]);
  useEffect(() => {
    const stop = () => { player.stop(); preview.current?.abort(); };
    window.addEventListener("pagehide", stop);
    return () => window.removeEventListener("pagehide", stop);
  }, [player]);
  useEffect(() => {
    player.pageChanged();
    const root = props.article.current;
    if (!root) return;
    const click = () => player.rememberClick(root);
    root.addEventListener("click", click);
    // Annotation repaints can replace text nodes without changing the reading page.
    const observer = new MutationObserver(() => player.pageChanged());
    observer.observe(root, { childList: true, subtree: true });
    return () => { observer.disconnect(); root.removeEventListener("click", click); };
  }, [player, props.section, props.pageReady, props.pageError, props.article]);
  useEffect(() => { preview.current?.abort(); player.settingsChanged(); }, [player, voice?.id, rate]);
  useEffect(() => {
    if (!open || !requestedStart.current || !voice) return;
    const { offset } = requestedStart.current; requestedStart.current = null;
    player.start(offset);
  }, [open, voice?.id, player]);
  useEffect(() => {
    const root = button.current?.closest(".book-reader");
    const handle = (event: Event) => {
      const offset = (event as CustomEvent<number | undefined>).detail;
      preview.current?.abort();
      if (host.current.voice) { requestedStart.current = null; player.start(offset); }
      else { setSettings(true); requestedStart.current = { offset }; }
      setOpen(true);
    };
    root?.addEventListener(requestRead, handle);
    return () => root?.removeEventListener(requestRead, handle);
  }, [player]);

  function close() {
    requestedStart.current = null; preview.current?.abort(); player.stop(); setSettings(false); setOpen(false);
    button.current?.focus({ preventScroll: true });
  }
  function sampleVoice() {
    if (preview.current) { preview.current.abort(); return; }
    if (!voice) return;
    // Cancel any owned browser utterance before sampling: the browser speech queue is shared.
    player.pauseForPreview();
    const active = new AbortController(); preview.current = active; setPreviewing(true); setPreviewError("");
    const sample = "The library was quiet. She turned the page and began a new chapter.";
    void speakClip(voice, sample, rate, active.signal, { started() {}, control() {} }).catch(error => {
      if (!active.signal.aborted) setPreviewError(error instanceof Error ? error.message : String(error));
    }).finally(() => {
      if (preview.current === active) { preview.current = null; setPreviewing(false); }
    });
  }
  function show() {
    if (open) { close(); return; }
    if (voice) player.start();
    else { setSettings(true); requestedStart.current = { offset: props.article.current ? selectedOffset(props.article.current) : undefined }; }
    setOpen(true);
    requestAnimationFrame(() => playButton.current?.focus({ preventScroll: true }));
  }
  const noVoices = voices.length === 0 && !loadingVoices;
  const caption = state === "paused" ? "Paused" : state === "ended" ? "Reading complete" : state === "loading" ? "Starting audio…" : "Read aloud";
  return <>
    <button ref={button} type="button" className="reader-listen-trigger" data-testid="reader-listen"
      aria-label="Read aloud" title="Read aloud" aria-expanded={open} disabled={!props.pageReady && !open}
      onMouseDown={event => event.preventDefault()} onClick={show}>
      <Headphones size={16} aria-hidden="true" /><span>Listen</span>
    </button>
    {open && portal && createPortal(<section className="reader-narration" role="region" aria-label="Read aloud"
      data-testid="narration-player" data-state={state} onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.stopPropagation(); event.preventDefault();
        if (settings) setSettings(false); else close();
      }}>
      {focus && spokenText && <p className="narration-focus" data-testid="narration-focus-text" dir="auto"
        aria-label="Spoken passage">{spokenText}</p>}
      <div className="narration-row">
        <button type="button" ref={playButton} className="narration-play" data-testid="narration-play"
          aria-label={isPlaying ? "Pause reading" : state === "paused" ? "Resume reading" : "Start reading"}
          title={isPlaying ? "Pause" : "Play"} disabled={!voice} onClick={() => { preview.current?.abort(); if (requestedStart.current && voice) { const {offset}=requestedStart.current; requestedStart.current=null; player.start(offset); } else player.toggle(); }}>
          {isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
        </button>
        <div className="narration-caption"><strong>{caption}</strong><span dir="auto">{props.sectionTitle}</span></div>
        <button type="button" data-testid="narration-settings" className="narration-options" aria-label="Reading voice and speed"
          title="Reading voice and speed" aria-expanded={settings} onClick={() => setSettings(value => !value)}>
          <SlidersHorizontal size={16}/><span>{rate}×</span>
        </button>
        <button type="button" aria-label="Stop and close read aloud" title="Stop and close" data-testid="narration-close"
          onClick={close}><X size={16} /></button>
      </div>
      {(settings || noVoices) && <div className="narration-settings">
        {voices.length > 0 && <label>Voice<select value={voice?.id || ""} data-testid="narration-voice" onChange={event => {
          setVoice(event.target.value); remember("voice", event.target.value);
        }}><option value="" disabled>Choose a narrator</option>{voices.map(item => <option value={item.id} key={item.id}>{item.name} · {item.lang}</option>)}</select></label>}
        <label>Speed<select value={rate} data-testid="narration-rate" onChange={event => {
          setRate(Number(event.target.value)); remember("rate", event.target.value);
        }}>{speeds.map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
        <label className="narration-sleep"><input type="checkbox" checked={focus} data-testid="narration-focus"
          onChange={event => { setFocus(event.target.checked); remember("focus", event.target.checked ? "on" : "off"); }} />Focus text</label>
        <label className="narration-sleep"><input type="checkbox" checked={sleep} data-testid="narration-sleep"
          onChange={event => setSleep(event.target.checked)} />Stop at the end of this {props.isPdf ? "page" : "chapter"}</label>
        <div className="narration-voice-actions">
          {voice && <button type="button" data-testid="narration-preview" onClick={sampleVoice} aria-pressed={previewing}>
            <Volume2 size={15}/>{previewing ? "Stop preview" : "Preview voice"}</button>}
          {isTauri() && <NarratorPackButton onInstalled={reloadVoices}/>}
        </div>
      </div>}
      {previewError && <p role="alert" className="narration-error">{previewError}</p>}
      {(state === "error" || noVoices) && <p role="alert" className="narration-error">{noVoices
        ? voiceError || "Install the English voice pack to start listening." : message}</p>}
    </section>, portal)}
  </>;
}
