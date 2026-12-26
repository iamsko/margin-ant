# Loose-file mods

Each folder here is a mod: a room of its own that is built apart from the app. The open app picks it
up by itself, with no build of the app and no restart.

    mods/
      scratchpad/index.tsx    an example mod
      _template/index.tsx     what `new` copies

## Working on mods

- Double-click **Live editing.cmd** in the app folder. While it runs, every saved file here (and
  under `src`) shows in the open app within about a second.
- Start a new mod: `node scripts/mods.mjs new habit-tracker`, then edit `mods/habit-tracker/index.tsx`.
  The app adds it to the room menu by itself.
- Build all mods once without live editing: `node scripts/mods.mjs build`.
- Take a mod out of the app: `node scripts/mods.mjs remove habit-tracker` (the source stays here).

Built mods go to `%APPDATA%\MarginAnt\mods\<id>\mod.js`.

## What a mod is

`index.tsx` does `export default { id, name, icon, about, Room }`. `id` is the folder name: short,
lowercase, and it is also where the mod's saved data is kept, so never change it. Optional: `wordmark`
(`["Plain", "italic"]`), `keywords` for the command palette, `order` in the room menu.

A mod imports React and lucide icons as usual. From `@marginant/mod` it gets the app's helpers:

- `useModDocument(id, read)` keeps the mod's own document, saves it shortly after each change and
  offers Undo. `read` turns whatever was saved (or `null`) into the document.
- `invoke(command, args)` calls the app's core directly, for anything else.

A mod that breaks shows a short message in its own room. The rest of the app keeps working.
