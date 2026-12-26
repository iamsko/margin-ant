// The microphone in the bar above a note, and the small strip at the bottom of the note while it listens.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Mic, X } from "lucide-react";
import type { Spoken } from "./spoken";
import { cancelInstall, checkVoice, dismissVoiceError, dropVoice, installVoice, chooseMic, startVoice, stopVoice, useVoice, voiceLevel, warmVoice } from "./listen";
import "./voice.css";

interface Props {
  noteId: string;
  /** Where the strip is drawn. */
  pane: () => HTMLElement | null;
  /** True while this note has the keyboard, so two notes side by side do not both answer the shortcut. */
  ownsKeys: (event: KeyboardEvent) => boolean;
  onSpoken: (spoken: Spoken) => void;
  /** The words being said, before they are written. Empty when there are none. */
  onHearing: (text: string) => void;
}

export function VoiceButton({ noteId, pane, ownsKeys, onSpoken, onHearing }: Props) {
  const voice = useVoice();
  const [asking, setAsking] = useState(false);
  const owner = useRef(crypto.randomUUID()).current;
  const spoken = useRef(onSpoken);
  spoken.current = onSpoken;
  const hearing = useRef(onHearing);
  hearing.current = onHearing;
  const mine = voice.owner === owner;
  const on = mine && voice.phase !== "off";

  useEffect(() => { void checkVoice(); }, []);
  // Another note was opened here: words must not land in it.
  useEffect(() => () => dropVoice(owner), [noteId, owner]);
  // The download finished while its card was open.
  const ready = voice.setup?.ready ?? false;
  useEffect(() => { if (ready) setAsking(false); }, [ready]);

  const toggle = () => {
    if (on) stopVoice();
    else if (!ready) setAsking((v) => !v);
    else void startVoice(owner, (s) => spoken.current(s), (t) => hearing.current(t));
  };
  const toggleNow = useRef(toggle);
  toggleNow.current = toggle;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!ownsKeys(event) || event.repeat) return;
      if (event.key === "Escape" && on && voice.phase === "listening") { event.preventDefault(); stopVoice(); return; }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "KeyD") { event.preventDefault(); toggleNow.current(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [on, voice.phase, ownsKeys]);

  if (!voice.setup?.supported) return null;
  const host = pane();
  const showError = voice.error && (mine || (!voice.owner && !asking));
  return (
    <>
      <button type="button" className={`bar-tool voice-button${on ? " is-on" : ""}`} aria-pressed={on} aria-label={on ? "Stop voice typing" : "Voice typing"} title={on ? "Stop (Ctrl+Shift+D)" : "Type with your voice (Ctrl+Shift+D)"}
        onMouseDown={(e) => e.preventDefault()} onPointerEnter={warmVoice} onClick={toggle} data-testid="toolbar-voice"><Mic size={16} /></button>
      {host && (on || asking || showError) ? createPortal(
        <div className="voice-dock" onMouseDown={(e) => e.preventDefault()}>
          {on ? (
            <div className="voice-strip" role="status" data-phase={voice.phase} data-testid="voice-strip">
              <Bars />
              <span className="voice-say">{voice.phase === "opening" ? "Opening the microphone…" : voice.phase === "finishing" ? "Writing the last words…" : voice.silent ? "I can't hear you" : !voice.warm ? "Start talking" : "Listening"}</span>
              {voice.mics.length > 1 ? (
                <label className="voice-mic" title="Which microphone to listen to"><span>{voice.mics.find((m) => m.id === voice.mic)?.name ?? voice.mics[0].name}</span><ChevronDown size={12} aria-hidden="true" />
                  <select aria-label="Microphone" value={voice.mic} onMouseDown={(e) => e.stopPropagation()} onChange={(e) => chooseMic(e.target.value)}>{voice.mics.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
                </label>
              ) : null}
              <button type="button" className="voice-done" onClick={stopVoice} disabled={voice.phase === "finishing"} data-testid="voice-done">Done</button>
            </div>
          ) : asking ? (
            <div className="voice-card" role="dialog" aria-label="Set up voice typing">
              <strong>Type with your voice</strong>
              {voice.install ? <>
                <p>{voice.install.stage}{voice.install.part !== null ? ` · ${Math.round(voice.install.part * 100)}%` : "…"}</p>
                <progress value={voice.install.part ?? undefined} max={1} />
                <div><button type="button" onClick={cancelInstall}>Cancel</button></div>
              </> : <>
                <p>It works without the internet, and what you say stays on this computer. It needs one download of about {voice.setup.megabytes} MB.</p>
                {voice.error ? <p className="voice-problem" role="alert">{voice.error}</p> : null}
                <div><button type="button" onClick={() => { setAsking(false); dismissVoiceError(); }}>Not now</button><button type="button" className="is-main" onClick={() => void installVoice()}>Download</button></div>
              </>}
            </div>
          ) : (
            <div className="voice-strip is-error" role="alert"><span className="voice-say">{voice.error}</span><button type="button" className="voice-close" aria-label="Dismiss" onClick={dismissVoiceError}><X size={14} /></button></div>
          )}
        </div>, host) : null}
    </>
  );
}

/** Five bars that move with the voice. */
function Bars() {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0, shown = 0;
    const draw = () => {
      shown += (voiceLevel.now - shown) * 0.28;
      box.current?.childNodes.forEach((bar, i) => {
        const reach = [0.55, 0.85, 1, 0.8, 0.5][i];
        (bar as HTMLElement).style.transform = `scaleY(${0.16 + Math.min(0.84, shown * reach * 1.6)})`;
      });
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);
  return <span className="voice-bars" ref={box} aria-hidden="true"><i /><i /><i /><i /><i /></span>;
}
