import { invoke, isTauri } from "@tauri-apps/api/core";

export type Output = { name: string; bytes: ArrayBuffer };

export async function storeDocument({ name, bytes }: Output): Promise<string | null> {
  if (isTauri()) {
    // A raw IPC body avoids base64 encoding the entire document. Only the name
    // needs a portable HTTP header representation.
    const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(name)));
    return invoke<string | null>("save_document_file", bytes, { headers: { "x-document-name": encoded } });
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([bytes]));
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return name;
}
