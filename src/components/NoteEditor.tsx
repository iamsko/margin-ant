import { captureSelection } from "../sidekick/clip";
import { confirmRemoval } from "./HoldDelete";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Typography from "@tiptap/extension-typography";
import Placeholder from "@tiptap/extension-placeholder";
import TaskList from "@tiptap/extension-task-list";
import Link from "@tiptap/extension-link";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import {
  Bold,
  Check,
  CheckSquare,
  Code,
  Download,
  FileText,
  FilePlus2,
  FolderInput,
  Heading1,
  Heading2,
  Heading3,
  History,
  ImagePlus,
  Info,
  Italic,
  Link2,
  List,
  ListOrdered,
  Maximize2,
  Minimize2,
  Pilcrow,
  Printer,
  Redo2,
  Save,
  Table as TableIcon,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
  ChevronDown,
  Copy,
  Scissors,
  ClipboardPaste,
  PanelRight,
  ListChecks,
  Quote,
  Minus,
  TextSelect,
  Lock,
} from "lucide-react";
import { PopupMenu, type MenuItem } from "./PopupMenu";
import { fetchLinkMetadata } from "../lib/api";
import { createGalleryData } from "../lib/imageGalleryModel";
import {
  collectNoteImagesFromDoc,
  extractClipboardImageFiles,
  importNoteImageFiles,
  insertMediaNodeCleanly,
  LIGHTBOX_OPEN_EVENT,
  pickAndImportNoteImages,
  type ImportedNoteImage,
  type LightboxImage,
} from "../lib/noteImageImport";
import { ImageLightbox } from "./ImageLightbox";
import {
  computeReadingStats,
  htmlToMarkdown,
  markdownToHtml,
} from "../lib/markdown";
import { markdownPasteHtml } from "../lib/markdownPaste";
import { extractTags, storedTags } from "../lib/tags";
import { clearMarkdownHighlight } from "../lib/clearMarkdownHighlight";
import { CalloutBlock } from "../extensions/CalloutBlock";
import { CodeBlockStyled } from "../extensions/CodeBlockStyled";
import { LinkCard } from "../extensions/LinkCard";
import { ResizableImage } from "../extensions/ResizableImage";
import { ImageGallery } from "../extensions/ImageGallery";
import { ReadableHighlight } from "../extensions/ReadableHighlight";
import { PrivateText } from "../extensions/PrivateText";
import { SoftInk } from "../extensions/SoftInk";
import { FindInNote } from "../extensions/FindInNote";
import { FindBar } from "./FindBar";
import "../styles/soft-ink.css";
import { ChecklistItem } from "../extensions/ChecklistItem";
import { HighlighterIcon } from "./HighlighterIcon";
import { TitleStyleMenu, useTitleStyle } from "./TitleStyleMenu";
import { DEFAULT_HIGHLIGHT, HIGHLIGHT_SWATCHES, markerInk } from "../lib/highlight";
import { isOwnTitle, savedTitle } from "../lib/noteTitle";
import { createSlashCommandExtension } from "../extensions/SlashCommand";
import { NoteTokens } from "../extensions/NoteTokens";
import { NoteTools } from "./NoteTools";
import type {
  EditorMode,
  Note,
  NoteSummary,
  UpdateNotePayload,
} from "../types";
import { InsertLinkModal, type InsertLinkMode } from "./InsertLinkModal";
import { useDocumentSaveShortcut } from "./useDocumentSaveShortcut";
import { useWindowCloseSave } from "../lib/windowCloseSave";

export interface NoteEditorHandle {
  flushSave: () => Promise<void>;
  /** The open note as Markdown, as it is right now. */
  getMarkdown: () => string;
  /** Replaces the whole note with this Markdown and saves it. */
  setMarkdown: (md: string) => void;
}

interface NoteEditorProps {
  note: Note | null;
  spaceName: string;
  folderName: string;
  allNotes: NoteSummary[];
  editorMode: EditorMode;
  focusMode: boolean;
  canCreateNote: boolean;
  onSetEditorMode: (mode: EditorMode) => void;
  onToggleFocusMode: () => void;
  onSaveNote: (noteId: string, payload: UpdateNotePayload) => Promise<void>;
  onCreateNote: () => void;
  onMoveNote: () => void;
  onDeleteNote: () => void;
  onExportNoteMarkdown: () => void;
  onPrintNote: () => void;
  onOpenHistory: () => void;
  onOpenLinkPreview: (url: string, title?: string) => void;
  onError: (message: string) => void;
}

type SaveStatus = "saved" | "saving" | "dirty" | "error";

const HIGHLIGHT_KEY = "folio.highlight-colour";
/** Rich view: how long typing must pause before the note is turned into Markdown. */
const RICH_MD_DELAY = 300;

function parseInitialContent(note: Note): Record<string, unknown> | string {
  if (note.content_json) {
    try {
      const parsed = JSON.parse(note.content_json);
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Fallback below
    }
  }
  if (note.content_html) return note.content_html;
  if (note.content_md) return markdownToHtml(note.content_md);
  return "";
}

function getInitialMarkdown(note: Note | null): string {
  if (!note) return "";
  if (note.content_md && note.content_md.trim().length > 0) {
    return note.content_md;
  }
  if (note.content_html && note.content_html.trim().length > 0) {
    return htmlToMarkdown(note.content_html);
  }
  return note.content_text || "";
}

function getManualTags(note: Note | null, markdown: string) {
  if (!note) return [];
  if (typeof note.manual_tags_json === "string") return storedTags(note.manual_tags_json);
  const inline = new Set(extractTags(markdown));
  return storedTags(note.tags_json).filter(tag => !inline.has(tag));
}

export const NoteEditor = forwardRef<NoteEditorHandle, NoteEditorProps>(
  function NoteEditor(
    {
      note,
      spaceName,
      folderName,
      allNotes,
      editorMode,
      focusMode,
      canCreateNote,
      onSetEditorMode,
      onToggleFocusMode,
      onSaveNote,
      onCreateNote,
      onMoveNote,
      onDeleteNote,
      onExportNoteMarkdown,
      onPrintNote,
      onOpenHistory,
      onOpenLinkPreview,
      onError,
    },
    ref
  ) {
    const [title, setTitle] = useState(note?.title ?? "");
    const [markdownSource, setMarkdownSource] = useState(() =>
      getInitialMarkdown(note)
    );
    const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
    const [manualTags, setManualTags] = useState(() => getManualTags(note, markdownSource));
    const manualTagsRef = useRef(manualTags);
    const inFlightSave = useRef<Promise<void> | undefined>(undefined);
    const [linkModalOpen, setLinkModalOpen] = useState(false);
    const [linkInitialUrl, setLinkInitialUrl] = useState("");
    const [linkEditingInline, setLinkEditingInline] = useState(false);
    const [highlightMenuOpen, setHighlightMenuOpen] = useState(false);
    const [exportMenuOpen, setExportMenuOpen] = useState(false);
    const [toolbarTick, setToolbarTick] = useState(0);
    const [highlightColour, setHighlightColour] = useState(() => localStorage.getItem(HIGHLIGHT_KEY) || DEFAULT_HIGHLIGHT);
    const [titleStyle, setTitleStyle] = useTitleStyle(note?.id, onError);
    const [isDraggingImage, setIsDraggingImage] = useState(false);
    const dragDepthRef = useRef(0);
    const [lightbox, setLightbox] = useState<{ open: boolean; images: LightboxImage[]; index: number }>({
      open: false,
      images: [],
      index: 0,
    });

    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const mdTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const getMdTextarea = useCallback(() => mdTextareaRef.current, []);
    const splitHighlightPane = useRef<"markdown" | "rich">("markdown");
    const highlightPopoverRef = useRef<HTMLDivElement | null>(null);
    const exportPopoverRef = useRef<HTMLDivElement | null>(null);

    const activeNoteIdRef = useRef<string | null>(note?.id ?? null);
    const titleRef = useRef(note?.title ?? "");
    const markdownRef = useRef(markdownSource);
    const handleMarkdownChangeRef = useRef<(md: string) => void>(() => {});
    const annotationsRef = useRef(note?.annotations_json || "[]");
    const allNotesRef = useRef(allNotes);
    allNotesRef.current = allNotes;
    // Right-click anywhere on the page: a short menu of choices.
    type PageSpot = { x: number; y: number; host: Element; pos: number | null };
    const [pageMenu, setPageMenu] = useState<PageSpot | null>(null);

    const isHydratingRef = useRef(false);
    const isSyncingFromMdRef = useRef(false);
    const isDirtyRef = useRef(false);
    const debounceTimerRef = useRef<number | null>(null);
    const mdSyncTimerRef = useRef<number | null>(null);
    // Rich view: the waiting rich -> Markdown conversion (see onUpdate).
    const richMdTimerRef = useRef<number | null>(null);
    const flushRichMarkdownRef = useRef<() => void>(() => {});
    const toolbarFrameRef = useRef<number | null>(null);
    const editorModeRef = useRef(editorMode);
    editorModeRef.current = editorMode;

    const onSaveNoteRef = useRef(onSaveNote);
    onSaveNoteRef.current = onSaveNote;
    const onOpenLinkPreviewRef = useRef(onOpenLinkPreview);
    onOpenLinkPreviewRef.current = onOpenLinkPreview;

    // Action refs for SlashCommand extension & editor paste handler
    const slashActionsRef = useRef({
      onInsertImage: () => {},
      onInsertGallery: () => {},
      onInsertLinkCard: () => {},
    });
    const importImageFilesRef = useRef<
      (files: FileList | File[], dropCoords?: { left: number; top: number }) => Promise<boolean>
    >(async () => false);

    const extensions = useMemo(
      () => [
        StarterKit.configure({
          codeBlock: false,
        }),
        CodeBlockStyled,
        Underline,
        ReadableHighlight.configure({
          multicolor: true,
        }),
        PrivateText,
        Typography,
        Placeholder.configure({
          placeholder: "Start writing, or type / for blocks…",
        }),
        TaskList,
        ChecklistItem.configure({
          nested: true,
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          // Links to other notes are written marginant://note/ID.
          protocols: [{ scheme: "marginant", optionalSlashes: false }],
          HTMLAttributes: {
            rel: "noopener noreferrer",
          },
        }),
        ResizableImage,
        ImageGallery,
        LinkCard.configure({
          onOpenPreview: (url, cardTitle) => {
            onOpenLinkPreviewRef.current(url, cardTitle);
          },
        }),
        CalloutBlock,
        NoteTokens,
        SoftInk,
        FindInNote,
        createSlashCommandExtension({
          onInsertImage: () => slashActionsRef.current.onInsertImage(),
          onInsertGallery: () => slashActionsRef.current.onInsertGallery(),
          onInsertLinkCard: () => slashActionsRef.current.onInsertLinkCard(),
        }),
        Table.configure({
          resizable: false,
        }),
        TableRow,
        TableHeader,
        TableCell,
      ],
      []
    );

    const editor = useEditor({
      // TipTap's own paste rules read "5 * 3 * 2" as italics. Markdown is handled in handlePaste.
      enablePasteRules: ["link"],
      editorProps: {
        handlePaste(view, event) {
          const data = event.clipboardData;
          // Text pasted into a code block stays as it is.
          if (!data || view.state.selection.$from.parent.type.spec.code) return false;
          const pastedImages = extractClipboardImageFiles(data);
          if (pastedImages.length > 0) {
            // Stop ProseMirror's default paste so clipboard HTML/whitespace never spaces out text.
            event.preventDefault();
            void importImageFilesRef.current(pastedImages);
            return true;
          }
          const html = markdownPasteHtml({
            text: data.getData("text/plain"),
            html: data.getData("text/html"),
            codeEditor: data.getData("vscode-editor-data"),
          });
          return html ? view.pasteHTML(html) : false;
        },
      },
      extensions,
      content: note ? parseInitialContent(note) : "",
      onUpdate: ({ editor: ed }) => {
        if (isHydratingRef.current || isSyncingFromMdRef.current) return;
        if (mdSyncTimerRef.current !== null) {
          window.clearTimeout(mdSyncTimerRef.current);
          mdSyncTimerRef.current = null;
        }
        if (richMdTimerRef.current !== null) {
          window.clearTimeout(richMdTimerRef.current);
          richMdTimerRef.current = null;
        }
        if (editorModeRef.current === "split") {
          // The Markdown pane is on screen: keep it live.
          const nextMd = htmlToMarkdown(ed.getHTML());
          setMarkdownSource(nextMd);
          markdownRef.current = nextMd;
        } else {
          // Rich view: turning a long note into Markdown on every key is what made typing lag.
          // Do it once typing pauses; anything that reads or saves the Markdown flushes it first.
          richMdTimerRef.current = window.setTimeout(() => flushRichMarkdownRef.current(), RICH_MD_DELAY);
        }
        scheduleSave();
      },
      // Re-render the toolbar only when something it shows can have changed:
      // the text, the selection or the marks waiting at the cursor. SoftInk's prune ticks and
      // Find's highlight moves change none of them.
      onTransaction: ({ transaction: tr }) => {
        if (!tr.docChanged && !tr.selectionSet && !tr.storedMarksSet) return;
        if (toolbarFrameRef.current !== null) return;
        toolbarFrameRef.current = window.requestAnimationFrame(() => {
          toolbarFrameRef.current = null;
          setToolbarTick((t) => t + 1);
        });
      },
    });

    /** Brings the Markdown up to date with the rich editor if a conversion is still waiting. */
    const flushRichMarkdown = useCallback(() => {
      if (richMdTimerRef.current === null) return;
      window.clearTimeout(richMdTimerRef.current);
      richMdTimerRef.current = null;
      if (!editor || editor.isDestroyed) return;
      const nextMd = htmlToMarkdown(editor.getHTML());
      markdownRef.current = nextMd;
      setMarkdownSource(nextMd);
    }, [editor]);
    flushRichMarkdownRef.current = flushRichMarkdown;

    // Leaving the editor: do the waiting conversion now (nothing reads it after, but a save in flight
    // may still), and drop the toolbar frame.
    useEffect(() => () => {
      flushRichMarkdownRef.current();
      if (toolbarFrameRef.current !== null) {
        window.cancelAnimationFrame(toolbarFrameRef.current);
        toolbarFrameRef.current = null;
      }
    }, []);

    const syncMarkdown = useCallback(() => {
      if (!editor || mdSyncTimerRef.current === null) return;
      window.clearTimeout(mdSyncTimerRef.current);
      mdSyncTimerRef.current = null;
      isSyncingFromMdRef.current = true;
      try { editor.commands.setContent(markdownToHtml(markdownRef.current), false); }
      finally { isSyncingFromMdRef.current = false; }
    }, [editor]);

    // Switching view: the Markdown pane/textarea must show the latest text (before it paints),
    // and the rich editor must take any Markdown typed in the textarea.
    useLayoutEffect(() => { flushRichMarkdown(); }, [editorMode, flushRichMarkdown]);
    useEffect(() => { syncMarkdown(); }, [editorMode, syncMarkdown]);

    const performSave = useCallback(async () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const targetId = activeNoteIdRef.current;
      if (!targetId || !editor || !isDirtyRef.current) {
        return inFlightSave.current;
      }
      flushRichMarkdown();
      syncMarkdown();
      const html = editor.getHTML();
      const text = editor.getText();
      const md = markdownRef.current;
      const tags = [...new Set([...manualTagsRef.current, ...extractTags(md)])];

      const payload: UpdateNotePayload = {
        title: savedTitle(titleRef.current),
        content_json: JSON.stringify(editor.getJSON()),
        content_html: html,
        content_text: text,
        content_md: md,
        annotations_json: annotationsRef.current,
        tags_json: JSON.stringify(tags),
        manual_tags_json: JSON.stringify(manualTagsRef.current),
      };

      isDirtyRef.current = false;
      setSaveStatus("saving");
      const previous = inFlightSave.current;
      const save = (previous ? previous.catch(() => {}) : Promise.resolve()).then(() => onSaveNoteRef.current(targetId, payload));
      inFlightSave.current = save;
      try {
        await save;
        if (activeNoteIdRef.current === targetId && inFlightSave.current === save && !isDirtyRef.current) {
          setSaveStatus("saved");
        }
      } catch (err) {
        if (activeNoteIdRef.current === targetId && inFlightSave.current === save) {
          isDirtyRef.current = true;
          setSaveStatus("error");
        }
        onError(err instanceof Error ? err.message : "Failed to save note");
        throw err;
      } finally {
        if (inFlightSave.current === save) inFlightSave.current = undefined;
      }
    }, [editor, onError, flushRichMarkdown, syncMarkdown]);

    const saveNow = useCallback(() => {
      void performSave().catch(() => {});
    }, [performSave]);
    useDocumentSaveShortcut(saveNow, Boolean(note));
    useWindowCloseSave(async () => {
      // A few tries at most, so closing can never hang on a save that will not finish.
      for (let tries = 0; tries < 5 && (isDirtyRef.current || inFlightSave.current); tries++) {
        if (!editor || !activeNoteIdRef.current) return false;
        await performSave();
      }
      return !isDirtyRef.current;
    });

    const scheduleSave = useCallback(() => {
      isDirtyRef.current = true;
      setSaveStatus("dirty");
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void performSave().catch(() => {});
      }, 350);
    }, [performSave]);

    useImperativeHandle(
      ref,
      () => ({
        flushSave: performSave,
        getMarkdown: () => {
          flushRichMarkdownRef.current();
          return markdownRef.current;
        },
        setMarkdown: (md: string) => handleMarkdownChangeRef.current(md),
      }),
      [performSave]
    );

    // Sync editor, markdown, & annotations when note changes
    useEffect(() => {
      activeNoteIdRef.current = note?.id ?? null;
      const nextTitle = note?.title ?? "";
      const nextMd = getInitialMarkdown(note);
      const nextAnn = note?.annotations_json || "[]";

      setTitle(nextTitle);
      titleRef.current = nextTitle;
      setMarkdownSource(nextMd);
      markdownRef.current = nextMd;
      annotationsRef.current = nextAnn;
      const assigned = getManualTags(note, nextMd);
      manualTagsRef.current = assigned;
      setManualTags(assigned);
      if (mdSyncTimerRef.current !== null) {
        window.clearTimeout(mdSyncTimerRef.current);
        mdSyncTimerRef.current = null;
      }
      if (richMdTimerRef.current !== null) {
        window.clearTimeout(richMdTimerRef.current);
        richMdTimerRef.current = null;
      }
      isDirtyRef.current = false;
      setSaveStatus("saved");

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      if (editor && note) {
        isHydratingRef.current = true;
        editor.commands.setContent(parseInitialContent(note), false);
        isHydratingRef.current = false;
      } else if (editor && !note) {
        isHydratingRef.current = true;
        editor.commands.setContent("", false);
        isHydratingRef.current = false;
      }
    }, [note?.id, editor]);

    // Sync external title rename for the same note
    useEffect(() => {
      if (!note) return;
      if (!isDirtyRef.current && !isOwnTitle(note.title, titleRef.current)) {
        setTitle(note.title);
        titleRef.current = note.title;
      }
    }, [note?.title]);


    // Close popovers on outside click
    useEffect(() => {
      if (!highlightMenuOpen && !exportMenuOpen) return;
      const onPointerDown = (e: PointerEvent) => {
        const t = e.target as Node;
        if (
          highlightMenuOpen &&
          highlightPopoverRef.current &&
          !highlightPopoverRef.current.contains(t)
        ) {
          setHighlightMenuOpen(false);
        }
        if (
          exportMenuOpen &&
          exportPopoverRef.current &&
          !exportPopoverRef.current.contains(t)
        ) {
          setExportMenuOpen(false);
        }
      };
      window.addEventListener("pointerdown", onPointerDown);
      return () => window.removeEventListener("pointerdown", onPointerDown);
    }, [highlightMenuOpen, exportMenuOpen]);

    // Flush on beforeunload
    useEffect(() => {
      const handleBeforeUnload = () => {
        if (isDirtyRef.current) {
          void performSave().catch(() => {});
        }
      };
      window.addEventListener("beforeunload", handleBeforeUnload);
      return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [performSave]);

    const applyHighlight = (colour: string) => {
      if (!editor) return;
      setHighlightColour(colour);
      localStorage.setItem(HIGHLIGHT_KEY, colour);
      if (highlightInSource()) {
        if (colour === DEFAULT_HIGHLIGHT) insertMarkdownSnippet("==", "==", "highlighted");
        else insertMarkdownSnippet(`<mark data-color="${colour}">`, "</mark>", "highlighted");
      } else {
        editor.chain().focus().setHighlight({ color: colour }).run();
      }
    };

    /** The highlight button itself: paint the selection in the current colour, or take the highlight off where it already is. */
    const highlightNow = () => {
      if (!editor) return;
      if (!highlightInSource() && editor.isActive("highlight")) {
        editor.chain().focus().unsetMark("highlight", { extendEmptyMarkRange: true }).run();
        return;
      }
      applyHighlight(highlightColour);
    };
    /** Private text: readable here, shown to any AI only as [private]. Toggles on the selection. */
    const privateNow = () => {
      if (!editor) return;
      if (highlightInSource()) insertMarkdownSnippet('<span data-private="true">', "</span>", "private");
      else editor.chain().focus().togglePrivate().run();
    };
    // Find & Replace in this note: Ctrl+F opens it, Ctrl+H opens it with Replace showing.
    const [find, setFind] = useState({ open: false, replace: false, seq: 0, seed: "" });
    const paneRef = useRef<HTMLElement | null>(null);
    const openFind = (withReplace: boolean) => {
      let seed = "";
      if (editorMode === "markdown") {
        const ta = mdTextareaRef.current;
        if (ta) seed = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      } else if (editor && !editor.state.selection.empty) {
        const { from, to } = editor.state.selection;
        seed = editor.state.doc.textBetween(from, to, "\n");
      }
      if (seed.includes("\n") || seed.length > 200) seed = "";
      setFind((f) => ({ open: true, replace: withReplace || (f.open && f.replace), seq: f.seq + 1, seed }));
    };
    const openFindRef = useRef(openFind);
    openFindRef.current = openFind;
    useEffect(() => {
      const key = (e: KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing) return;
        const k = e.key.toLowerCase();
        if (k !== "f" && k !== "h") return;
        const pane = paneRef.current;
        const t = e.target as Node | null;
        // Only while this note has the keyboard; elsewhere Ctrl+F still searches the note list.
        if (!pane || !t || !pane.contains(t)) return;
        e.preventDefault();
        e.stopPropagation();
        openFindRef.current(k === "h");
      };
      // Capture, so the app-wide Ctrl+F (note list search) does not also run.
      window.addEventListener("keydown", key, true);
      return () => window.removeEventListener("keydown", key, true);
    }, []);
    useEffect(() => {
      setFind((f) => (f.open ? { ...f, open: false } : f));
    }, [note?.id]);

    const highlightNowRef = useRef(highlightNow);
    highlightNowRef.current = highlightNow;
    // Ctrl+Shift+H highlights, while the note has the keyboard.
    useEffect(() => {
      const key = (e: KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== "h") return;
        const t = e.target as HTMLElement | null;
        if (!t?.closest(".folio-prose, .editor-markdown, .editor-split-grid, textarea")) return;
        e.preventDefault();
        highlightNowRef.current();
      };
      window.addEventListener("keydown", key);
      return () => window.removeEventListener("keydown", key);
    }, []);

    const privateNowRef = useRef(privateNow);
    privateNowRef.current = privateNow;
    // Ctrl+Shift+X makes the selection private in the Markdown text; the rich editor has its own key for it.
    useEffect(() => {
      const key = (e: KeyboardEvent) => {
        if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.isComposing || e.key.toLowerCase() !== "x") return;
        const t = e.target as HTMLElement | null;
        if (!t || t.tagName !== "TEXTAREA" || !t.closest(".editor-markdown, .editor-split-grid")) return;
        e.preventDefault();
        privateNowRef.current();
      };
      window.addEventListener("keydown", key);
      return () => window.removeEventListener("keydown", key);
    }, []);

    const openLinkModal = useCallback(() => {
      if (!editor) return;
      const previousUrl =
        (editor.getAttributes("link").href as string | undefined) ?? "";
      setLinkInitialUrl(previousUrl);
      setLinkEditingInline(Boolean(previousUrl));
      setLinkModalOpen(true);
    }, [editor]);

    const insertImportedImages = useCallback(
      (
        imported: ImportedNoteImage[],
        options?: { forceGallery?: boolean; dropCoords?: { left: number; top: number } }
      ) => {
        if (!editor || imported.length === 0) return;
        const dropPos = options?.dropCoords
          ? editor.view.posAtCoords(options.dropCoords)?.pos
          : undefined;
        const mediaNode =
          imported.length === 1 && !options?.forceGallery
            ? editor.schema.nodes.image.create({
                src: imported[0].src,
                alt: imported[0].alt,
              })
            : editor.schema.nodes.imageGallery.create(createGalleryData(imported));
        insertMediaNodeCleanly(editor, mediaNode, dropPos);
      },
      [editor]
    );

    const handleInsertImage = useCallback(async () => {
      if (!editor) return;
      const imported = await pickAndImportNoteImages(onError);
      insertImportedImages(imported);
    }, [editor, insertImportedImages, onError]);

    const handleInsertGallery = useCallback(async () => {
      if (!editor) return;
      const imported = await pickAndImportNoteImages(onError);
      if (imported.length > 0) {
        insertImportedImages(imported, { forceGallery: true });
      } else {
        editor.chain().focus().setImageGallery(createGalleryData([])).run();
      }
    }, [editor, insertImportedImages, onError]);

    slashActionsRef.current = {
      onInsertImage: () => void handleInsertImage(),
      onInsertGallery: () => void handleInsertGallery(),
      onInsertLinkCard: () => openLinkModal(),
    };

    useEffect(() => {
      const onOpenLightbox = (e: Event) => {
        if (!editor) return;
        const src = (e as CustomEvent<{ src?: string }>).detail?.src;
        if (!src) return;
        const all = collectNoteImagesFromDoc(editor.state.doc);
        if (all.length === 0) return;
        const idx = Math.max(0, all.findIndex((item) => item.src === src));
        setLightbox({ open: true, images: all, index: idx });
      };
      window.addEventListener(LIGHTBOX_OPEN_EVENT, onOpenLightbox);
      return () => window.removeEventListener(LIGHTBOX_OPEN_EVENT, onOpenLightbox);
    }, [editor]);

    const importImageFileList = useCallback(
      async (
        files: FileList | File[],
        dropCoords?: { left: number; top: number }
      ) => {
        if (!editor) return false;
        const imported = await importNoteImageFiles(files, onError);
        if (imported.length === 0) return false;
        insertImportedImages(imported, { dropCoords });
        return true;
      },
      [editor, insertImportedImages, onError]
    );
    importImageFilesRef.current = importImageFileList;

    const handlePaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
      if (e.defaultPrevented) return;
      const pastedImages = extractClipboardImageFiles(e.clipboardData);
      if (pastedImages.length > 0) {
        e.preventDefault();
        void importImageFileList(pastedImages);
      }
    };

    const handleDragEnter = (e: ReactDragEvent<HTMLDivElement>) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
        dragDepthRef.current += 1;
        setIsDraggingImage(true);
      }
    };

    const handleDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    };

    const handleDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
      if (Array.from(e.dataTransfer?.types ?? []).includes("Files")) {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDraggingImage(false);
        }
      }
    };

    const handleDrop = (e: ReactDragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0;
      setIsDraggingImage(false);
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        const hasImage = Array.from(files).some((f) =>
          f.type.startsWith("image/")
        );
        if (hasImage) {
          e.preventDefault();
          void importImageFileList(files, { left: e.clientX, top: e.clientY });
        }
      }
    };

    const handleFallbackImageFile = async (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      if (files.length === 0) return;
      await importImageFileList(files);
    };

    const handleLinkSubmit = async (rawUrl: string, mode: InsertLinkMode) => {
      if (!editor) return;
      const trimmed = rawUrl.trim();
      const url = /^https?:\/\/|^mailto:/i.test(trimmed)
        ? trimmed
        : `https://${trimmed}`;

      setLinkModalOpen(false);

      if (mode === "inline") {
        const { empty } = editor.state.selection;
        if (empty && !linkEditingInline) {
          editor
            .chain()
            .focus()
            .insertContent(`<a href="${url}">${url}</a>`)
            .run();
        } else {
          editor
            .chain()
            .focus()
            .extendMarkRange("link")
            .setLink({ href: url })
            .run();
        }
        return;
      }

      let host = url;
      try {
        host = new URL(url).hostname.replace(/^www\./, "");
      } catch {
        // ignore
      }

      try {
        const meta = await fetchLinkMetadata(url);
        editor
          .chain()
          .focus()
          .insertLinkCard({
            url: meta.url || url,
            title: meta.title || host,
            description: meta.description || "",
            siteName: meta.site_name || host,
            faviconUrl: meta.favicon_url,
            imageUrl: meta.image_url,
          })
          .run();
      } catch {
        editor
          .chain()
          .focus()
          .insertLinkCard({
            url,
            title: host,
            description: "",
            siteName: host,
            faviconUrl: null,
            imageUrl: null,
          })
          .run();
      }
    };

    const handleLinkRemove = async () => {
      if(!await confirmRemoval("Remove link?"))return;
      if (!editor) return;
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkModalOpen(false);
    };

    // Sync Markdown textarea edits back into TipTap cleanly
    const handleMarkdownChange = (nextMd: string) => {
      if (richMdTimerRef.current !== null) {
        window.clearTimeout(richMdTimerRef.current);
        richMdTimerRef.current = null;
      }
      setMarkdownSource(nextMd);
      markdownRef.current = nextMd;
      scheduleSave();

      if (mdSyncTimerRef.current !== null) {
        window.clearTimeout(mdSyncTimerRef.current);
      }
      mdSyncTimerRef.current = window.setTimeout(syncMarkdown, 160);
    };

    handleMarkdownChangeRef.current = handleMarkdownChange;

    const insertAtCursor = (md: string) => {
      if (editorMode === "markdown") { insertMarkdownSnippet(md.endsWith("\n") ? md : `${md}\n`); return; }
      editor?.chain().focus().insertContent(markdownToHtml(md)).run();
    };
    const insertPlainAtCursor = (text: string) => {
      if (editorMode === "markdown") { insertMarkdownSnippet(text); return; }
      editor?.chain().focus().insertContent(text).run();
    };

    const insertMarkdownSnippet = (
      before: string,
      after = "",
      placeholder = ""
    ) => {
      flushRichMarkdown();
      const el = mdTextareaRef.current;
      const cur = markdownRef.current;
      if (!el) {
        handleMarkdownChange(`${cur}${before}${placeholder}${after}`);
        return;
      }
      const start = el.selectionStart ?? cur.length;
      const end = el.selectionEnd ?? cur.length;
      const selected = cur.slice(start, end) || placeholder;
      const next = cur.slice(0, start) + before + selected + after + cur.slice(end);
      handleMarkdownChange(next);
      window.setTimeout(() => {
        el.focus();
        const cursorStart = start + before.length;
        el.selectionStart = cursorStart;
        el.selectionEnd = cursorStart + selected.length;
      }, 0);
    };

    const highlightInSource = () => editorMode === "markdown" ||
      (editorMode === "split" && splitHighlightPane.current === "markdown");

    const keepFocusOnMouseDown = (e: ReactMouseEvent) => {
      e.preventDefault();
    };

    const handleMarkdownKeyDown = (
      e: ReactKeyboardEvent<HTMLTextAreaElement>
    ) => {
      if (e.key === "Tab") {
        e.preventDefault();
        const el = e.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const updated =
          markdownSource.slice(0, start) + "  " + markdownSource.slice(end);
        handleMarkdownChange(updated);
        window.setTimeout(() => {
          el.selectionStart = el.selectionEnd = start + 2;
        }, 0);
      }
    };

    // Intercept inline link clicks to open LinkPreviewSidebar
    const openPageMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as Element;
      // The title field and other small inputs keep the computer's own menu.
      if (target.closest("input, select, .editor-title-row")) return;
      e.preventDefault();
      let pos: number | null = null;
      if (editor && target.closest(".folio-prose")) {
        pos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? null;
      }
      setPageMenu({ x: e.clientX, y: e.clientY, host: e.currentTarget.closest(".editor-pane") ?? document.body, pos });
    };
    const pageMenuItems = (spot: PageSpot): MenuItem[] => {
      const rich = editorMode !== "markdown" && !!editor;
      const hasSelection = editorMode === "markdown"
        ? (mdTextareaRef.current?.selectionStart ?? 0) !== (mdTextareaRef.current?.selectionEnd ?? 0)
        : !!editor && !editor.state.selection.empty;
      // Put the cursor where the person right-clicked before inserting anything.
      const here = () => {
        const chain = editor!.chain().focus();
        return spot.pos !== null && !hasSelection ? chain.setTextSelection(spot.pos) : chain;
      };
      const items: MenuItem[] = [
      ];
      if (hasSelection) {
        const picked = editorMode === "markdown"
          ? (mdTextareaRef.current?.value ?? "").slice(mdTextareaRef.current?.selectionStart ?? 0, mdTextareaRef.current?.selectionEnd ?? 0)
          : editor!.state.doc.textBetween(editor!.state.selection.from, editor!.state.selection.to, " ");
        // Taken now, while the words are still selected: a cut-out that keeps how they look.
        const clip = captureSelection() ?? { text: picked.trim(), html: "", width: 280 };
        items.unshift({ section: "connect", label: "Add to Sidekick", icon: <PanelRight size={15} />, testId: "page-menu-sidekick",
          onSelect: () => window.dispatchEvent(new CustomEvent("marginant:sidekick-open", { detail: clip })) });
      }
      if (rich && hasSelection) {
        items.push(
          { section: "format", label: "Bold", shortcut: "Ctrl B", icon: <Bold size={15} />, testId: "page-menu-bold", onSelect: () => editor!.chain().focus().toggleBold().run() },
          { section: "format", label: "Italic", shortcut: "Ctrl I", icon: <Italic size={15} />, testId: "page-menu-italic", onSelect: () => editor!.chain().focus().toggleItalic().run() },
          { section: "format", label: "Highlight", icon: <HighlighterIcon colour="currentColor" size={15} />, testId: "page-menu-highlight", onSelect: () => highlightNow() },
        );
      }
      if (hasSelection) {
        const on = rich && editor!.isActive("privateText");
        items.push({ section: "format", label: on ? "Not private" : "Private (hide from AI)", shortcut: "Ctrl Shift X", icon: <Lock size={15} />, testId: "page-menu-private", onSelect: () => privateNow() });
      }
      if (rich) {
        items.push(
          { section: "insert", label: "Heading", icon: <Heading2 size={15} />, testId: "page-menu-heading", onSelect: () => here().toggleHeading({ level: 2 }).run() },
          { section: "insert", label: "Checklist", icon: <ListChecks size={15} />, testId: "page-menu-checklist", onSelect: () => here().toggleTaskList().run() },
          { section: "insert", label: "Bulleted list", icon: <List size={15} />, testId: "page-menu-bullets", onSelect: () => here().toggleBulletList().run() },
          { section: "insert", label: "Quote", icon: <Quote size={15} />, testId: "page-menu-quote", onSelect: () => here().toggleBlockquote().run() },
          { section: "insert", label: "Callout", icon: <Info size={15} />, testId: "page-menu-callout", onSelect: () => here().insertCallout("note").run() },
          { section: "insert", label: "Divider", icon: <Minus size={15} />, testId: "page-menu-divider", onSelect: () => here().setHorizontalRule().run() },
          { section: "insert", label: "Picture…", icon: <ImagePlus size={15} />, testId: "page-menu-picture", onSelect: () => { here().run(); slashActionsRef.current.onInsertImage(); } },
        );
      }
      if (hasSelection) {
        items.push(
          { section: "edit", label: "Cut", shortcut: "Ctrl X", icon: <Scissors size={15} />, testId: "page-menu-cut", onSelect: () => { document.execCommand("cut"); } },
          { section: "edit", label: "Copy", shortcut: "Ctrl C", icon: <Copy size={15} />, testId: "page-menu-copy", onSelect: () => { document.execCommand("copy"); } },
        );
      }
      items.push(
        {
          section: "edit", label: "Paste", shortcut: "Ctrl V", icon: <ClipboardPaste size={15} />, testId: "page-menu-paste",
          onSelect: () => {
            void navigator.clipboard?.readText().then((text) => {
              if (!text) return;
              if (editorMode === "markdown") document.execCommand("insertText", false, text);
              else here().insertContent(text).run();
            }).catch(() => { /* Ctrl+V still works when the clipboard can't be read here. */ });
          },
        },
        {
          section: "edit", label: "Select all", shortcut: "Ctrl A", icon: <TextSelect size={15} />, testId: "page-menu-select-all",
          onSelect: () => { if (editorMode === "markdown") { mdTextareaRef.current?.focus(); mdTextareaRef.current?.select(); } else editor?.chain().focus().selectAll().run(); },
        },
      );
      return items;
    };

    const handleProseClick = (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (anchor) {
        e.preventDefault();
        const href = anchor.getAttribute("href");
        if (href) {
          onOpenLinkPreview(href, anchor.textContent?.trim() || undefined);
        }
      }
    };

    // Follows the Markdown, so in rich view it is worked out once typing pauses, not on every key.
    const stats = useMemo(
      () => computeReadingStats(editor?.getText() || markdownSource || ""),
      [editor, markdownSource]
    );


    if (!note) {
      return (
        <main className="editor-pane" aria-label="Note Editor">
          <div className="editor-empty-state">
            <span className="editor-empty-mark" aria-hidden="true"><FileText size={21} /></span>
            <h2>No note selected</h2>
            <p>
              {canCreateNote ? "Choose a note or start a new one." : "Choose a folder to start writing."}
            </p>
            {canCreateNote ? (
              <button
                type="button"
                className="btn-primary"
                onClick={onCreateNote}
                data-testid="empty-create-note-btn"
              >
                <FilePlus2 size={15} />
                New Note
              </button>
            ) : null}
          </div>
        </main>
      );
    }

    void toolbarTick;
    const inTable = editor?.isActive("table") ?? false;
    const isHighlighted = editor?.isActive("highlight") ?? false;
    const isPrivate = editor?.isActive("privateText") ?? false;

    return (
      <main
        ref={paneRef}
        className={`editor-pane${isDraggingImage ? " is-dragging-files" : ""}`}
        aria-label="Note Editor"
        onPaste={handlePaste}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {isDraggingImage ? (
          <div className="editor-drop-curtain" aria-hidden="true">
            <div className="editor-drop-card">
              <ImagePlus size={22} />
              <strong>Drop photos into your note</strong>
              <span>One photo places cleanly · Multiple photos create a gallery</span>
            </div>
          </div>
        ) : null}
        <header className="editor-topbar">
          <div className="editor-breadcrumb" data-testid="editor-breadcrumb">
            {focusMode ? (
              <button
                type="button"
                className="focus-exit-pill"
                onClick={onToggleFocusMode}
                title="Exit Focus Mode (Ctrl+\)"
                data-testid="focus-exit-btn"
              >
                <Minimize2 size={12} />
                <span>Exit Focus</span>
              </button>
            ) : null}
            <span>{spaceName}</span>
            <span className="editor-breadcrumb-sep">/</span>
            <span>{folderName}</span>
          </div>

          <div className="editor-topbar-right">
            <div
              className="editor-mode-toggle"
              role="group"
              aria-label="Editor view mode"
              data-testid="editor-mode-toggle"
            >
              <button
                type="button"
                className={`editor-mode-btn${editorMode === "rich" ? " is-active" : ""}`}
                onClick={() => onSetEditorMode("rich")}
                data-testid="editor-mode-rich"
              >
                Rich
              </button>
              <button
                type="button"
                className={`editor-mode-btn${editorMode === "markdown" ? " is-active" : ""}`}
                onClick={() => onSetEditorMode("markdown")}
                data-testid="editor-mode-markdown"
              >
                Markdown
              </button>
              <button
                type="button"
                className={`editor-mode-btn${editorMode === "split" ? " is-active" : ""}`}
                onClick={() => onSetEditorMode("split")}
                data-testid="editor-mode-split"
              >
                Split
              </button>
            </div>

            <button type="button" className="ghost-btn editor-save-action"
              onClick={saveNow} aria-label={saveStatus === "error" ? "Retry saving note" : "Save note"} aria-keyshortcuts="Control+S Meta+S"
              title="Save note (Ctrl+S / ⌘S)" data-testid="editor-save">
              <Save size={14} aria-hidden="true" />
              {/* The label keeps one width whatever it says, so typing never makes the bar above the note re-wrap and jump. */}
              <span className="save-status-box">
                <span className="save-status-sizer" aria-hidden="true">Save now</span>
                <span className="save-status-sizer" aria-hidden="true">Saving…</span>
                <span className={`save-status${saveStatus === "saving" ? " is-saving" : saveStatus === "error" ? " is-error" : ""}`}
                  role="status" data-testid="save-status">
                  {saveStatus === "saving" ? "Saving…" : saveStatus === "dirty" ? "Save now"
                    : saveStatus === "error" ? "Save failed · Retry" : "Saved"}
                </span>
              </span>
            </button>

            <button
              type="button"
              className="ghost-btn"
              onClick={onToggleFocusMode}
              title={focusMode ? "Exit Focus Mode (Ctrl+\\)" : "Focus Mode (Ctrl+\\)"}
              aria-label="Toggle Focus Mode"
              data-testid="editor-focus-btn"
            >
              {focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            <button
              type="button"
              className="ghost-btn"
              onClick={onOpenHistory}
              title="Version History"
              aria-label="Open version history"
              data-testid="editor-history-btn"
            >
              <History size={14} />
            </button>

            <NoteTools
              noteTitle={title}
              getMarkdown={() => { flushRichMarkdown(); return markdownRef.current; }}
              setMarkdown={(md) => handleMarkdownChange(md)}
              insertMarkdown={insertAtCursor}
              insertText={insertPlainAtCursor}
            />

            <div className="export-menu-anchor" ref={exportPopoverRef}>
              <button
                type="button"
                className="ghost-btn editor-topbar-action"
                onClick={() => setExportMenuOpen((p) => !p)}
                aria-expanded={exportMenuOpen}
                title="Export or Print"
                data-testid="editor-export-btn"
              >
                <Download size={14} />
                <span className="editor-topbar-btn-label">Export</span>
              </button>

              {exportMenuOpen ? (
                <div className="export-popover" role="menu" data-testid="editor-export-menu">
                  <button
                    type="button"
                    role="menuitem"
                    className="space-menu-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportNoteMarkdown();
                    }}
                    data-testid="export-markdown-btn"
                  >
                    <Download size={14} />
                    <span className="space-menu-item-label">Export as Markdown (.md)</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="space-menu-item"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onPrintNote();
                    }}
                    data-testid="export-print-btn"
                  >
                    <Printer size={14} />
                    <span className="space-menu-item-label">Print / Save as PDF</span>
                  </button>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              className="ghost-btn editor-topbar-action"
              onClick={onMoveNote}
              title="Move Note"
              data-testid="editor-move-note-btn"
            >
              <FolderInput size={14} />
              <span className="editor-topbar-btn-label">Move</span>
            </button>

            <button
              type="button"
              className="ghost-btn is-danger editor-topbar-action"
              onClick={onDeleteNote}
              title="Delete Note"
              data-testid="editor-delete-note-btn"
            >
              <Trash2 size={14} />
              <span className="editor-topbar-btn-label">Delete</span>
            </button>
          </div>
        </header>

        {editor ? (
          <div className="editor-toolbar-wrap">
            <div
              className="editor-toolbar"
              role="toolbar"
              aria-label="Formatting toolbar"
              data-testid="editor-toolbar"
            >
              <div className="toolbar-group">
                <button
                  type="button"
                  className={`toolbar-btn${
                    editorMode !== "markdown" &&
                    editor.isActive("paragraph") &&
                    !editor.isActive("heading")
                      ? " is-active"
                      : ""
                  }`}
                  title="Paragraph"
                  aria-label="Paragraph"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("\n\n");
                    } else {
                      editor.chain().focus().setParagraph().run();
                    }
                  }}
                  data-testid="toolbar-paragraph"
                >
                  <Pilcrow size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("heading", { level: 1 }) ? " is-active" : ""}`}
                  title="Heading 1"
                  aria-label="Heading 1"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("# ", "", "Heading 1");
                    } else {
                      editor.chain().focus().toggleHeading({ level: 1 }).run();
                    }
                  }}
                  data-testid="toolbar-h1"
                >
                  <Heading1 size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("heading", { level: 2 }) ? " is-active" : ""}`}
                  title="Heading 2"
                  aria-label="Heading 2"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("## ", "", "Heading 2");
                    } else {
                      editor.chain().focus().toggleHeading({ level: 2 }).run();
                    }
                  }}
                  data-testid="toolbar-h2"
                >
                  <Heading2 size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("heading", { level: 3 }) ? " is-active" : ""}`}
                  title="Heading 3"
                  aria-label="Heading 3"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("### ", "", "Heading 3");
                    } else {
                      editor.chain().focus().toggleHeading({ level: 3 }).run();
                    }
                  }}
                  data-testid="toolbar-h3"
                >
                  <Heading3 size={15} />
                </button>
              </div>

              <div className="toolbar-divider" />

              <div className="toolbar-group">
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("bold") ? " is-active" : ""}`}
                  title="Bold (Ctrl+B)"
                  aria-label="Bold"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("**", "**", "bold text");
                    } else {
                      editor.chain().focus().toggleBold().run();
                    }
                  }}
                  data-testid="toolbar-bold"
                >
                  <Bold size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("italic") ? " is-active" : ""}`}
                  title="Italic (Ctrl+I)"
                  aria-label="Italic"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("*", "*", "italic text");
                    } else {
                      editor.chain().focus().toggleItalic().run();
                    }
                  }}
                  data-testid="toolbar-italic"
                >
                  <Italic size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("underline") ? " is-active" : ""}`}
                  title="Underline (Ctrl+U)"
                  aria-label="Underline"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("<u>", "</u>", "underlined");
                    } else {
                      editor.chain().focus().toggleUnderline().run();
                    }
                  }}
                  data-testid="toolbar-underline"
                >
                  <UnderlineIcon size={15} />
                </button>

                <div className="highlight-menu-anchor" ref={highlightPopoverRef}>
                  <div className="hl-split">
                    <button
                      type="button"
                      className={`toolbar-btn hl-main${editorMode !== "markdown" && isHighlighted ? " is-active" : ""}`}
                      title="Highlight (Ctrl+Shift+H)"
                      aria-label="Highlight selection"
                      aria-pressed={editorMode !== "markdown" && isHighlighted}
                      onMouseDown={keepFocusOnMouseDown}
                      onClick={highlightNow}
                      data-testid="toolbar-highlight"
                    >
                      <HighlighterIcon colour={(editor.getAttributes("highlight").color as string | undefined) || highlightColour} />
                      <span className="hl-bar" style={{ background: markerInk((editor.getAttributes("highlight").color as string | undefined) || highlightColour) }} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="toolbar-btn hl-caret"
                      title="Highlight colours"
                      aria-label="Highlight colours"
                      aria-haspopup="menu"
                      aria-expanded={highlightMenuOpen}
                      onMouseDown={keepFocusOnMouseDown}
                      onClick={() => setHighlightMenuOpen((prev) => !prev)}
                      data-testid="toolbar-highlight-colours"
                    >
                      <ChevronDown size={12} />
                    </button>
                  </div>

                  {highlightMenuOpen ? (
                    <div
                      className="highlight-popover"
                      role="menu"
                      aria-label="Highlight colours"
                      data-testid="highlight-popover"
                    >
                      <p className="hl-title">Highlight</p>
                      {HIGHLIGHT_SWATCHES.map((swatch) => (
                        <button
                          key={swatch.color}
                          type="button"
                          className="hl-chip"
                          style={{ ["--hl" as string]: markerInk(swatch.color) }}
                          title={swatch.name}
                          aria-label={`Highlight ${swatch.name}`}
                          aria-pressed={highlightColour.toLowerCase() === swatch.color.toLowerCase()}
                          onMouseDown={keepFocusOnMouseDown}
                          onClick={() => {
                            applyHighlight(swatch.color);
                            setHighlightMenuOpen(false);
                          }}
                          data-testid={`highlight-swatch-${swatch.name.toLowerCase().replace(/\s+/g, "-")}`}
                        ><mark data-color={swatch.color}>Aa</mark></button>
                      ))}
                      <div className="hl-foot">
                        <label className="highlight-custom" title="Pick any colour">
                          <input
                            type="color"
                            value={/^#[0-9a-f]{6}$/i.test(highlightColour) ? highlightColour : DEFAULT_HIGHLIGHT}
                            onChange={(e) => applyHighlight(e.target.value)}
                            data-testid="highlight-custom-colour"
                          />
                          <span>Any colour</span>
                        </label>
                        <button
                          type="button"
                          className="highlight-clear-btn"
                          title="Clear Highlight"
                          aria-label="Clear Highlight"
                          onMouseDown={keepFocusOnMouseDown}
                          onClick={() => {
                            if (!highlightInSource()) {
                              editor.chain().focus().unsetMark("highlight", { extendEmptyMarkRange: true }).run();
                            } else {
                              const field = mdTextareaRef.current;
                              if (field) {
                                const change = clearMarkdownHighlight(markdownRef.current, field.selectionStart, field.selectionEnd);
                                if (change) handleMarkdownChange(change.text);
                                requestAnimationFrame(() => {
                                  field.focus();
                                  if (change) field.setSelectionRange(change.start, change.end);
                                });
                              }
                            }
                            setHighlightMenuOpen(false);
                          }}
                          data-testid="highlight-clear-btn"
                        >
                          <X size={13} /><span>Clear</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && isPrivate ? " is-active" : ""}`}
                  title="Private — hidden from AI (Ctrl+Shift+X)"
                  aria-label="Mark selection private, hidden from AI"
                  aria-pressed={editorMode !== "markdown" && isPrivate}
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={privateNow}
                  data-testid="toolbar-private"
                >
                  <Lock size={15} />
                </button>

                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("code") ? " is-active" : ""}`}
                  title="Inline Code"
                  aria-label="Inline Code"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("`", "`", "code");
                    } else {
                      editor.chain().focus().toggleCode().run();
                    }
                  }}
                  data-testid="toolbar-code"
                >
                  <Code size={15} />
                </button>
              </div>

              <div className="toolbar-divider" />

              <div className="toolbar-group">
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("bulletList") ? " is-active" : ""}`}
                  title="Bullet List"
                  aria-label="Bullet List"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("- ", "", "List item");
                    } else {
                      editor.chain().focus().toggleBulletList().run();
                    }
                  }}
                  data-testid="toolbar-bullet-list"
                >
                  <List size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("orderedList") ? " is-active" : ""}`}
                  title="Ordered List"
                  aria-label="Ordered List"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("1. ", "", "First item");
                    } else {
                      editor.chain().focus().toggleOrderedList().run();
                    }
                  }}
                  data-testid="toolbar-ordered-list"
                >
                  <ListOrdered size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("taskList") ? " is-active" : ""}`}
                  title="Checklist"
                  aria-label="Checklist"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("- [ ] ", "", "Task item");
                    } else {
                      editor.chain().focus().toggleTaskList().run();
                    }
                  }}
                  data-testid="toolbar-checklist"
                >
                  <CheckSquare size={15} />
                </button>
              </div>

              <div className="toolbar-divider" />

              <div className="toolbar-group">
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && editor.isActive("link") ? " is-active" : ""}`}
                  title="Insert Link or Link Card"
                  aria-label="Insert or edit link"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("[", "](https://example.com)", "Link title");
                    } else {
                      openLinkModal();
                    }
                  }}
                  data-testid="toolbar-link"
                >
                  <Link2 size={15} />
                </button>
                <button
                  type="button"
                  className="toolbar-btn"
                  title="Insert Editorial Callout"
                  aria-label="Insert Callout"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet("\n> [!NOTE]\n> ", "\n", "Callout text");
                    } else {
                      editor.chain().focus().insertCallout("note").run();
                    }
                  }}
                  data-testid="toolbar-callout"
                >
                  <Info size={15} />
                </button>
                <button
                  type="button"
                  className="toolbar-btn"
                  title="Insert Image (or Ctrl+V / Drag & Drop)"
                  aria-label="Insert Image"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => void handleInsertImage()}
                  data-testid="toolbar-image"
                >
                  <ImagePlus size={15} />
                </button>
                <button
                  type="button"
                  className={`toolbar-btn${editorMode !== "markdown" && inTable ? " is-active" : ""}`}
                  title="Insert 3×3 Table"
                  aria-label="Insert Table"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => {
                    if (editorMode === "markdown") {
                      insertMarkdownSnippet(
                        "\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n"
                      );
                    } else {
                      editor
                        .chain()
                        .focus()
                        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                        .run();
                    }
                  }}
                  data-testid="toolbar-table"
                >
                  <TableIcon size={15} />
                </button>
              </div>

              <div className="toolbar-divider" />

              <div className="toolbar-group">
                <button
                  type="button"
                  className="toolbar-btn"
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                  disabled={editorMode === "markdown" ? false : !editor.can().undo()}
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().undo().run()}
                  data-testid="toolbar-undo"
                >
                  <Undo2 size={15} />
                </button>
                <button
                  type="button"
                  className="toolbar-btn"
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo"
                  disabled={editorMode === "markdown" ? false : !editor.can().redo()}
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().redo().run()}
                  data-testid="toolbar-redo"
                >
                  <Redo2 size={15} />
                </button>
              </div>
            </div>

            {editorMode !== "markdown" && inTable ? (
              <div
                className="table-controls-bar"
                data-testid="table-controls-bar"
              >
                <span className="table-controls-label">Table</span>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().addRowAfter().run()}
                  data-testid="table-add-row"
                >
                  +Row
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={async()=>{if(await confirmRemoval("Delete table row?"))editor.chain().focus().deleteRow().run();}}
                  data-testid="table-delete-row"
                >
                  -Row
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().addColumnAfter().run()}
                  data-testid="table-add-col"
                >
                  +Col
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={async()=>{if(await confirmRemoval("Delete table column?"))editor.chain().focus().deleteColumn().run();}}
                  data-testid="table-delete-col"
                >
                  -Col
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().addRowBefore().run()}
                  data-testid="table-row-above"
                >
                  Row above
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().addColumnBefore().run()}
                  data-testid="table-col-left"
                >
                  Column left
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().toggleHeaderRow().run()}
                  data-testid="table-header-row"
                >
                  Header row
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().toggleHeaderColumn().run()}
                  data-testid="table-header-col"
                >
                  Header column
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={() => editor.chain().focus().mergeOrSplit().run()}
                  data-testid="table-merge"
                >
                  Merge or split
                </button>
                <button
                  type="button"
                  className="table-ctrl-btn is-danger"
                  onMouseDown={keepFocusOnMouseDown}
                  onClick={async()=>{if(await confirmRemoval("Delete table and contents?"))editor.chain().focus().deleteTable().run();}}
                  data-testid="table-delete"
                >
                  Delete Table
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {find.open ? (
          <div className="find-dock">
            <FindBar
              editor={editor}
              textMode={editorMode === "markdown"}
              text={markdownSource}
              getTextarea={getMdTextarea}
              onReplaceText={(next) => handleMarkdownChange(next)}
              showReplace={find.replace}
              onToggleReplace={() => setFind((f) => ({ ...f, replace: !f.replace }))}
              openSeq={find.seq}
              seed={find.seed}
              onClose={() => setFind((f) => ({ ...f, open: false }))}
            />
          </div>
        ) : null}

        <div className="editor-scroll scroller" onContextMenu={openPageMenu}>
          <div
            className={`editor-document${editorMode === "split" ? " is-split" : ""}`}
          >
            <div className="editor-title-row">
            <input
              type="text"
              className="editor-title-input"
              data-title-colour={titleStyle.colour || undefined}
              data-title-bold={titleStyle.bold || undefined}
              data-title-italic={titleStyle.italic || undefined}
              data-title-underline={titleStyle.underline || undefined}
              placeholder="Untitled Note"
              aria-label="Note title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                titleRef.current = e.target.value;
                scheduleSave();
              }}
              data-testid="editor-title"
            />
            <TitleStyleMenu style={titleStyle} onChange={setTitleStyle} />
            </div>
            {editorMode === "markdown" ? (
              <textarea
                ref={mdTextareaRef}
                className="editor-markdown-textarea scroller"
                value={markdownSource}
                onChange={(e) => handleMarkdownChange(e.target.value)}
                onKeyDown={handleMarkdownKeyDown}
                placeholder="# Write in Markdown…"
                spellCheck={false}
                data-testid="editor-markdown-source"
              />
            ) : (
              // Rich and Split share one tree. If the note's view is replaced instead of kept,
              // callouts, note links, pictures and code blocks stay blank.
              <div className={editorMode === "split" ? "editor-split-grid" : "editor-single"}>
                {editorMode === "split" ? (
                  <div className="editor-split-pane">
                    <div className="editor-split-label">Markdown</div>
                    <textarea
                      ref={mdTextareaRef}
                      onFocus={() => { splitHighlightPane.current = "markdown"; }}
                      className="editor-markdown-textarea scroller"
                      value={markdownSource}
                      onChange={(e) => handleMarkdownChange(e.target.value)}
                      onKeyDown={handleMarkdownKeyDown}
                      placeholder="# Write in Markdown…"
                      spellCheck={false}
                      data-testid="editor-markdown-source"
                    />
                  </div>
                ) : null}
                <div className={editorMode === "split" ? "editor-split-pane" : "editor-single"}>
                  {editorMode === "split" ? <div className="editor-split-label">Preview</div> : null}
                  <div
                    className="folio-prose"
                    onFocusCapture={editorMode === "split" ? () => { splitHighlightPane.current = "rich"; syncMarkdown(); } : undefined}
                    onClick={handleProseClick}
                    data-testid="editor-content"
                  >
                    <EditorContent editor={editor} />
                  </div>
                </div>
              </div>
            )}

            {pageMenu ? (
              <PopupMenu at={pageMenu} host={pageMenu.host} label="Page choices" items={pageMenuItems(pageMenu)} onClose={() => setPageMenu(null)} />
            ) : null}

          </div>
        </div>

        <footer className="editor-status-footer" data-testid="editor-status-footer">
          <div className="editor-footer-left">
            <span>
              {stats.words} {stats.words === 1 ? "word" : "words"}
            </span>
            <span>·</span>
            <span>{stats.readingMinutes} min read</span>
          </div>
          <div className="editor-footer-right">
            <span className="editor-footer-synced">
              <Check size={12} />
              <span>Markdown synced</span>
            </span>
          </div>
        </footer>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="visually-hidden"
          onChange={(e) => void handleFallbackImageFile(e)}
        />

        <ImageLightbox
          open={lightbox.open}
          images={lightbox.images}
          initialIndex={lightbox.index}
          onClose={() => setLightbox((prev) => ({ ...prev, open: false }))}
        />

        <InsertLinkModal
          open={linkModalOpen}
          initialUrl={linkInitialUrl}
          editingInline={linkEditingInline}
          onSubmit={(url, mode) => void handleLinkSubmit(url, mode)}
          onRemoveInline={handleLinkRemove}
          onClose={() => setLinkModalOpen(false)}
        />
      </main>
    );
  }
);
