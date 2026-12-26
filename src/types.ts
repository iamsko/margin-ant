export type ThemeMode = "stone" | "linen" | "studio" | "vellum" | "dusk" | "graphite" | "obsidian" | "picture";
export type EditorMode = "rich" | "markdown" | "split";

export interface Space {
  id: string;
  name: string;
  cover_path: string | null;
  cover_url: string | null;
  /** How the cover is moved and zoomed; see lib/coverFrame. */
  cover_frame: string | null;
  /** Shown as a square twice the size. */
  big: boolean;
  /** Spaces with the same stack are shown together as one square. */
  stack_id: string | null;
  /** Put away: kept, but shown in a folded row below the others. */
  archived: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Folder {
  id: string;
  space_id: string;
  name: string;
  sort_order: number;
  note_count: number;
  created_at: string;
  updated_at: string;
}

export interface NoteSummary {
  id: string;
  folder_id: string;
  space_id: string;
  space_name: string;
  folder_name: string;
  title: string;
  excerpt: string;
  is_pinned: boolean;
  tags: string[];
  created_at: string;
  updated_at: string;
}

export interface Note {
  id: string;
  folder_id: string;
  space_id: string;
  title: string;
  content_json: string;
  content_html: string;
  content_text: string;
  content_md: string;
  annotations_json: string;
  is_pinned: boolean;
  tags_json: string;
  manual_tags_json?: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpdateNotePayload {
  title: string;
  content_json: string;
  content_html: string;
  content_text: string;
  content_md?: string;
  annotations_json?: string;
  tags_json?: string;
  manual_tags_json?: string;
}

export type UpdateNoteInput = UpdateNotePayload;

export interface LinkMetadata {
  url: string;
  title: string;
  description: string;
  site_name: string;
  favicon_url: string | null;
  image_url: string | null;
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  site_name: string;
  favicon_url: string | null;
  blocks_iframe: boolean;
  reader_paragraphs: string[];
}

export interface DailyEntry {
  date: string;
  body: string;
  goals_json: string;
  plan_json: string;
  updated_at: string;
}

/** A day with journal writing, for the Calendar's Journal view. */
export interface JournalDay {
  date: string;
  preview: string;
  words: number;
}

export interface HabitStatus {
  id: string;
  name: string;
  /** Time of day in minutes from midnight. */
  time_min: number;
  /** Elapsed minutes; the interval can continue past midnight. */
  duration_min: number;
  color: string;
  done: boolean;
  streak: number;
}

export interface DailyGoal {
  id: string;
  text: string;
  done: boolean;
}

export interface RoutineWindow {
  startMin: number;
  durationMin: number;
}

export interface SearchResult {
  note_id: string;
  folder_id: string;
  space_id: string;
  space_name: string;
  folder_name: string;
  title: string;
  snippet: string;
  updated_at: string;
}

export interface TrashItem {
  id: string;
  folder_id: string;
  space_id: string;
  space_name: string;
  folder_name: string;
  title: string;
  excerpt: string;
  deleted_at: string;
}

export interface NoteRevisionSummary {
  id: string;
  note_id: string;
  title: string;
  preview: string;
  word_count: number;
  created_at: string;
}

/** One saved version of a note, with its words. */
export interface NoteRevision {
  id: string;
  title: string;
  content_json: string;
  content_html: string;
}

/** A note open in the editor's tab strip. */
export interface OpenTab {
  id: string;
  title: string;
  space_id: string;
  folder_id: string;
  /** A colour the person gave this tab, to find it at a glance. */
  color?: string;
}

export interface VaultInfo {
  vault_dir: string;
  db_path: string;
  media_dir: string;
}

export interface AppState {
  active_space_id: string | null;
  active_folder_id: string | null;
  active_note_id: string | null;
  theme: ThemeMode;
  editor_mode: EditorMode;
}

export interface SetAppStateInput {
  active_space_id: string | null;
  active_folder_id: string | null;
  active_note_id: string | null;
  theme?: ThemeMode;
  editor_mode?: EditorMode;
}

export interface ImportedMedia {
  media_path: string;
  media_url: string;
}

export interface SpaceStack {
  id: string;
  name: string;
}

/** What the space box saves: a new space has no identifier yet. */
export interface SpaceDraft {
  id?: string;
  name: string;
  coverPath: string | null;
  coverFrame: string | null;
  /** Keep the replaced file, so the change can be undone. */
  keepReplaced?: boolean;
  /** Folders a new space starts with. */
  folders?: string[];
  /** How the space is drawn in the library; kept in its own store, not with the space. */
  look?: import("./lib/folderLook").FolderLook;
}
