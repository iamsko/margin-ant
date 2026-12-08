# Calendar Journal: daily writing inside the Calendar

## Why
The user wants the old daily-note idea back: a calendar where you press a date and write that
day's page. The pages belong to the Calendar only. They never appear in Spaces, folders or note
search.

## Goals
- A switch at the top of the Calendar: **Calendar | Journal**. It is remembered between visits.
- Journal opens on today. Any date can be opened by clicking it.
- One plain page of writing per day, saved automatically.
- You can see at a glance which days have writing.

## Non-goals
- Rich text, pictures or links. The page is plain writing, like a paper diary.
- Mixing journal pages into Spaces, note search or the note graph.
- Goals, plans or habits on the page. The old daily page had these; they are not coming back.

## Anti-goals
- Losing a word: switching day, room or closing the window must save first.
- Busy chrome. No prompts, badges, streak fireworks or colour. Black, monochrome, sans.

## Storage
Reuse the existing `daily_entries` table (date, body, goals_json, plan_json). It is already
hidden from folders and search, and keeps any pages written with the old daily page.
`goals_json` and `plan_json` are read and written back unchanged, so old data is never lost.
An empty page is deleted (existing behaviour), so its day stops being marked.

New command `list_journal(from, to, limit)` returns `{date, preview, words}` for days with writing,
newest first. It reads only `daily_entries`, unlike `list_daily_dates`, which also counts habit
checks.

## Approaches considered
1. **Plain page in the daily_entries table (chosen).** Data already there, hidden by design,
   simple and fast.
2. A hidden "Journal" space with one note per day. Gives the rich editor, but every place that
   lists notes, spaces, search and the graph would need to filter it out. Fragile.
3. A new JSON document like the mods. Throws away the old entries and duplicates storage.

## Layout (Journal mode)
```
[Calendar ▾]  ( Calendar | Journal )                              …

  December 2026   ‹ ›          Friday
  M  T  W  T  F  S  S          5 December 2026              ‹  Today  ›
  .  .  1  2• 3  4 [5]
  ...                          (writing area, ~66 characters wide)
                               
  Recent                       
  3 Dec  Went to the ...        
  2 Dec  Long day ...          
                               312 words · Saved
```
- Left column (about 280px): small month, weekday letters, today circled, selected day filled,
  a small dot under days with writing. Under it, "Recent": the last six pages with a preview.
  Clicking either opens that day.
- Right: the date as the heading, then the page. Placeholder "Write about today…" (or "this day"
  for other dates). Footer: word count and a quiet save state.
- Narrow window: the left column stacks above the page.

## Keys (Journal mode, when not typing)
- ← / → previous / next day, T today. Esc leaves the page text to use the keys.
- Ctrl+S saves now.

## Saving
Debounced 600 ms after typing. Flushed before changing day, switching to Calendar mode, leaving
the room and closing the window (`useWindowCloseSave`). A failed save shows "Not saved, retry".

## Left to the builder
Exact spacing and type sizes, matched to the Calendar's existing scale.
