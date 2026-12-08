// A slim panel that slides in from the side: pick a template to put in the note, make new ones, save the note as one.
// Nothing here is a note you have to keep: a template is just text, and deleting it is immediate.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { getTemplates, newTemplateId, saveTemplates, type Template } from "../lib/templates";

type Draft = { id: string | null; name: string; md: string };

const firstLine = (md: string) => md.replace(/^#+\s*/gm, "").split("\n").find(l => l.trim())?.trim() ?? "";

export function TemplatesPanel({ open, onClose, noteTitle, getMarkdown, onUse }: {
  open: boolean; onClose: () => void; noteTitle: string; getMarkdown: () => string; onUse: (md: string) => void;
}) {
  const [list, setList] = useState<Template[]>(getTemplates);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removed, setRemoved] = useState<{ t: Template; at: number } | null>(null);

  useEffect(() => { if (open) { setList(getTemplates()); setDraft(null); } }, [open]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { if (draft) setDraft(null); else onClose(); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, draft, onClose]);
  useEffect(() => { if (!removed) return; const t = window.setTimeout(() => setRemoved(null), 6000); return () => window.clearTimeout(t); }, [removed]);

  const commit = (next: Template[]) => { setList(next); saveTemplates(next); };
  const save = () => {
    if (!draft) return;
    const name = draft.name.trim() || "Untitled template";
    const md = draft.md.replace(/\s+$/, "") + "\n";
    commit(draft.id ? list.map(t => (t.id === draft.id ? { ...t, name, md } : t)) : [...list, { id: newTemplateId(), name, md }]);
    setDraft(null);
  };
  const remove = (t: Template) => { commit(list.filter(x => x.id !== t.id)); setRemoved({ t, at: list.indexOf(t) }); };
  const undo = () => { if (!removed) return; const next = [...list]; next.splice(Math.min(removed.at, next.length), 0, removed.t); commit(next); setRemoved(null); };

  return createPortal(
    <aside className="tpl-panel" data-open={open || undefined} aria-hidden={!open} aria-label="Templates" inert={!open}>
      <header>
        <strong>Templates</strong>
        <span />
        <button type="button" title="New template" aria-label="New template" onClick={() => setDraft({ id: null, name: "", md: "" })}><Plus size={15} /></button>
        <button type="button" title="Close" aria-label="Close templates" onClick={onClose}><X size={15} /></button>
      </header>

      {draft ? (
        <form className="tpl-form" onSubmit={e => { e.preventDefault(); save(); }}>
          <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="Template name" aria-label="Template name" autoFocus />
          <textarea value={draft.md} onChange={e => setDraft({ ...draft, md: e.target.value })} placeholder={"Write the template. Markdown works:\n## Heading\n- [ ] a step"} aria-label="Template text" />
          <div className="tpl-actions">
            <button type="button" onClick={() => setDraft(null)}>Cancel</button>
            <button type="submit" className="is-main" disabled={!draft.md.trim()}>Save</button>
          </div>
        </form>
      ) : (
        <>
          <button type="button" className="tpl-save-note" onClick={() => setDraft({ id: null, name: noteTitle && noteTitle !== "Untitled" ? noteTitle : "", md: getMarkdown() })}>
            Save this note as a template
          </button>
          <ul className="tpl-list">
            {list.map(t => (
              <li key={t.id}>
                <button type="button" className="tpl-use" onClick={() => onUse(t.md)} title="Put this in the note">
                  <b>{t.name}</b><small>{firstLine(t.md)}</small>
                </button>
                <button type="button" className="tpl-icon" title="Edit" aria-label={`Edit ${t.name}`} onClick={() => setDraft({ id: t.id, name: t.name, md: t.md })}><Pencil size={13} /></button>
                <button type="button" className="tpl-icon" title="Delete" aria-label={`Delete ${t.name}`} onClick={() => remove(t)}><Trash2 size={13} /></button>
              </li>
            ))}
            {!list.length && <li className="tpl-empty">No templates. Press + to make one.</li>}
          </ul>
          {removed && <p className="tpl-undo">Deleted “{removed.t.name}”. <button type="button" onClick={undo}>Undo</button></p>}
        </>
      )}
    </aside>,
    document.body,
  );
}
