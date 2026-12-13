// The saved folder looks, shared by every place that draws a space.
import { useEffect, useState } from "react";
import { cleanLook, parseLooks, serializeLooks, withLook, type FolderLook, type FolderLooks } from "./folderLook";
import { readStore, serial, writeStore } from "./store";

const STORE = "space-looks";
let looks: FolderLooks = {};
let loaded: Promise<void> | null = null;
const listeners = new Set<(next: FolderLooks) => void>();
const queue = serial();

function load() {
  loaded ??= readStore(STORE).then((text) => {
    looks = { ...parseLooks(text), ...looks };
    listeners.forEach((listener) => listener(looks));
  });
  return loaded;
}

export const lookOf = (all: FolderLooks, id: string | null | undefined): FolderLook => cleanLook(id ? all[id] : undefined);

/** Every space's look; drawn with the default until the store has been read. */
export function useFolderLooks(): FolderLooks {
  const [state, setState] = useState(looks);
  useEffect(() => {
    listeners.add(setState);
    void load();
    setState(looks);
    return () => { listeners.delete(setState); };
  }, []);
  return state;
}

export async function saveFolderLook(id: string, look: FolderLook): Promise<void> {
  await load();
  looks = withLook(looks, id, look);
  listeners.forEach((listener) => listener(looks));
  const text = serializeLooks(looks);
  await queue(() => writeStore(STORE, text));
}
