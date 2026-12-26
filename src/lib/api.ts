import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppState,
  DailyEntry,
  JournalDay,
  Folder,
  HabitStatus,
  ImportedMedia,
  LinkMetadata,
  LinkPreview,
  Note,
  NoteRevision,
  NoteRevisionSummary,
  NoteSummary,
  RoutineWindow,
  SearchResult,
  SetAppStateInput,
  Space,
  SpaceDraft,
  SpaceStack,
  TrashItem,
  UpdateNotePayload,
  VaultInfo,
} from "../types";
import { COVER_IMAGE_TYPES, COVER_VIDEO_TYPES } from "./coverFrame";

// Spaces

export async function listSpaces(): Promise<Space[]> {
  return invoke<Space[]>("list_spaces");
}

/** Creates a space, or saves changes to one. */
export async function saveSpace({ id, name, coverPath, coverFrame, keepReplaced }: SpaceDraft): Promise<Space> {
  return invoke<Space>("save_space", { id: id ?? null, name, coverPath, coverFrame, keepReplaced: keepReplaced ?? false });
}

export const reorderSpaces = (ids: string[]) => invoke<void>("reorder_spaces", { ids });
export const setSpaceBig = (id: string, big: boolean) => invoke<Space>("set_space_big", { id, big });
export const setSpaceArchived = (id: string, archived: boolean) => invoke<Space>("set_space_archived", { id, archived });
export const listStacks = () => invoke<SpaceStack[]>("list_stacks");
export const stackSpaces = (onto: string, moving: string) => invoke<void>("stack_spaces", { onto, moving });
export const unstackSpace = (id: string) => invoke<void>("unstack_space", { id });
export const dissolveStack = (id: string) => invoke<void>("dissolve_stack", { id });
export const createStack = (name: string) => invoke<SpaceStack>("create_stack", { name });
export const addSpaceToStack = (space: string, stack: string) => invoke<void>("add_space_to_stack", { space, stack });
export const renameStack = (id: string, name: string) => invoke<void>("rename_stack", { id, name });

// A chosen cover is copied in at once so it can be shown, and thrown away if it is not saved.
export const stageCoverFile = (sourcePath: string) => invoke<ImportedMedia>("stage_cover_file", { sourcePath });
export const stageCoverData = (fileName: string, base64Data: string) => invoke<ImportedMedia>("stage_cover_data", { fileName, base64Data });
export const stageCoverAddress = (address: string) => invoke<ImportedMedia>("stage_cover_address", { address });
export const stageBackdropFile = (sourcePath: string) => invoke<ImportedMedia>("stage_backdrop_file", { sourcePath });
export const stageBackdropData = (fileName: string, base64Data: string) => invoke<ImportedMedia>("stage_backdrop_data", { fileName, base64Data });
export const stageBackdropAddress = (address: string) => invoke<ImportedMedia>("stage_backdrop_address", { address });
export const discardBackdrop = (mediaPath: string) => invoke<void>("discard_backdrop", { mediaPath });
export const discardCover = (mediaPath: string) => invoke<void>("discard_cover", { mediaPath });

export async function pickBackdropFile(): Promise<string | null> {
  const selected = await open({ multiple: false, directory: false, filters: [{ name: "Pictures and videos", extensions: [...COVER_IMAGE_TYPES, "mp4", "mov", "m4v", "webm"] }] });
  return typeof selected === "string" ? selected : null;
}

export async function pickCoverFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Pictures and video clips", extensions: [...COVER_IMAGE_TYPES, ...COVER_VIDEO_TYPES] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function deleteSpace(id: string): Promise<void> {
  return invoke<void>("delete_space", { id });
}

// Folders

export async function listFolders(spaceId: string): Promise<Folder[]> {
  return invoke<Folder[]>("list_folders", { spaceId });
}

export async function listAllFolders(): Promise<Folder[]> {
  return invoke<Folder[]>("list_all_folders");
}

export async function createFolder(
  spaceId: string,
  name: string
): Promise<Folder> {
  return invoke<Folder>("create_folder", { spaceId, name });
}

export async function renameFolder(id: string, name: string): Promise<Folder> {
  return invoke<Folder>("rename_folder", { id, name });
}

export async function moveFolder(
  id: string,
  targetSpaceId: string
): Promise<Folder> {
  return invoke<Folder>("move_folder", { id, targetSpaceId });
}

export async function deleteFolder(id: string): Promise<void> {
  return invoke<void>("delete_folder", { id });
}

// Notes

export async function listNotes(folderId: string): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_notes", { folderId });
}

export async function listAllNotes(): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("list_all_notes");
}

export async function getNote(id: string): Promise<Note> {
  return invoke<Note>("get_note", { id });
}

export async function createNote(
  folderId: string,
  title?: string
): Promise<Note> {
  return invoke<Note>("create_note", {
    folderId,
    title: title ?? null,
  });
}

export async function updateNote(
  id: string,
  payload: UpdateNotePayload
): Promise<Note> {
  return invoke<Note>("update_note", {
    id,
    title: payload.title,
    contentJson: payload.content_json,
    contentHtml: payload.content_html,
    contentText: payload.content_text,
    contentMd: payload.content_md ?? null,
    annotationsJson: payload.annotations_json ?? null,
    tagsJson: payload.tags_json ?? null,
    manualTagsJson: payload.manual_tags_json ?? null,
  });
}

export async function togglePinNote(
  id: string,
  pinned: boolean
): Promise<NoteSummary> {
  return invoke<NoteSummary>("toggle_pin_note", { id, pinned });
}

export async function moveNote(
  id: string,
  targetFolderId: string
): Promise<Note> {
  return invoke<Note>("move_note", { id, targetFolderId });
}

export async function moveNoteBefore(
  folderId: string,
  noteId: string,
  targetId: string,
  after: boolean
): Promise<NoteSummary[]> {
  return invoke<NoteSummary[]>("move_note_relative", { folderId, noteId, targetId, after });
}

export async function deleteNote(id: string): Promise<void> {
  return invoke<void>("delete_note", { id });
}

// Trash & note history

export async function listTrash(): Promise<TrashItem[]> {
  return invoke<TrashItem[]>("list_trash");
}

export async function restoreNote(id: string): Promise<Note> {
  return invoke<Note>("restore_note", { id });
}

export async function purgeNote(id: string): Promise<void> {
  return invoke<void>("purge_note", { id });
}

export async function emptyTrash(): Promise<number> {
  return invoke<number>("empty_trash");
}

export async function listNoteRevisions(
  noteId: string
): Promise<NoteRevisionSummary[]> {
  return invoke<NoteRevisionSummary[]>("list_note_revisions", { noteId });
}

export async function getNoteRevision(noteId: string, revisionId: string): Promise<NoteRevision> {
  return invoke<NoteRevision>("get_note_revision", { noteId, revisionId });
}

export async function restoreNoteRevision(
  noteId: string,
  revisionId: string
): Promise<Note> {
  return invoke<Note>("restore_note_revision", { noteId, revisionId });
}

// Search

export async function searchNotes(
  query: string,
  spaceId?: string | null
): Promise<SearchResult[]> {
  return invoke<SearchResult[]>("search_notes", {
    query,
    spaceId: spaceId ?? null,
  });
}

// Daily journal (stored by date, hidden from folders and search)

export async function getDailyEntry(date: string): Promise<DailyEntry> {
  return invoke<DailyEntry>("get_daily_entry", { date });
}

export async function saveDailyEntry(
  date: string,
  body: string,
  goalsJson: string,
  planJson: string
): Promise<DailyEntry> {
  return invoke<DailyEntry>("save_daily_entry", {
    date,
    body,
    goalsJson,
    planJson,
  });
}

export async function listDailyDates(
  year: number,
  month: number
): Promise<string[]> {
  return invoke<string[]>("list_daily_dates", { year, month });
}

/** Days from `from` to `to` that have journal writing, newest first. */
export async function listJournal(from: string, to: string, limit: number): Promise<JournalDay[]> {
  return invoke<JournalDay[]>("list_journal", { from, to, limit });
}

// Habits

export async function getRoutineWindow(): Promise<RoutineWindow> {
  return invoke<RoutineWindow>("get_routine_window");
}

export async function setRoutineWindow(startMin: number, durationMin: number): Promise<void> {
  return invoke<void>("set_routine_window", { startMin, durationMin });
}

export async function getHabitsForDay(date: string): Promise<HabitStatus[]> {
  return invoke<HabitStatus[]>("get_habits_for_day", { date });
}

export async function createHabit(
  name: string,
  timeMin: number,
  color: string,
  durationMin = 30
): Promise<string> {
  return invoke<string>("create_habit", { name, timeMin, color, durationMin });
}

export async function updateHabit(
  id: string,
  change: { name?: string; timeMin?: number; color?: string; durationMin?: number }
): Promise<void> {
  return invoke<void>("update_habit", {
    id,
    name: change.name ?? null,
    timeMin: change.timeMin ?? null,
    color: change.color ?? null,
    durationMin: change.durationMin ?? null,
  });
}

export async function splitHabit(id: string, firstMinutes: number, secondName: string): Promise<string> {
  return invoke<string>("split_habit", { id, firstMinutes, secondName });
}

export async function reorderHabits(orderedIds: string[]): Promise<void> {
  return invoke<void>("reorder_habits", { orderedIds });
}

export async function deleteHabit(id: string): Promise<void> {
  return invoke<void>("delete_habit", { id });
}

export async function setHabitCheck(
  date: string,
  habitId: string,
  done: boolean
): Promise<void> {
  return invoke<void>("set_habit_check", { date, habitId, done });
}

// Media & File Picker

export async function importImageFromPath(
  sourcePath: string
): Promise<ImportedMedia> {
  return invoke<ImportedMedia>("import_image_from_path", { sourcePath });
}

export async function importImageFromBytes(
  filename: string,
  base64Data: string
): Promise<ImportedMedia> {
  return invoke<ImportedMedia>("import_image_from_bytes", {
    filename,
    base64Data,
  });
}

const IMAGE_DIALOG_FILTERS = [
  {
    name: "Images",
    extensions: ["png", "jpg", "jpeg", "jfif", "gif", "webp", "bmp", "avif", "svg"],
  },
];

export async function pickImageFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: IMAGE_DIALOG_FILTERS,
  });

  if (typeof selected === "string") {
    return selected;
  }
  return null;
}

export async function pickImageFiles(): Promise<string[]> {
  const selected = await open({
    multiple: true,
    directory: false,
    filters: IMAGE_DIALOG_FILTERS,
  });

  if (typeof selected === "string") {
    return [selected];
  }
  if (Array.isArray(selected)) {
    return selected.filter((p): p is string => typeof p === "string" && p.length > 0);
  }
  return [];
}

// Link Metadata, Reader Preview & External Browser

export async function fetchLinkMetadata(url: string): Promise<LinkMetadata> {
  return invoke<LinkMetadata>("fetch_link_metadata", { url });
}

export async function fetchLinkPreview(url: string): Promise<LinkPreview> {
  return invoke<LinkPreview>("fetch_link_preview", { url });
}

export async function openExternalUrl(url: string): Promise<void> {
  return invoke<void>("open_external_url", { url });
}

// Vault, Export & Backup

export async function getVaultInfo(): Promise<VaultInfo> {
  return invoke<VaultInfo>("get_vault_info");
}

export async function getVaultDir(): Promise<string> {
  return invoke<string>("get_vault_dir");
}

export async function openVaultFolder(): Promise<void> {
  return invoke<void>("open_vault_folder");
}

export async function openFolderInExplorer(path: string): Promise<void> {
  return invoke<void>("open_folder_in_explorer", { path });
}

export async function exportNoteMarkdown(
  noteId: string,
  defaultFilename?: string
): Promise<string | null> {
  const safeBase = (defaultFilename || "note")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .trim() || "note";
  const defaultPath = safeBase.toLowerCase().endsWith(".md")
    ? safeBase
    : `${safeBase}.md`;

  const destPath = await save({
    defaultPath,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!destPath) return null;

  return invoke<string>("export_note_markdown", { noteId, destPath });
}

export async function exportSpaceZip(
  spaceId: string,
  defaultFilename?: string
): Promise<string | null> {
  const safeBase = (defaultFilename || "space")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .trim() || "space";
  const defaultPath = safeBase.toLowerCase().endsWith(".zip")
    ? safeBase
    : `${safeBase}.zip`;

  const destPath = await save({
    defaultPath,
    filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
  });
  if (!destPath) return null;

  return invoke<string>("export_space_zip", { spaceId, destPath });
}

export async function backupVaultZip(
  defaultFilename?: string
): Promise<string | null> {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const defaultPath = defaultFilename || `folio-notes-backup-${dateStamp}.zip`;

  const destPath = await save({
    defaultPath,
    filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
  });
  if (!destPath) return null;

  return invoke<string>("backup_vault_zip", { destPath });
}

export async function restoreVaultZip(): Promise<boolean> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
  });
  if (typeof selected !== "string") return false;

  await invoke<void>("restore_vault_zip", { srcPath: selected });
  return true;
}

// App State

export async function getAppState(): Promise<AppState> {
  return invoke<AppState>("get_app_state");
}

export async function setAppState(state: SetAppStateInput): Promise<AppState> {
  return invoke<AppState>("set_app_state", {
    activeSpaceId: state.active_space_id,
    activeFolderId: state.active_folder_id,
    activeNoteId: state.active_note_id,
    theme: state.theme ?? null,
    editorMode: state.editor_mode ?? null,
  });
}
