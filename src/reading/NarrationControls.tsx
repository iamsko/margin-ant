import { AppSelect } from "../components/AppSelect";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import {
  Headphones,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { NarrationPlayer } from "./NarrationPlayer";
import {
  isNeuralVoice,
  pickPreferredVoice,
  speakClip,
  systemVoices,
  type ReadingVoice,
} from "./narrationSpeech";
import { cleanSpeechError } from "./nativeSpeech";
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
  if (article) {
    article.dispatchEvent(
      new CustomEvent(requestRead, { bubbles: true, detail: selectedOffset(article, true) }),
    );
  }
}

const speeds = [0.75, 1, 1.15, 1.25, 1.5, 1.75, 2];

function preference(key: string) {
  try {
    return localStorage.getItem("folio.listen." + key) || "";
  } catch {
    return "";
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem("folio.listen." + key, value);
  } catch {
    /* Settings are optional in private sessions. */
  }
}

export function NarrationControls(props: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(false);
  const [voices, setVoices] = useState<ReadingVoice[]>([]);
  const [loadingVoices, setLoadingVoices] = useState(true);
  const [voiceError, setVoiceError] = useState("");
  const [requestedVoice, setRequestedVoice] = useState(() => preference("voice"));
  const [rate, setRate] = useState(() =>
    speeds.includes(Number(preference("rate"))) ? Number(preference("rate")) : 1,
  );
  const [sleep, setSleep] = useState(false);
  const [focus, setFocus] = useState(() => preference("focus") !== "off");
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const preview = useRef<AbortController | null>(null);
  const libraryVersion = useRef(0);
  const requestedStart = useRef<{ offset?: number } | null>(null);

  const language =
    props.article.current?.querySelector("[lang]")?.getAttribute("lang") ||
    props.article.current?.closest("[lang]")?.getAttribute("lang") ||
    navigator.language;

  const voice = useMemo(
    () => pickPreferredVoice(voices, requestedVoice),
    [voices, requestedVoice],
  );
  const neuralVoices = useMemo(() => voices.filter(isNeuralVoice), [voices]);
  const osVoices = useMemo(() => voices.filter(v => !isNeuralVoice(v)), [voices]);

  const host = useRef({ props, language, voice, rate, sleep });
  host.current = { props, language, voice, rate, sleep };

  const [player] = useState(
    () =>
      new NarrationPlayer(() => {
        const { props: view, language: lang, voice: activeVoice, rate: speed, sleep: stopAtEnd } = host.current;
        return {
          root: view.article.current,
          stage: view.viewport.current,
          ready: view.pageReady,
          pageError: view.pageError,
          section: view.section,
          count: view.sections,
          onSection: view.onSection,
          onReveal: view.onReveal,
          language: lang,
          voice: activeVoice,
          rate: speed,
          sleep: stopAtEnd,
        };
      }),
  );

  const { state, message, caption: spokenText, index, total } = useSyncExternalStore(
    player.subscribe,
    player.getSnapshot,
  );
  const isPlaying = state === "playing" || state === "loading";
  const portal = button.current?.closest(".book-reader");

  const reloadVoices = useCallback(() => {
    const revision = ++libraryVersion.current;
    setLoadingVoices(true);
    void systemVoices()
      .then(list => {
        if (revision === libraryVersion.current) {
          setVoices(list);
          setVoiceError("");
        }
      })
      .catch(error => {
        if (revision === libraryVersion.current) {
          setVoiceError(cleanSpeechError(error));
        }
      })
      .finally(() => {
        if (revision === libraryVersion.current) {
          setLoadingVoices(false);
        }
      });
  }, []);

  useEffect(() => {
    reloadVoices();
    return () => {
      libraryVersion.current++;
    };
  }, [reloadVoices]);

  useEffect(
    () => () => {
      player.stop();
      preview.current?.abort();
    },
    [player, props.bookId],
  );

  useEffect(() => {
    const stop = () => {
      player.stop();
      preview.current?.abort();
    };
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
    return () => {
      observer.disconnect();
      root.removeEventListener("click", click);
    };
  }, [player, props.section, props.pageReady, props.pageError, props.article]);

  useEffect(() => {
    preview.current?.abort();
    player.settingsChanged();
  }, [player, voice?.id, rate]);

  useEffect(() => {
    if (!open || !requestedStart.current) return;
    if (voice) {
      const { offset } = requestedStart.current;
      requestedStart.current = null;
      player.start(offset);
    } else if (!loadingVoices && voices.length === 0) {
      setSettings(true);
    }
  }, [open, voice, loadingVoices, voices.length, player]);

  useEffect(() => {
    const root = button.current?.closest(".book-reader");
    const handle = (event: Event) => {
      const offset = (event as CustomEvent<number | undefined>).detail;
      preview.current?.abort();
      if (host.current.voice) {
        requestedStart.current = null;
        player.start(offset);
      } else {
        if (!loadingVoices) setSettings(true);
        requestedStart.current = { offset };
      }
      setOpen(true);
    };
    root?.addEventListener(requestRead, handle);
    return () => root?.removeEventListener(requestRead, handle);
  }, [player, loadingVoices]);

  function close() {
    requestedStart.current = null;
    preview.current?.abort();
    player.stop();
    setSettings(false);
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }

  function cycleSpeed() {
    const idx = speeds.indexOf(rate);
    const nextRate = speeds[(idx + 1) % speeds.length];
    setRate(nextRate);
    remember("rate", String(nextRate));
  }

  function sampleVoice() {
    if (preview.current) {
      preview.current.abort();
      return;
    }
    if (!voice) return;
    player.pauseForPreview();
    const active = new AbortController();
    preview.current = active;
    setPreviewing(true);
    setPreviewError("");
    const sample = "The library was quiet. She turned the page and began a new chapter.";
    void speakClip(voice, sample, rate, active.signal, { started() {}, control() {} })
      .catch(error => {
        if (!active.signal.aborted) {
          setPreviewError(cleanSpeechError(error));
        }
      })
      .finally(() => {
        if (preview.current === active) {
          preview.current = null;
          setPreviewing(false);
        }
      });
  }

  function show() {
    if (open) {
      close();
      return;
    }
    const offset = props.article.current ? selectedOffset(props.article.current) : undefined;
    if (voice) {
      requestedStart.current = null;
      player.start(offset);
    } else {
      requestedStart.current = { offset };
      if (!loadingVoices) setSettings(true);
    }
    setOpen(true);
    requestAnimationFrame(() => playButton.current?.focus({ preventScroll: true }));
  }

  const noVoices = voices.length === 0 && !loadingVoices;
  const displaySection =
    props.sectionTitle.trim() ||
    (props.isPdf ? `Page ${props.section + 1}` : `Section ${props.section + 1}`);

  let counterText = voice ? voice.name : "Read aloud";
  if (total > 0) {
    const position = `Sentence ${index + 1} of ${total}`;
    if (state === "loading") counterText = `Preparing · ${position}`;
    else if (state === "paused") counterText = `Paused · ${position}`;
    else if (state === "ended") counterText = `Complete · ${total} sentences`;
    else counterText = position;
  } else if (state === "loading" || (loadingVoices && requestedStart.current)) {
    counterText = "Starting audio…";
  } else if (state === "paused") {
    counterText = "Paused";
  } else if (state === "ended") {
    counterText = "Reading complete";
  }

  const canGoPrev = Boolean(voice) && (total > 0 ? index > 0 || props.section > 0 : false);
  const canGoNext =
    Boolean(voice) && (total > 0 ? index + 1 < total || props.section + 1 < props.sections : false);

  const selectedVoiceMeta = voice
    ? isNeuralVoice(voice)
      ? `${voice.description || "Offline neural narrator"} · Offline`
      : `${voice.description || "System voice"} · ${voice.lang}`
    : "";

  return (
    <>
      <button
        ref={button}
        type="button"
        className="reader-listen-trigger"
        data-testid="reader-listen"
        aria-label="Read aloud"
        title="Read aloud"
        aria-expanded={open}
        disabled={!props.pageReady && !open}
        onMouseDown={event => event.preventDefault()}
        onClick={show}
      >
        <Headphones size={16} aria-hidden="true" />
        <span>Listen</span>
      </button>

      {open &&
        portal &&
        createPortal(
          <section
            className="reader-narration"
            role="region"
            aria-label="Read aloud"
            data-testid="narration-player"
            data-state={state}
            onKeyDown={event => {
              if (event.key !== "Escape") return;
              event.stopPropagation();
              event.preventDefault();
              if (settings) setSettings(false);
              else close();
            }}
          >
            {focus && spokenText && (
              <p
                className="narration-focus"
                data-testid="narration-focus-text"
                dir="auto"
                aria-label="Spoken passage"
              >
                {spokenText}
              </p>
            )}

            <div className="narration-row">
              <div className="narration-transport">
                <button
                  type="button"
                  className="narration-icon-btn"
                  data-testid="narration-prev"
                  aria-label="Previous sentence"
                  title="Previous sentence"
                  disabled={!canGoPrev}
                  onClick={() => {
                    preview.current?.abort();
                    player.previous();
                  }}
                >
                  <SkipBack size={14} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  ref={playButton}
                  className="narration-play"
                  data-testid="narration-play"
                  data-loading={state === "loading" ? "true" : undefined}
                  aria-label={
                    isPlaying ? "Pause reading" : state === "paused" ? "Resume reading" : "Start reading"
                  }
                  title={isPlaying ? "Pause" : "Play"}
                  disabled={!voice}
                  onClick={() => {
                    preview.current?.abort();
                    if (requestedStart.current && voice) {
                      const { offset } = requestedStart.current;
                      requestedStart.current = null;
                      player.start(offset);
                    } else {
                      player.toggle();
                    }
                  }}
                >
                  {state === "loading" ? (
                    <svg
                      className="narration-spinner"
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.75" />
                      <path
                        d="M14 8a6 6 0 0 0-6-6"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                      />
                    </svg>
                  ) : isPlaying ? (
                    <Pause size={14} fill="currentColor" aria-hidden="true" />
                  ) : (
                    <Play size={14} fill="currentColor" className="narration-play-glyph" aria-hidden="true" />
                  )}
                </button>

                <button
                  type="button"
                  className="narration-icon-btn"
                  data-testid="narration-next"
                  aria-label="Next sentence"
                  title="Next sentence"
                  disabled={!canGoNext}
                  onClick={() => {
                    preview.current?.abort();
                    player.next();
                  }}
                >
                  <SkipForward size={14} aria-hidden="true" />
                </button>
              </div>

              <div className="narration-caption">
                <strong dir="auto" title={displaySection}>
                  {displaySection}
                </strong>
                <span className="narration-counter">{counterText}</span>
              </div>

              <button
                type="button"
                className="narration-speed-pill"
                data-testid="narration-speed-pill"
                aria-label={`Playback speed ${rate}x`}
                title="Cycle reading speed"
                onClick={cycleSpeed}
              >
                {rate}×
              </button>

              <button
                type="button"
                data-testid="narration-settings"
                className="narration-icon-btn narration-options"
                aria-label="Reading voice and speed"
                title="Reading voice and settings"
                aria-expanded={settings}
                onClick={() => setSettings(value => !value)}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
              </button>

              <button
                type="button"
                className="narration-icon-btn"
                aria-label="Stop and close read aloud"
                title="Stop and close"
                data-testid="narration-close"
                onClick={close}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            {(settings || noVoices) && (
              <div className="narration-settings">
                {voices.length > 0 && (
                  <div className="narration-field narration-field-full">
                    <label htmlFor="folio-narration-voice">
                      <span className="narration-field-label">Narrator</span>
                      <AppSelect
                        id="folio-narration-voice"
                        value={voice?.id || ""}
                        data-testid="narration-voice"
                        onChange={event => {
                          setRequestedVoice(event.target.value);
                          remember("voice", event.target.value);
                        }}
                      >
                        <option value="" disabled>
                          Choose a narrator
                        </option>
                        {neuralVoices.length > 0 && (
                          <optgroup label="Neural Audiobook Voices">
                            {neuralVoices.map(item => (
                              <option value={item.id} key={item.id}>
                                {item.name} — {item.description || "Offline neural narrator"}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {osVoices.length > 0 && (
                          <optgroup label="System Voices">
                            {osVoices.map(item => (
                              <option value={item.id} key={item.id}>
                                {item.name} · {item.lang}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </AppSelect>
                    </label>
                    {selectedVoiceMeta && <span className="narration-voice-meta">{selectedVoiceMeta}</span>}
                  </div>
                )}

                <div className="narration-controls-bar">
                  <label className="narration-field narration-rate-field">
                    <span className="narration-field-label">Pace</span>
                    <AppSelect
                      value={rate}
                      data-testid="narration-rate"
                      onChange={event => {
                        setRate(Number(event.target.value));
                        remember("rate", event.target.value);
                      }}
                    >
                      {speeds.map(speed => (
                        <option key={speed} value={speed}>
                          {speed}×
                        </option>
                      ))}
                    </AppSelect>
                  </label>

                  {voice && (
                    <button
                      type="button"
                      className="narration-preview-btn"
                      data-testid="narration-preview"
                      onClick={sampleVoice}
                      aria-pressed={previewing}
                    >
                      {previewing ? (
                        <Square size={12} fill="currentColor" aria-hidden="true" />
                      ) : (
                        <Volume2 size={14} aria-hidden="true" />
                      )}
                      <span>{previewing ? "Stop preview" : "Preview voice"}</span>
                    </button>
                  )}
                </div>

                <div className="narration-toggles">
                  <label className="narration-sleep">
                    <input
                      type="checkbox"
                      checked={focus}
                      data-testid="narration-focus"
                      onChange={event => {
                        setFocus(event.target.checked);
                        remember("focus", event.target.checked ? "on" : "off");
                      }}
                    />
                    <span>Focus spoken sentence</span>
                  </label>

                  <label className="narration-sleep">
                    <input
                      type="checkbox"
                      checked={sleep}
                      data-testid="narration-sleep"
                      onChange={event => setSleep(event.target.checked)}
                    />
                    <span>Stop at end of {props.isPdf ? "page" : "chapter"}</span>
                  </label>
                </div>

                {isTauri() && <NarratorPackButton onInstalled={reloadVoices} />}
              </div>
            )}

            {previewError && (
              <p role="alert" className="narration-error">
                {previewError}
              </p>
            )}

            {(state === "error" || noVoices) && (
              <p role="alert" className="narration-error">
                {noVoices
                  ? voiceError ||
                    (isTauri()
                      ? "Install the neural voice pack or enable a system voice to start listening."
                      : "No speech synthesis voices were reported by this browser.")
                  : message}
              </p>
            )}
          </section>,
          portal,
        )}
    </>
  );
}
