import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Bot, Archive, CalendarDays, Network, Smartphone, Timer, ArrowDownToLine, ArrowLeft, BookOpen, Database, ExternalLink, Feather, FolderOpen, Layers, Palette, RefreshCw, RotateCcw } from "lucide-react";
import type { ThemeMode } from "../types";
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
import { applyGlassSolid, applyGlassWindow, canBlur, glassBlur, glassSolid, saveGlassBlur } from "../lib/glass";
import { setCoversPaused, useCoversPaused } from "../lib/coverMotion";
import { setZoomOff, useZoomOff } from "../lib/spaceZoom";

export type RoomMod = "calendar" | "focus" | "reading" | "diary" | "skills" | "agent";
const mods: {id:RoomMod; title:string; Icon:typeof Layers; text:string}[] = [
  {id:"focus", title:"Focus", Icon:Timer, text:"A calm full-screen timer with proven work rhythms, today’s plan and pinned notes."},
  {id:"calendar", title:"Calendar", Icon:CalendarDays, text:"Plan days, weeks and months, with repeats, reminders and quick add."},
  {id:"agent", title:"Agent", Icon:Bot, text:"Chat with Anthropic or ChatGPT models using your own API keys."},
  {id:"reading", title:"Reading Room", Icon:BookOpen, text:"Read your books and keep bookmarks and highlights."},
  {id:"diary", title:"Sketchbook", Icon:Feather, text:"Draw, write, and paste photos into an open notebook."},
  {id:"skills", title:"Skill Tree", Icon:Network, text:"Name a skill, grow its tree your way, and light up what you know."},
];
const sections = [{name:"Mods", Icon:Layers}, {name:"Appearance & Themes", Icon:Palette}, {name:"Phone access", Icon:Smartphone}, {name:"Vault", Icon:Database}, {name:"Updates", Icon:ArrowDownToLine}] as const;
type Props = {enabledMods:Record<RoomMod,boolean>; modBusy:boolean; modError:string; onToggleMod:(id:RoomMod)=>void; theme: ThemeMode; onSetTheme: (theme: ThemeMode) => void; onBack: () => void; roomName: string; onOpenVaultFolder: () => void; onBackupVault: () => void; onRestoreVault: () => void};
export function SettingsPage(props: Props) {
  const [section,setSection] = useState<typeof sections[number]["name"]>("Mods");
  const update = useSyncExternalStore(subscribeUpdateStore, getUpdateSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  const [solid,setSolid] = useState(glassSolid);
  const [blur,setBlur] = useState(glassBlur);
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
            {mods.map(({id,title,Icon,text})=>(
              <li key={id}>
                <Icon aria-hidden="true" size={24} strokeWidth={1.4}/>
                <div><h3>{title}</h3><p id={"mod-about-"+id}>{text}</p></div>
                <button type="button" className="fs-mod-toggle" role="switch"
                  aria-label={"Enable "+title} aria-describedby={"mod-about-"+id}
                  aria-checked={props.enabledMods[id]} disabled={props.modBusy} onClick={()=>props.onToggleMod(id)}>
                  <span aria-hidden="true"/>{props.enabledMods[id]?"On":"Off"}
                </button>
              </li>
            ))}
          </ul>
          {props.modError && <p role="alert">{props.modError}</p>}
        </>:section==="Appearance & Themes"?<>
          <p className="fs-intro">Choose the surface you write on.</p>
          <fieldset className="fs-theme-list" aria-label="Theme">
            {([
              ["warm","Warm","Soft ivory paper and warm ink."],
              ["light","Light","Bright white paper and crisp type."],
              ["dark","Dark","Charcoal surfaces and soft white text."],
              ["glass","Glass","A translucent window with a frosted finish."],
            ] as const).map(([id,name,detail])=><label key={id} className="fs-theme-row">
              <span aria-hidden="true" className={"fs-theme-sample sample-"+id}>Aa</span>
              <span><strong>{name}</strong><small>{detail}</small></span>
              <input type="radio" name="folio-theme" aria-label={name+" theme"} checked={props.theme===id} onChange={()=>props.onSetTheme(id)}/>
            </label>)}
          </fieldset>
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
          {props.theme === "glass" && (canBlur() ? <label className="fs-glass">
            <span><strong>Blur what is behind</strong><small>Softens whatever sits behind the window.</small></span>
            <input type="checkbox" role="switch" checked={blur} data-testid="glass-blur"
              onChange={(e) => { setBlur(e.target.checked); saveGlassBlur(e.target.checked); applyGlassWindow(true); }} />
          </label> : <p className="fs-glass fs-glass-note" data-testid="glass-no-blur">Linux does not let an app blur what is behind its window. Use How solid to make text easier to read.</p>)}
          {props.theme === "glass" && <label className="fs-glass">
            <span><strong>How solid</strong><small>Slide right to hide more of what is behind the window.</small></span>
            <input type="range" min={0} max={90} step={5} value={solid} data-testid="glass-solid"
              onChange={(e) => { const next = Number(e.target.value); setSolid(next); applyGlassSolid(next); }} />
          </label>}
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
