'use strict';

const { Plugin, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');

const language = 'note-divider';
const legacyLanguage = 'note-separator';
const marker = '<!-- split -->';

/** A split marker is only structural when it is outside fenced code. */
function splitColumns(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let open = null;
  let cut = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open) {
      if (fence && fence[1][0] === open[0] && fence[1].length >= open.length && !fence[2].trim()) open = null;
      continue;
    }
    if (fence && (fence[1][0] === '~' || !fence[2].includes('`'))) {
      open = fence[1];
      continue;
    }
    if (/^ {0,3}<!-- split -->[ \t]*$/.test(line)) {
      if (cut !== -1) throw new Error('Use just one <!-- split --> line per block.');
      cut = i;
    }
  }
  if (cut < 0) throw new Error('Put <!-- split --> on its own line between the two columns.');
  const parts = [lines.slice(0, cut).join('\n'), lines.slice(cut + 1).join('\n')];
  if (parts.some((p) => !p.trim())) throw new Error('Add Markdown on both sides of <!-- split -->.');
  return parts;
}

function wrapColumns(left, right) {
  // Use a fence longer than any tilde run on its own line within the selected text.
  const ranges = (left + '\n' + right).match(/^ {0,3}~{3,}/gm) || [];
  const bars = '~'.repeat(Math.max(3, ...ranges.map((f) => f.trim().length + 1)));
  return bars + language + '\n' + left + '\n\n' + marker + '\n\n' + right + '\n' + bars;
}

function add(parent, tag, className) {
  const child = parent.ownerDocument.createElement(tag);
  child.className = className;
  parent.appendChild(child);
  return child;
}

class NoteDivider extends Plugin {
  onload() {
    const renderColumns = async (source, host, ctx) => {
      let parts;
      try { parts = splitColumns(source); }
      catch (error) {
        add(host, 'p', 'note-separator-error').textContent = 'Note Divider: ' + error.message;
        return;
      }
      const frame = add(host, 'div', 'note-separator');
      const layout = add(frame, 'div', 'note-separator-grid');
      const component = new MarkdownRenderChild(frame);
      ctx.addChild(component);
      const columns = ['Left column', 'Right column'].map((name) => {
        const el = add(layout, 'section', 'note-separator-column');
        el.setAttribute('aria-label', name);
        return el;
      });
      try {
        await Promise.all(columns.map((el, index) =>
          MarkdownRenderer.render(this.app, parts[index], el, ctx.sourcePath || '', component)));
      } catch (error) {
        console.error('Note Divider could not render its Markdown', error);
        add(frame, 'p', 'note-separator-error').textContent = 'Note Divider could not render this block.';
      }
    };
    this.registerMarkdownCodeBlockProcessor(language, renderColumns);
    this.registerMarkdownCodeBlockProcessor(legacyLanguage, renderColumns);

    this.addCommand({
      id: 'insert-two-columns',
      name: 'Insert two columns',
      editorCallback: (editor) => {
        const left = editor.getSelection() || 'Left column';
        const right = 'Right column';
        const from = editor.getCursor('from'), to = editor.getCursor('to');
        // A code fence must start on an otherwise empty Markdown line.
        const lead = from.ch || (from.line > 0 && editor.getLine(from.line - 1).trim()) ? '\n\n' : '';
        const tail = editor.getLine(to.line).slice(to.ch).trim() ? '\n\n' : '\n';
        editor.replaceSelection(lead + wrapColumns(left, right) + tail);
      },
    });
  }
}

module.exports = NoteDivider;
module.exports.splitColumns = splitColumns;
module.exports.wrapColumns = wrapColumns;
