# Beta feedback, 28 November 2026

From the first beta tester (Linux Mint, built from source and later from the release),
for version 0.1 Beta 2. All of the tester's screenshots and both screen recordings were
reviewed. The fixes are for version 0.1 Beta 3.

"Windows and Linux" below means checked in the real app on both (Linux: Ubuntu 26.04
inside Windows, not Linux Mint). "Browser" means checked in Chrome with sample data.

## Bugs

| # | Report | Status | Checked in |
| --- | --- | --- | --- |
| 1 | Renaming a note by deleting the big title does not work. The old name comes back. | fixed | Windows and Linux |
| 2 | Highlighting does not work in the dark theme. | fixed | Windows and Linux |
| 3 | Colouring text makes a gap appear before it. | fixed | Windows and Linux |
| 4 | Adding a space cover does not work. Supported types are not stated. | fixed | Windows and Linux |
| 5 | Inserting a picture into a note does not work. | fixed (the old fault was reproduced on Linux) | Windows and Linux |
| 6 | A checklist on a heading turns it back into normal text. | fixed | Windows and Linux |
| 7 | Dragging a text selection past the text selects everything. | **not confirmed**: a protective change was made, but the fault could not be reproduced, even with the old styles | ask the tester |
| 8 | The calendar breaks when panels are resized. | fixed | Windows and Linux |
| 9 | The sort menu uses system colours, not the app's. | fixed, and every other drop-down too | Windows, Linux, browser |
| 10 | Dragging the room title switches rooms by accident. The arrow is preferred. | fixed: dragging no longer switches | Windows and Linux |
| 11 | The arrow beside "Spaces" is unclear when only one room exists. | fixed: the menu offers "Add more rooms" | browser |
| 17 | (Reported 29 November.) Notes copied from Obsidian show as raw Markdown. | fixed: pasted Markdown is shown formatted, including callouts | Windows and browser |

## Requests

| # | Request | Status | Checked in |
| --- | --- | --- | --- |
| 12 | More highlight colours or a colour picker. The icon should show the colour. | added | browser |
| 13 | More settings for inserted tables. | added | browser |
| 14 | A blur option for the glass theme. | Windows: a blur switch and a "How solid" slider. Linux does not let apps blur, so only the slider. | Windows (switch accepted, look not inspected), browser |
| 15 | A phone app. | later: a separate project | |
| 16 | The title cannot be coloured or made bold. | added: colour, bold, italic and underline | Windows and Linux |

## Found while testing

- The renamed Linux package could not be installed over the old `sko` package. It now
  replaces it (checked in a throwaway folder on Ubuntu).

## Keep as it is

- The clean, uncluttered layout. Do not add so many features that it gets busy.
- The place of the undo and redo buttons.
