import { lazy, Suspense, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FileText, FilePenLine, PanelRight, X } from "lucide-react";
import { activeId } from "../windows/desk";
import { useDesk } from "../windows/deskStore";
import { DocumentBridge } from "./documentBridge";
import { PaneId } from "../windows/paneScope";
import { registerWindowSave } from "../lib/windowCloseSave";
import { storeDocument, type Output } from "./documentFiles";
import "./documents.css";

type Kind = "pdf" | "writer";
const title = { pdf: "PDF", writer: "Writer" };
const channel = { pdf: "pdfcraft:", writer: "wordcraft:" };
type Status = { phase: "opening" | "ready" | "failed"; message?: string; pending?: boolean; writing?: boolean };
type MoveTarget = HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void };
const warm = new Map<Kind, Session>();
const DocumentSidekick = lazy(() => import("./DocumentSidekick"));

// Keep one live editor per main room. An atomic DOM move preserves the canvas,
// open files, undo history and Wasm instance across navigation. Secondary panes
// own independent sessions and release them when closed.
class Session {
  frame = document.createElement("iframe");
  status: Status = { phase: "opening" };
  private dirty = false;
  private outputs: (Output & { deferred?: boolean; earlier?: boolean })[] = [];
  private writing = false;
  private feedback?: number;
  private unsubscribe: () => void;
  private timeout: number;
  private parking?: HTMLDivElement;
  private attached?: (status: Status) => void;
  private disposed = false;
  readonly kind: Kind;
  readonly pane: string;
  readonly assistant: DocumentBridge;

  constructor(kind: Kind, pane: string) {
    this.kind = kind;
    this.pane = pane;
    this.assistant = new DocumentBridge(kind, this.frame);
    const frame = this.frame;
    frame.title = title[kind];
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-downloads allow-modals");
    frame.allow = "clipboard-read; clipboard-write; local-fonts";
    frame.src = `/documents/${kind}/index.html?host=parent&embedded&webgl`;
    window.addEventListener("message", this.receive);
    this.unsubscribe = registerWindowSave(pane, this.safeToLeave, () =>
      this.dirty || this.outputs.length ? title[kind] : undefined);
    this.timeout = window.setTimeout(() => {
      if (this.status.phase === "opening") this.view({ phase: "failed" });
    }, 45_000);
  }

  private view(change: Partial<Status>) {
    this.status = { ...this.status, ...change };
    this.attached?.(this.status);
  }

  private canPark() {
    return this.pane === "main" && typeof (document.body as MoveTarget).moveBefore === "function";
  }

  private safeToLeave = (_retry: boolean, target?: string) => {
    if (target && this.canPark()) return true;
    if (this.writing) return false;
    if (!this.dirty && !this.outputs.length) return true;
    // Closing the native window uses the app's own unsaved-changes dialog.
    if (!target) return false;
    return window.confirm(`Discard unsaved changes in ${title[this.kind]}? Choose Cancel to go back and save your document.`);
  };

  attach(el: HTMLElement, update: (s: Status) => void) {
    this.attached = update;
    update(this.status);
    if (this.frame.isConnected) {
      (el as MoveTarget).moveBefore!(this.frame, null);
      this.parking?.remove();
    } else {
      el.appendChild(this.frame);
    }
    if (this.canPark()) warm.set(this.kind, this);
  }

  detach() {
    this.attached = undefined;
    if (this.canPark() && this.frame.isConnected && this.status.phase !== "failed") {
      this.parking ??= document.createElement("div");
      this.parking.hidden = true;
      this.parking.inert = true;
      document.body.append(this.parking);
      (this.parking as MoveTarget).moveBefore!(this.frame, null);
    } else this.dispose();
  }

  dispose() {
    if (warm.get(this.kind) === this) warm.delete(this.kind);
    window.clearTimeout(this.timeout);
    window.clearTimeout(this.feedback);
    this.unsubscribe();
    window.removeEventListener("message", this.receive);
    this.disposed = true;
    this.frame.remove();
    this.parking?.remove();
  }

  private receive = (event: MessageEvent) => {
    if (event.source !== this.frame.contentWindow || event.origin !== location.origin) return;
    const msg = event.data;
    const prefix = channel[this.kind];
    if (typeof msg?.type !== "string" || !msg.type.startsWith(prefix)) return;
    switch (msg.type.slice(prefix.length)) {
      case "ready":
        window.clearTimeout(this.timeout);
        this.view({ phase: "ready" });
        break;
      case "failed":
        window.clearTimeout(this.timeout);
        if (this.status.phase === "ready") this.notice("The document could not be opened.");
        else this.view({ phase: "failed" });
        break;
      case "dirty":
        this.dirty = msg.dirty === true;
        break;
      case "save": {
        if (!(msg.bytes instanceof ArrayBuffer) || typeof msg.name !== "string") return;
        const name = msg.name.slice(0, 255) || (this.kind === "writer" ? "Document.docx" : "Document.pdf");
        // A canceled export may be a different document with the same display
        // name. Retain it for explicit recovery, never ahead of a fresh save.
        for (const old of this.outputs) {
          if (old.name === name) old.earlier = true;
        }
        const held = this.outputs.findIndex(output => output.deferred);
        this.outputs.splice(held < 0 ? this.outputs.length : held, 0, { name, bytes: msg.bytes });
        void this.write();
        break;
      }
    }
  };

  private notice(message: string) {
    if (this.outputs.length) return;
    window.clearTimeout(this.feedback);
    this.view({ message });
    this.feedback = window.setTimeout(() => this.view({ message: undefined }), 3200);
  }

  private showPending(prefix = "") {
    const next = this.outputs[0];
    const description = next.earlier ? `An earlier export of ${next.name}` : next.name;
    const more = this.outputs.length > 1 ? ` (+${this.outputs.length - 1} more)` : "";
    this.view({ message: `${prefix}${description} hasn’t been saved.${more}`, pending: true });
  }

  // Keep canceled or failed transfers until explicitly retried or discarded.
  // A new save can proceed independently without opening an old dialog.
  async write() {
    if (this.writing || !this.outputs.length || this.disposed) return;
    window.clearTimeout(this.feedback);
    this.writing = true;
    this.view({ message: "Saving…", pending: false, writing: true });
    let last = "";
    try {
      do {
        const next = this.outputs[0];
        const suggestion = next.earlier && next.deferred
          ? next.name.replace(/(\.[^.]+)?$/, " (earlier)$1") : next.name;
        // Keep the active transfer first even if a new export arrives during a retry.
        next.deferred = false;
        const name = await storeDocument({ name: suggestion, bytes: next.bytes });
        if (name === null) {
          next.deferred = true;
          this.showPending();
          return;
        }
        last = name;
        this.outputs.shift();
      } while (this.outputs.length && !this.outputs[0].deferred && !this.disposed);
      if (!this.disposed) {
        if (this.outputs.length) this.showPending(`Saved ${last}. `);
        else this.notice(`Saved ${last}`);
      }
    } catch (error) {
      this.outputs[0].deferred = true;
      this.showPending(`${String(error)} `);
    } finally {
      this.writing = false;
      this.view({ writing: false });
    }
  }

  dismiss() {
    if (this.writing) return;
    if (this.outputs.length && !window.confirm("Discard this unsaved export? The file on disk will stay unchanged.")) return;
    this.outputs.shift();
    if (this.outputs.length) this.showPending();
    else this.view({ message: undefined, pending: false });
  }

  async drop(paths: string[]) {
    const allowed = this.kind === "pdf" ? /[.]pdf$/i : /[.](doc[xmt]?|dot[xm]?|odt|rtf|txt|md|html?|epub)$/i;
    const files = paths.filter(p => allowed.test(p));
    if (!files.length) {
      this.notice(this.kind === "pdf" ? "Drop a PDF file here." : "Drop a document such as a .docx or .odt file here.");
      return;
    }
    for (const path of files) {
      try {
        const bytes = await invoke<ArrayBuffer>("take_document_drop", { path });
        const name = path.split(/[\\/]/).pop();
        if (!this.disposed) this.frame.contentWindow?.postMessage({ type: channel[this.kind] + "open", name, bytes }, location.origin, [bytes]);
      } catch (error) {
        this.notice(String(error));
      }
    }
  }
}

export function DocumentRoom({ kind }: { kind: Kind }) {
  const pane = useContext(PaneId);
  const active = activeId(useDesk()) === pane;
  const [panel, setPanel] = useState<DocumentBridge | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const slot = document.getElementById("document-actions");
  const container = useRef<HTMLDivElement>(null);
  const current = useRef<Session | null>(null);
  const [status, setStatus] = useState<Status>({ phase: "opening" });
  const [attempt, setAttempt] = useState(0);
  const Icon = kind === "pdf" ? FileText : FilePenLine;
  useLayoutEffect(() => {
    const el = container.current!;
    const session = (pane === "main" && warm.get(kind)) || new Session(kind, pane);
    current.current = session;
    setPanel(session.assistant.open ? session.assistant : null);
    session.attach(el, setStatus);
    let alive = true;
    let stop: (() => void) | undefined;
    if (isTauri()) {
      void getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (!alive || payload.type !== "drop" || session.status.phase !== "ready") return;
        const { x, y } = payload.position;
        if (document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio) === session.frame) {
          void session.drop(payload.paths);
        }
      }).then(unlisten => { if (alive) stop = unlisten; else unlisten(); }).catch(() => {});
    }
    return () => {
      alive = false;
      stop?.();
      session.detach();
      current.current = null;
    };
  }, [kind, pane, attempt]);

  function toggle(open: boolean) {
    const assistant = current.current?.assistant;
    if (!assistant) return;
    assistant.open = open;
    setPanel(open ? assistant : null);
    if (!open) trigger.current?.focus();
  }
  const action = <button type="button" className="document-toggle" ref={trigger} disabled={status.phase !== "ready"}
    onClick={() => toggle(!panel)} data-testid="document-sidekick" title={`Sidekick for ${title[kind]}`}
    aria-expanded={!!panel} aria-label={`Sidekick for ${title[kind]}`}>
    <PanelRight size={15} /><span>Sidekick</span>
  </button>;
  return (
    <div className="document-room" data-mod={kind} data-phase={status.phase}>
      {active && (slot ? createPortal(action, slot) : !isTauri() && action)}
      <div className="document-editor">
      <div className="document-surface" ref={container} />
      {status.phase !== "ready" && (
        <div className="document-loading" role="status">
          <Icon size={28} strokeWidth={1.6} />
          {status.phase === "failed" ? <>
            <strong>Couldn’t start {title[kind]}</strong>
            <span>Check that graphics acceleration is available.</span>
            <button type="button" onClick={() => setAttempt(i => i + 1)}>Try again</button>
          </> : <span>Opening {title[kind]}…</span>}
        </div>
      )}
      {status.message && <div className="document-feedback" role="status">
        <span>{status.message}</span>
        {status.pending && <button type="button" onClick={() => void current.current?.write()}>Save again</button>}
        {!status.writing && <button type="button" aria-label={status.pending ? "Discard unsaved export" : "Dismiss"}
          onClick={() => current.current?.dismiss()}><X size={14} /></button>}
      </div>}
      </div>
      {panel && status.phase === "ready" && panel.kind === kind &&
        <Suspense fallback={null}><DocumentSidekick bridge={panel} close={() => toggle(false)} /></Suspense>}
    </div>
  );
}
