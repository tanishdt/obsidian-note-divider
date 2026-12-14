'use strict';

const { Plugin, MarkdownRenderChild, MarkdownRenderer } = require('obsidian');

const language = 'note-divider';
const legacyLanguage = 'note-separator';
const marker = '<!-- split -->';

/** A split marker is only structural when it is outside fenced code. */
function readColumns(source) {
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
  return { parts, delimiter: lines[cut] };
}

function splitColumns(source) { return readColumns(source).parts; }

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


function fenceStart(line) {
  const match = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
  return match && (match[1][0] === '~' || !match[2].includes('\x60')) ? match : null;
}
function fenceEnd(line, fence) {
  const match = /^ {0,3}(\x60{3,}|~{3,})[ \t]*$/.exec(line);
  return !!match && match[1][0] === fence[0] && match[1].length >= fence.length;
}

// Fenced content (including graphs) is opaque and round-trips unchanged.
function proseParts(text) {
  const lines = text.split('\n');
  const result = [];
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const open = fenceStart(lines[i]);
    if (!open) continue;
    if (i > start) result.push({ text: lines.slice(start, i).join('\n'), code: false });
    let end = i + 1;
    while (end < lines.length && !fenceEnd(lines[end], open[1])) end++;
    result.push({ text: lines.slice(i, end + 1).join('\n'), code: true });
    i = end;
    start = end + 1;
  }
  if (start < lines.length) result.push({ text: lines.slice(start).join('\n'), code: false });
  return result;
}

function editColumn(original, values) {
  const chunks = proseParts(original);
  if (!chunks.some((part) => !part.code && part.text.trim())) {
    const value = validateProse(values[0]);
    return value ? value + '\n\n' + original : original;
  }
  let i = 0;
  return chunks.map((part, index) => {
    if (part.code || !part.text.trim()) return part.text;
    const incoming = values[i++];
    if (incoming === proseValue(part.text)) return part.text;
    const value = validateProse(incoming);
    if (!value) return '';
    let before = /^\n*/.exec(part.text)[0];
    let after = /\n*$/.exec(part.text)[0];
    if (chunks[index - 1]?.code && !before) before = '\n';
    if (chunks[index + 1]?.code && !after) after = '\n';
    return before + value + after;
  }).join('\n');
}

function proseValue(value) { return value.replace(/^\n+|\n+$/g, ''); }

function validateProse(value) {
  value = String(value ?? '').replace(/\r\n?/g, '\n');
  if (value.split('\n').some((line) => fenceStart(line) || /^ {0,3}<!-- split -->[ \t]*$/.test(line))) {
    throw new Error('Use the text editor for prose only. Divider markers and code blocks are not allowed here.');
  }
  return value.trim() ? proseValue(value) : '';
}

function replaceDivider(raw, source, column, values) {
  const lines = raw.split('\n');
  const clean = lines.map((line) => line.replace(/\r$/, ''));
  const targets = [];
  for (let i = 0; i < clean.length; i++) {
    const open = fenceStart(clean[i]);
    if (!open) continue;
    let end = i + 1;
    while (end < clean.length && !fenceEnd(clean[end], open[1])) end++;
    const lang = open[2].trim();
    if (end < clean.length && (lang === language || lang === legacyLanguage)) {
      const actual = clean.slice(i + 1, end).join('\n');
      if (actual.trim() === source.replace(/\r\n?/g, '\n').trim()) targets.push({ start: i, end, actual });
    }
    i = end;
  }
  if (targets.length !== 1) return { count: targets.length, next: raw };
  const { start, end, actual } = targets[0];
  const { parts, delimiter } = readColumns(actual);
  const nextPart = editColumn(parts[column], values);
  if (!nextPart.trim()) throw new Error('Leave some content in each column.');
  if (nextPart === parts[column]) return { count: 1, next: raw, source: actual };
  parts[column] = nextPart;
  const updated = parts.join('\n' + delimiter + '\n');
  const cr = lines[start].endsWith('\r') ? '\r' : '';
  return {
    count: 1,
    next: [...lines.slice(0, start + 1), ...updated.split('\n').map((line) => line + cr), ...lines.slice(end)].join('\n'),
    source: updated,
  };
}


function applyEditorChange(editor, oldText, next) {
  if (oldText === next) return;
  let start = 0, end = oldText.length, tail = next.length;
  while (start < end && start < tail && oldText[start] === next[start]) start++;
  while (end > start && tail > start && oldText[end - 1] === next[tail - 1]) { end--; tail--; }
  editor.replaceRange(next.slice(start, tail), editor.offsetToPos(start), editor.offsetToPos(end), 'note-divider');
}

function button(host, title) {
  const el = add(host, 'button', 'note-divider-button');
  el.type = 'button';
  el.textContent = title;
  return el;
}
function keepRendered(el) {
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'keydown', 'keyup', 'focusin']) {
    el.addEventListener(type, (event) => event.stopPropagation());
  }
}

async function saveText(app, host, path, source, index, values) {
  const fromCard = host.closest('.canvas-node');
  const file = path && app.vault.getAbstractFileByPath(path);
  const patch = (value) => replaceDivider(value, source, index, values);
  const blocked = () => new Error('This divider changed or appears more than once here. Reopen the rendered block before editing again.');
  if (fromCard && (!file || file.extension === 'canvas')) {
    const leaves = app.workspace.getLeavesOfType('canvas').filter(({view}) =>
      view.containerEl?.contains(host) && (!file || view.file?.path === path));
    const canvas = leaves.length === 1 && leaves[0].view.canvas;
    if (!canvas?.nodes || typeof canvas.requestSave !== 'function') {
      throw new Error('Open the original Canvas in Obsidian to edit this text.');
    }
    let nodes = [...canvas.nodes.values()].filter((node) =>
      typeof node.text === 'string' && typeof node.setText === 'function');
    const local = nodes.filter((node) => [node.nodeEl, node.containerEl, node.contentEl].some((el) => el === fromCard || el?.contains?.(host)));
    if (local.length === 1) nodes = local;
    else {
      // Node IDs are scoped to the Canvas view that contains this editor.
      const domId = fromCard.getAttribute('data-node-id');
      if (!domId) throw new Error('Could not identify this Canvas card safely. No changes were saved.');
      nodes = nodes.filter((node) => node.id === domId);
    }
    if (nodes.length !== 1) throw blocked();
    const node = nodes[0];
    if (node.isEditing === true) throw new Error('Exit the Canvas card’s source editor first, then choose Edit text.');
    const current = node.text;
    const result = patch(current);
    if (result.count !== 1) throw blocked();
    if (result.next !== current) { node.setText(result.next); canvas.requestSave(); }
    return result.source;
  }
  if (!file || file.extension !== 'md') throw new Error('Open the original note to edit this text.');
  // Edit the live editor when one is open; do not overwrite unsaved text via the vault.
  const all = app.workspace.getLeavesOfType('markdown').map(({view}) => view)
    .filter((view) => view.file?.path === path && view.getMode?.() === 'source' && view.editor);
  const local = all.find((view) => view.containerEl?.contains(host));
  if (local || all.length === 1) {
    const editor = (local || all[0]).editor;
    const old = editor.getValue();
    const result = patch(old);
    if (result.count !== 1) throw blocked();
    applyEditorChange(editor, old, result.next);
    return result.source;
  }
  if (all.length > 1) throw new Error('This note is open in multiple editors. Edit the divider in the pane you want to use.');
  let updated;
  await app.vault.process(file, (old) => {
    const result = patch(old);
    if (result.count !== 1) throw blocked();
    updated = result.source;
    return result.next;
  });
  return updated;
}

function attachTextEditor(column, index, state, render, save) {
  const controls = add(column, 'div', 'note-divider-controls');
  keepRendered(controls);
  const toggle = button(controls, 'Edit text');
  toggle.setAttribute('aria-label', 'Edit text in the ' + (index ? 'right' : 'left') + ' column');
  toggle.setAttribute('aria-expanded', 'false');
  let editor;
  toggle.addEventListener('click', () => {
    if (editor || state.editing) return;
    state.editing = true;
    toggle.hidden = true;
    toggle.setAttribute('aria-expanded', 'true');
    editor = add(controls, 'div', 'note-divider-editor');
    let prose = proseParts(splitColumns(state.source)[index]).filter((part) => !part.code && part.text.trim());
    if (!prose.length) prose = [{ text: '' }];
    const inputs = prose.map(({text}, i) => {
      const field = add(editor, 'textarea', 'note-divider-field');
      field.value = proseValue(text);
      field.rows = Math.min(8, Math.max(2, field.value.split('\n').length + 1));
      field.setAttribute('aria-label', 'Text section ' + (i + 1));
      field.placeholder = 'Add text above the graph';
      return field;
    });
    const actions = add(editor, 'div', 'note-divider-edit-actions');
    const commit = button(actions, 'Save');
    const cancel = button(actions, 'Cancel');
    const status = add(editor, 'div', 'note-divider-status');
    status.setAttribute('role', 'status');
    const close = () => {
      editor.remove();
      editor = null;
      state.editing = false;
      toggle.hidden = false;
      toggle.setAttribute('aria-expanded', 'false');
    };
    cancel.addEventListener('click', close);
    commit.addEventListener('click', async () => {
      if (commit.disabled) return;
      commit.disabled = cancel.disabled = true;
      status.textContent = '';
      try {
        state.source = await save(index, inputs.map((field) => field.value));
      } catch (error) {
        status.textContent = error.message || 'Could not save this text.';
        commit.disabled = cancel.disabled = false;
        return;
      }
      close();
      if (column.isConnected) {
        try { await render(index); } catch { /* The saved source is still intact. */ }
      }
    });
    inputs[0].focus();
  });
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
      const state = { source, editing: false };
      const layers = columns.map((column) => ({ host: add(column, 'div', 'note-divider-content'), child: null }));
      const render = async (index) => {
        const layer = layers[index];
        if (layer.child) component.removeChild(layer.child);
        layer.host.replaceChildren();
        const child = new MarkdownRenderChild(layer.host);
        layer.child = child;
        component.addChild(child);
        await MarkdownRenderer.render(this.app, splitColumns(state.source)[index], layer.host, ctx.sourcePath || '', child);
      };
      const save = (index, values) => saveText(this.app, host, ctx.sourcePath, state.source, index, values);
      columns.forEach((column, index) => attachTextEditor(column, index, state, render, save));
      try {
        await Promise.all([render(0), render(1)]);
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
module.exports.replaceDivider = replaceDivider;
module.exports.saveText = saveText;
