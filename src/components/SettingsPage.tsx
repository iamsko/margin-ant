import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Archive, Smartphone, ArrowDownToLine, ArrowLeft, Database, ExternalLink, FolderOpen, Layers, Palette, RefreshCw, RotateCcw } from "lucide-react";
import { ROOM_NAMES, type RoomMod } from "./libraryRooms";
import { MODS } from "../mods/registry";
import type { ThemeMode } from "../types";
import { THEMES } from "../lib/themes";
import {
  APP_VERSION,
  checkForReleaseUpdates,
  getUpdateSnapshot,
  installAvailableUpdate,
  openReleasesPage,
  subscribeUpdateStore,
} from "../lib/updater";
import { PhoneAccessSettings } from "../phone/PhoneAccessSettings";
import "../styles/settings.css";
import "../styles/updater.css";
import "../styles/theme-picker.css";
import { setCoversPaused, useCoversPaused } from "../lib/coverMotion";
import { setZoomOff, useZoomOff } from "../lib/spaceZoom";
import { TEXT_STRENGTHS, setTextStrength, useTextStrength } from "../lib/textStrength";
import { BackdropPanel } from "./BackdropPanel";
import { AppSelect } from "./AppSelect";
import { ModalDialog } from "./ModalDialog";
import { useDeskLamp } from "../lib/useDeskLamp";
import { clampHour, clampStrength, withoutHold, type LampMode } from "../lib/deskLampModel";

const mods: {id:RoomMod; Icon:typeof Layers; text:string}[] = MODS.map(m => ({id:m.id, Icon:m.icon, text:m.about}));
const sections = [{name:"Mods", Icon:Layers}, {name:"Appearance & Themes", Icon:Palette}, {name:"Phone access", Icon:Smartphone}, {name:"Vault", Icon:Database}, {name:"Updates", Icon:ArrowDownToLine}] as const;
type Props = {enabledMods:Record<RoomMod,boolean>; modBusy:boolean; modError:string; onToggleMod:(id:RoomMod)=>void; theme: ThemeMode; onSetTheme: (theme: ThemeMode) => void; onBack: () => void; roomName: string; onOpenVaultFolder: () => void; onBackupVault: () => void; onRestoreVault: () => void};
export function SettingsPage(props: Props) {
  const [section,setSection] = useState<typeof sections[number]["name"]>("Mods");
  const update = useSyncExternalStore(subscribeUpdateStore, getUpdateSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  const coversPaused = useCoversPaused();
  const zoomOff = useZoomOff();
  useEffect(() => { heading.current?.focus(); }, []);
  return <div className="folio-settings">
    <header className="library-bar"><div className="library-bar-inner"><button className="library-back" onClick={props.onBack}><ArrowLeft size={15}/> Back to {props.roomName}</button></div></header>
    <div className="fs-scroll"><div className="fs-layout">
      <aside className="fs-nav"><h1 tabIndex={-1} ref={heading}>Settings</h1><nav aria-label="Settings sections">{sections.map(({name,Icon})=><button key={name} aria-current={section===name?"page":undefined} onClick={()=>setSection(name)}><Icon size={17}/>{name}</button>)}</nav></aside>
      <section className="fs-content" aria-label={section}>
        <h2>{section}</h2>
        {section==="Mods"?<>
          <p className="fs-intro">Choose which rooms appear in your room menu.</p>
          <ul className="fs-rooms">
            {mods.map(({id,Icon,text})=>(
              <li key={id}>
                <Icon aria-hidden="true" size={24} strokeWidth={1.4}/>
                <div><h3>{ROOM_NAMES[id]}</h3><p id={"mod-about-"+id}>{text}</p></div>
                <button type="button" className="fs-mod-toggle" role="switch"
                  aria-label={"Enable "+ROOM_NAMES[id]} aria-describedby={"mod-about-"+id}
                  aria-checked={props.enabledMods[id]} disabled={props.modBusy} onClick={()=>props.onToggleMod(id)}>
                  <span aria-hidden="true"/>{props.enabledMods[id]?"On":"Off"}
                </button>
              </li>
            ))}
          </ul>
          {props.modError && <p role="alert">{props.modError}</p>}
          <OpenSourceNotices />
        </>:section==="Appearance & Themes"?<>
          <p className="fs-intro">Choose the surface you write on, or put your own picture or video behind it.</p>
          {props.theme==="picture" && <BackdropPanel/>}
          <fieldset className="theme-grid" aria-label="Theme">
            {THEMES.map(({ id, name, detail, sample }) => <label key={id} className="theme-card" data-on={props.theme===id || undefined}>
              <input type="radio" name="folio-theme" aria-label={name+" theme"} checked={props.theme===id} onChange={()=>props.onSetTheme(id)}/>
              <span aria-hidden="true" className="theme-preview" style={{ background: sample.ground, ["--tp-rail" as string]: sample.rail, ["--tp-paper" as string]: sample.paper, ["--tp-ink" as string]: sample.ink, ["--tp-accent" as string]: sample.accent }}>
                <i className="tp-rail" /><i className="tp-paper"><b /><b /><b /><em /></i>
              </span>
              <strong>{name}</strong><small>{detail}</small>
            </label>)}
          </fieldset>
          <TextStrengthSetting/>
          <label className="fs-glass">
            <span><strong>Play moving covers</strong><small>GIF and video covers on your spaces move.</small></span>
            <input type="checkbox" role="switch" checked={!coversPaused} data-testid="covers-motion"
              onChange={(e) => setCoversPaused(!e.target.checked)} />
          </label>
          <label className="fs-glass">
            <span><strong>Animate opening a space</strong><small>Its square grows into your notes.</small></span>
            <input type="checkbox" role="switch" checked={!zoomOff} data-testid="space-zoom"
              onChange={(e) => setZoomOff(!e.target.checked)} />
          </label>
          <DeskLampSettings/>
                  </>:section==="Phone access"?<PhoneAccessSettings/>:section==="Vault"?<>
          <p className="fs-intro">Manage the local files and backups for your workspace.</p>
          <div className="fs-vault">{[{title:"Open vault folder",text:"View your workspace files in Explorer.",Icon:FolderOpen,action:props.onOpenVaultFolder},{title:"Back up vault",text:"Export a backup to a location you choose.",Icon:Archive,action:props.onBackupVault},{title:"Restore backup",text:"Choose a backup to restore your workspace.",Icon:RotateCcw,action:props.onRestoreVault}].map(({title,text,Icon,action})=><button key={title} onClick={action}><Icon size={20}/><span><strong>{title}</strong><small>{text}</small></span></button>)}</div>
        </>:<>
          <p className="fs-intro">Margin Ant checks marginant.com for new versions and tells you when one is ready.</p>
          <div className="fs-updates-card">
            <div className="fs-updates-row">
              <div className="fs-updates-version">
                <strong>Margin Ant {update.info?.currentVersion || APP_VERSION}</strong>
                <small>
                  {update.status === "checking"
                    ? "Checking marginant.com…"
                    : update.statusMessage
                      ? update.statusMessage
                      : "Updates come from marginant.com"}
                </small>
              </div>
              <div className="fs-updates-buttons">
                <button
                  type="button"
                  className="fs-update-btn-secondary"
                  disabled={update.status === "checking" || update.status === "downloading" || update.status === "restarting"}
                  onClick={() => void checkForReleaseUpdates({ manual: true })}
                  data-testid="settings-check-updates-btn"
                >
                  <RefreshCw size={14} />
                  <span>{update.status === "checking" ? "Checking…" : "Check for updates"}</span>
                </button>
                <button
                  type="button"
                  className="fs-update-btn-secondary"
                  onClick={() => void openReleasesPage(update.info?.releaseUrl)}
                >
                  <span>Download page</span>
                  <ExternalLink size={13} />
                </button>
              </div>
            </div>

            {update.info?.updateAvailable && (
              <div className="fs-updates-available" role="status">
                <h3>Update available: Margin Ant {update.info.latestVersion || update.info.tagName}</h3>
                {update.info.releaseNotes && <p>{update.info.releaseNotes}</p>}
                {update.progress && (
                  <progress
                    value={update.progress.total > 0 ? update.progress.received : undefined}
                    max={update.progress.total > 0 ? update.progress.total : 1}
                  />
                )}
                <div className="fs-updates-buttons">
                  <button
                    type="button"
                    className="fs-update-btn-primary"
                    disabled={update.status === "downloading" || update.status === "restarting"}
                    onClick={() => void installAvailableUpdate()}
                  >
                    <ArrowDownToLine size={14} />
                    <span>
                      {update.status === "downloading" || update.status === "restarting"
                        ? "Installing update…"
                        : "Update & restart"}
                    </span>
                  </button>
                </div>
              </div>
            )}

            {update.error && <p className="sko-update-error" role="alert">{update.error}</p>}
          </div>
        </>}
      </section>
    </div></div>
  </div>;
}

function OpenSourceNotices() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    void fetch("/documents/notices.txt", { signal: request.signal })
      .then(response => {
        if (!response.ok || response.headers.get("content-type")?.includes("text/html")) {
          throw new Error("Notices unavailable");
        }
        return response.text();
      })
      .then(value => { if (!request.signal.aborted) setText(value); })
      .catch(() => { if (!request.signal.aborted) setText(""); });
    return () => request.abort();
  }, [open]);
  return (
    <div className="fs-notices" onKeyDown={e => { if (open) e.stopPropagation(); }}>
      <button type="button" aria-haspopup="dialog" onClick={() => { setText(null); setOpen(true); }}>
        Open-source notices
      </button>
      <ModalDialog open={open} title="Open-source notices" onClose={() => setOpen(false)}>
        {text === null ? <p role="status">Loading notices…</p>
          : text ? <pre tabIndex={0}>{text}</pre>
          : <p role="alert">Couldn’t load the notices. Close this dialog and try again.</p>}
      </ModalDialog>
    </div>
  );
}

const lampModes: {id:LampMode; label:string}[] = [{id:"auto", label:"Auto"}, {id:"on", label:"On"}, {id:"off", label:"Off"}];
const hourLabel = (h:number) => `${String(h).padStart(2,"0")}:00`;

function DeskLampSettings() {
  const { settings, setSettings } = useDeskLamp();
  const hourSelect = (label:string, value:number, set:(h:number)=>void) => (
    <label className="fs-lamp-hour"><span>{label}</span>
      <AppSelect value={value} aria-label={label} onChange={(e) => set(clampHour(Number(e.target.value)))}>
        {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
      </AppSelect>
    </label>
  );
  return <div className="fs-lamp" data-testid="desk-lamp-settings">
    <div className="fs-glass">
      <span><strong>Desk lamp</strong><small id="fs-lamp-hint">Dims the window around your note, like writing under a lamp. Ctrl+Shift+L</small></span>
      <div className="fs-seg" role="group" aria-label="Desk lamp" aria-describedby="fs-lamp-hint">
        {lampModes.map(({id,label}) => <button key={id} type="button" aria-pressed={settings.mode===id}
          onClick={() => setSettings({ ...withoutHold(settings), mode: id })}>{label}</button>)}
      </div>
    </div>
    {settings.mode==="auto" ? <div className="fs-lamp-row">
      <span><strong>Lamp hours</strong><small>{settings.from===settings.to ? "Pick two different hours." : "Lights itself between these hours."}</small></span>
      <div className="fs-lamp-pair">
        {hourSelect("From", settings.from, (from) => setSettings({ ...withoutHold(settings), from }))}
        {hourSelect("Until", settings.to, (to) => setSettings({ ...withoutHold(settings), to }))}
      </div>
    </div> : null}
    <label className="fs-glass">
      <span><strong>Strength</strong><small>How dark the room around the note gets.</small></span>
      <input type="range" min={0} max={100} value={Math.round(settings.strength * 100)} aria-label="Desk lamp strength"
        onChange={(e) => setSettings({ ...settings, strength: clampStrength(Number(e.target.value) / 100) })} />
    </label>
  </div>;
}

/** How strong the writing looks. Soft is easiest on the eyes, especially on dark themes. */
function TextStrengthSetting() {
  const value = useTextStrength();
  return <div className="fs-glass">
    <span><strong>Text strength</strong><small id="fs-text-hint">How bright the writing is in your notes and the Sidekick. Soft is easier on the eyes, most of all on dark themes.</small></span>
    <div className="fs-seg" role="group" aria-label="Text strength" aria-describedby="fs-text-hint">
      {TEXT_STRENGTHS.map(({id,label}) => <button key={id} type="button" aria-pressed={value===id} data-testid={"text-"+id}
        onClick={() => setTextStrength(id)}>{label}</button>)}
    </div>
  </div>;
}
