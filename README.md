# Note Divider

Place two Markdown sections side by side with a vertical divider. Use it inside a regular note or one existing Canvas text card.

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

Use **Note Divider: Insert two columns** from the command palette for a starter block. If you select text first, it becomes the left column.

- Use a single `<!-- split -->` line, with content on both sides.
- Use **tildes** for the outer block and **backticks** for nested code blocks, including SketchGraph. Nested plugin content requires its own plugin to be enabled.
- Narrow cards scroll horizontally so both columns stay intact. Enlarge the card for more room.
- The two columns are a rendered view. Edit the underlying Markdown as usual.

## Install through BRAT

In Obsidian, run **BRAT: Add a beta plugin for testing** and paste:

```text
https://github.com/tanishdt/obsidian-note-divider
```

Enable **Note Divider**. New blocks use `note-divider`. Existing `note-separator` blocks still work without edits.

## Manual installation

Copy `manifest.json`, `main.js`, and `styles.css` to `.obsidian/plugins/note-separator/`, reload Obsidian, then enable **Note Divider** under Community plugins. The install folder retains the original plugin ID so existing installations can update normally.

Created by [Tanish Vijay](https://tanish.digital/). For reuse you have permission for, credit Tanish Vijay and retain attribution and copyright notices.
