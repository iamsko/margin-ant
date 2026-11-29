# Beta feedback, 28 November 2026

From the first beta tester (Linux Mint, built from source and later from the release),
for version 0.1 Beta 2. All of the tester's screenshots and both screen recordings were reviewed. Fixes are
committed but not released, and none has been checked on Linux yet.

## Bugs

| # | Report | What the pictures show | Status |
| --- | --- | --- | --- |
| 1 | Renaming a note by deleting the big title does not work. The old name comes back. | Title only changes through the edit action. | fixed in 0.1.0-beta.3 |
| 2 | Highlighting does not work in the dark theme. | Highlighted text is white on a pale colour and cannot be read. | fixed in 0.1.0-beta.3 |
| 3 | Colouring text makes a gap appear before it. | Space between the plain and the highlighted part of one word. | fixed in 0.1.0-beta.3 |
| 4 | Adding a space cover does not work (JPEG, PNG and PDF tried). Supported types are not stated. | Broken picture icon beside the space. | fixed in 0.1.0-beta.3, needs a check on Linux |
| 5 | Inserting a picture into a note does not work. | | fixed in 0.1.0-beta.3, needs a check on Linux |
| 6 | A checklist on a heading turns it back into normal text. | | fixed in 0.1.0-beta.3 |
| 7 | Dragging a text selection past the text selects everything. | Recording: selection jumps to the start of the note. | changed in 0.1.0-beta.3, needs a check on Linux |
| 8 | The calendar breaks when panels are resized. | Calendar spills out of the sidebar over the note. | fixed in 0.1.0-beta.3 |
| 9 | The sort menu uses system colours, not the app's. | Native drop-down list. | partly: both sort menus fixed, other drop-downs still use system colours |
| 10 | Dragging the room title switches rooms by accident. The arrow is preferred. | | partly: short drags ignored, a long pull still switches |
| 11 | The arrow beside "Spaces" is unclear when only one room exists. | Menu holds only "Spaces". | fixed in 0.1.0-beta.3 |

## Requests

| # | Request | Status |
| --- | --- | --- |
| 12 | More highlight colours or a colour picker. The highlighter icon should show the chosen colour. | fixed in 0.1.0-beta.3 |
| 13 | More settings for inserted tables. | fixed in 0.1.0-beta.3 |
| 14 | A blur option for the glass theme. | partly: a "How solid" slider, not a true blur |
| 15 | A phone app. | later |
| 16 | The title cannot be coloured or made bold (the tester thinks this may be intended). | question |

## Keep as it is

- The clean, uncluttered layout. Do not add so many features that it gets busy.
- The place of the undo and redo buttons.
