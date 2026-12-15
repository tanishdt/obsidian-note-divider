# Note Divider

Place two to six Markdown sections side by side, with resizable dividers. Use it inside a regular note or one existing Canvas text card.

## Latest release

[1.2.0](https://github.com/tanishdt/obsidian-note-divider/releases/tag/1.2.0)

Choose **Edit text** beneath a rendered column to update its prose without switching the whole block to source mode. Embedded SketchGraph charts remain visible; use **Edit graph** for labels or drawing changes. Existing `note-separator` blocks still work.

## Usage

Paste a block like this into the editor. In a Canvas text card, click outside the card to render it.

````md
~~~note-divider
### Left

Write Markdown here.

<!-- split -->

### Right

Write Markdown here too.
~~~
````

Open the command palette (**Ctrl/Cmd+P**), choose **Note Divider: Insert divider**, then select **2–6 columns**. Odd column counts work too. If you select text first, it becomes the first column.

- Use one `<!-- split -->` line between each pair of columns, with content in every column.
- Use **tildes** for the outer block and **backticks** for nested code blocks, including SketchGraph. Nested plugin content requires its own plugin to be enabled.
- Drag a divider to resize its two neighboring columns. The proportions are saved with that block. Use the arrow keys to resize a focused divider, or double-click it to even out the pair.
- Narrow cards scroll horizontally so the columns stay intact. Enlarge the card for more room.

## Open a column as a real note

Choose **Open as note** under a rendered column. The first click copies the column to a new Markdown file next to the original note or Canvas, keeps the original inline copy as a fallback, and opens the new file in a normal Obsidian tab. Subsequent clicks reopen that file. Use the normal editor and commands there, such as **SketchGraph: Insert graph** when SketchGraph is installed. The divider shows the linked note as a rendered preview and refreshes it when the file changes. If the linked note is missing or moved, the saved inline copy remains visible. The native editor opens in its own tab, not inside the column.

## Edit prose without opening another note

In Reading view or on a rendered Canvas text card, choose **Edit text** below the column you want to change. The columns stay in place. Each text section gets its own Markdown field; SketchGraph charts and other fenced blocks remain visible and are never included in those fields. Use **Save** to apply the text or **Cancel** to discard it. Use SketchGraph’s own editor for labels inside charts.

You can still open Obsidian's source editor when you intentionally want to edit the whole block. If the original block changed while you were editing or the correct block cannot be identified, Note Divider refuses to overwrite it.

## Install through BRAT

In Obsidian, run **BRAT: Add a beta plugin for testing** and paste:

```text
https://github.com/tanishdt/obsidian-note-divider
```

Enable **Note Divider**. New blocks use `note-divider`. Existing `note-separator` blocks still work without edits.

## Manual installation

Copy `manifest.json`, `main.js`, and `styles.css` to `.obsidian/plugins/note-separator/`, reload Obsidian, then enable **Note Divider** under Community plugins. The install folder retains the original plugin ID so existing installations can update normally.

Created by [Tanish Vijay](https://tanish.digital/). For reuse you have permission for, credit Tanish Vijay and retain attribution and copyright notices.
