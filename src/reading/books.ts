import { convertFileSrc, invoke } from "@tauri-apps/api/core";

export type BookFormat = "pdf" | "epub" | "txt" | "md" | "html" | "docx";
export type BookLocation = Record<string, unknown>;

export interface Book {
  id: string;
  title: string;
  author: string;
  description: string;
  rating: number;
  format: BookFormat;
  fileName: string;
  sizeBytes: number;
  position: BookLocation | null;
  progress: number;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
}

export interface BookMark {
  id: string;
  kind: "bookmark" | "highlight";
  location: BookLocation;
  label: string;
  quote: string;
  color: string;
  createdAt: string;
}
export type BookDetails = Pick<Book, "title" | "author" | "description" | "rating">;
export const listBooks = () => invoke<Book[]>("list_books");
export const importBook = (sourcePath: string) => invoke<Book>("import_book", { sourcePath });
export const updateBook = (id: string, changes: Partial<BookDetails>) =>
  invoke<Book>("update_book", { id, changes });
export const deleteBook = (id: string) => invoke<void>("delete_book", { id });
export const saveBookProgress = (id: string, position: BookLocation | null, progress: number) =>
  invoke<void>("save_book_progress", { id, position, progress });
export const listBookMarks = (bookId: string) => invoke<BookMark[]>("list_book_marks", { bookId });
export const saveBookMark = (bookId: string, mark: Omit<BookMark, "createdAt">) =>
  invoke<BookMark>("save_book_mark", { bookId, mark });
export const deleteBookMark = (bookId: string, id: string) => invoke<void>("delete_book_mark", { bookId, id });
export const bookFileUrl = (id: string) => convertFileSrc(id, "folio-book");
