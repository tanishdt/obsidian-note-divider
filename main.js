'use strict';

const { Plugin, MarkdownRenderChild, MarkdownRenderer, Notice, Modal } = require('obsidian');

const language = 'note-divider';
const legacyLanguage = 'note-separator';
const marker = '<!-- split -->';
const linkedPreviewOwners = new WeakMap();
const filePattern = /^<!-- note-divider-file: ([^\s]+) -->$/;
function linkedColumn(part) {
  const lines = part.split('\n');
  const match = filePattern.exec(lines[0]);
  if (!match) return { markdown: part, path: null };
  let path;
  try { path = decodeURIComponent(match[1]); } catch { /* Invalid directives are not followed. */ }
  if (!path || path.startsWith('/') || /[\\\x00-\x1f]/.test(path) || path.split('/').some((x) => !x || x === '.' || x === '..')
      || !path.endsWith('.md')) return { markdown: part, path: null };
  return { path, markdown: lines.slice(1).join('\n') };
}
function columnFileLine(path) { return '<!-- note-divider-file: ' + encodeURIComponent(path) + ' -->'; }


function readColumns(source) { return readMultiColumns(source); }

function splitColumns(source) { return readColumns(source).parts; }

function wrapColumns(left, right) { return wrapColumnList([left, right]); }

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

function sourceOf(block) { return writeMultiColumns(block); }

function replaceBlock(raw, source, mutate, fitFence = false) {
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
  const updated = mutate(actual);
  if (updated === actual) return { count: 1, next: raw, source: actual };
  const cr = lines[start].endsWith('\r') ? '\r' : '';
  if (fitFence) {
    const outer = fenceStart(clean[start])[1];
    const inner = updated.split('\n').map(line => /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1] ?? '')
      .filter(fence => fence[0] === outer[0]);
    const length = Math.max(outer.length, ...inner.map(fence => fence.length + 1));
    if (length > outer.length) {
      const grow = line => line.replace(/^( {0,3})(\x60{3,}|~{3,})/, (_, indent, fence) =>
        indent + fence[0].repeat(Math.max(fence.length, length)));
      lines[start] = grow(lines[start]);
      lines[end] = grow(lines[end]);
    }
  }
  return {
    count: 1,
    next: [...lines.slice(0, start + 1), ...updated.split('\n').map((line) => line + cr), ...lines.slice(end)].join('\n'),
    source: updated,
  };
}


function replaceDivider(raw, source, column, values) {
  return replaceBlock(raw, source, (actual) => {
    const block = readColumns(actual);
    if (linkedColumn(block.parts[column]).path) throw new Error('Open the linked column note to change its content.');
    const nextPart = editColumn(block.parts[column], values);
    if (!nextPart.trim()) throw new Error('Leave some content in each column.');
    block.parts[column] = nextPart;
    return sourceOf(block);
  });
}

function replaceCellMarkdown(raw, source, index, value) {
  return replaceBlock(raw, source, actual => {
    const block = readColumns(actual);
    if (linkedColumn(block.parts[index]).path) throw new Error('Open the linked note to change its Markdown.');
    const markdown = String(value ?? '').replace(/\r\n?/g, '\n');
    if (!markdown.trim()) throw new Error('Leave some content in each cell.');
    let fence = null;
    for (const line of markdown.split('\n')) {
      if (fence) {
        if (fenceEnd(line, fence)) fence = null;
      } else if (fenceStart(line)) fence = fenceStart(line)[1];
      else if (/^ {0,3}<!-- (?:split -->|note-divider-(?:grid|widths?|file):)/.test(line)) {
        throw new Error('Edit the whole divider in source mode to change divider markers.');
      }
    }
    if (fence) throw new Error('Close the code block before saving this cell.');
    if (markdown === proseValue(block.parts[index])) return actual;
    const before = /^\n*/.exec(block.parts[index])[0];
    const after = /\n*$/.exec(block.parts[index])[0];
    block.parts[index] = before + proseValue(markdown) + after;
    return sourceOf(block);
  }, true);
}

function replaceWidth(raw, source, ratio) {
  return replaceBlock(raw, source, (actual) => {
    const block = readColumns(actual);
    const widths = Array.isArray(ratio) ? ratio : [ratio, 100 - ratio];
    return writeMultiColumns(block, widths);
  });
}

function replaceColumnFile(raw, source, index, path) {
  return replaceBlock(raw, source, (actual) => {
    const block = readColumns(actual);
    const original = linkedColumn(block.parts[index]).markdown;
    const token = columnFileLine(path);
    if (!linkedColumn(token).path) throw new Error('Not a valid vault Markdown path.');
    block.parts[index] = token + '\n' + original;
    return sourceOf(block);
  });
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

// Resolve ownership from this rendered block, never from the active pane/file.
function containsRender(leaf, element) {
  return [leaf.view?.containerEl, leaf.view?.contentEl, leaf.containerEl]
    .some(el => el === element || el?.contains?.(element));
}
function dividerFile(app, input) {
  if (typeof input !== 'string' || !input) return null;
  const file = app.vault?.getAbstractFileByPath?.(input);
  return ['md', 'canvas'].includes(file?.extension) ? file : null;
}
function ownedLeaves(app, type, element) {
  return (app.workspace?.getLeavesOfType?.(type) ?? []).filter(leaf => containsRender(leaf, element));
}
function leafFile(app, leaf, type) {
  const file = leaf.view?.file ?? dividerFile(app, leaf.getViewState?.()?.state?.file);
  return file?.extension === type ? file : null;
}
function dividerSourcePath(app, host, path) {
  const supplied = dividerFile(app, path);
  const card = host.closest?.('.canvas-node');
  const embed = host.closest?.('.markdown-embed, .internal-embed');
  const notes = ownedLeaves(app, 'markdown', host).filter(leaf => leafFile(app, leaf, 'md'));
  // A Canvas or Markdown embed may host its own real Markdown editor or a rendered file preview.
  // A view outside the embed cannot identify an unknown preview's file.
  if (embed?.matches?.('.markdown-embed, .internal-embed')) {
    const innerEditors = notes.filter(leaf => leaf.view.getMode?.() === 'source' && leaf.view.editor
      && [leaf.view.containerEl, leaf.view.contentEl, leaf.containerEl]
        .some(el => el && embed.contains?.(el)));
    if (innerEditors.length) {
      return innerEditors.length === 1 ? leafFile(app, innerEditors[0], 'md').path : '';
    }
    return supplied?.extension === 'md' ? supplied.path : '';
  }

  // Our own linked-column previews do not have Obsidian's embed CSS classes.
  for (let parent = host.parentElement; parent; parent = parent.parentElement) {
    const linked = dividerFile(app, linkedPreviewOwners.get(parent));
    if (linked) return linked.path;
  }
  if (notes.length) return notes.length === 1 ? leafFile(app, notes[0], 'md')?.path ?? '' : '';
  if (card) {
    const canvases = ownedLeaves(app, 'canvas', card);
    if (canvases.length) return canvases.length === 1 ? leafFile(app, canvases[0], 'canvas')?.path ?? '' : '';
    // Do not turn a rendered text card into a vault-file write when its view is ambiguous/missing.
    return supplied?.extension === 'canvas' ? supplied.path : '';
  }
  return supplied?.path ?? '';
}

async function savePatch(app, host, path, patch, dryRun = false) {
  const fromCard = host.closest?.('.canvas-node');
  const file = path && app.vault.getAbstractFileByPath(path);
  const blocked = () => new Error('This divider changed or appears more than once here. Reopen the rendered block before editing again.');
  if (fromCard && !file) throw new Error('Open the original Canvas in Obsidian to edit this text.');
  if (fromCard && file.extension === 'canvas') {
    const leaves = ownedLeaves(app, 'canvas', fromCard).filter(leaf =>
      leafFile(app, leaf, 'canvas')?.path === path);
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
      const domId = fromCard.getAttribute?.('data-node-id');
      if (!domId) throw new Error('Could not identify this Canvas card safely. No changes were saved.');
      nodes = nodes.filter((node) => node.id === domId);
    }
    if (nodes.length !== 1) throw blocked();
    const node = nodes[0];
    if (node.isEditing === true) throw new Error('Exit the Canvas card’s source editor first, then choose Edit text.');
    const current = node.text;
    const result = patch(current);
    if (result.count !== 1) throw blocked();
    if (!dryRun && result.next !== current) { node.setText(result.next); canvas.requestSave(); }
    return result.source;
  }
  if (!file || file.extension !== 'md') throw new Error('Open the original note to edit this text.');
  // Edit the live editor when one is open; do not overwrite unsaved text via the vault.
  const all = app.workspace.getLeavesOfType('markdown')
    .filter(leaf => leafFile(app, leaf, 'md')?.path === path && leaf.view.getMode?.() === 'source' && leaf.view.editor);
  const local = all.filter(leaf => containsRender(leaf, host));
  if (local.length === 1 || all.length === 1) {
    const editor = (local[0] || all[0]).view.editor;
    const old = editor.getValue();
    const result = patch(old);
    if (result.count !== 1) throw blocked();
    if (!dryRun) applyEditorChange(editor, old, result.next);
    return result.source;
  }
  if (all.length > 1) throw new Error('This note is open in multiple editors. Edit the divider in the pane you want to use.');
  if (dryRun) {
    const read = app.vault.read || app.vault.cachedRead;
    if (!read) throw new Error('Open the original note in Obsidian before creating a column note.');
    const result = patch(await read.call(app.vault, file));
    if (result.count !== 1) throw blocked();
    return result.source;
  }
  let updated;
  await app.vault.process(file, (old) => {
    const result = patch(old);
    if (result.count !== 1) throw blocked();
    updated = result.source;
    return result.next;
  });
  return updated;
}

function saveText(app, host, path, source, index, values) {
  return savePatch(app, host, path, (raw) => replaceDivider(raw, source, index, values));
}

function getColumnFile(vault, path) {
  const file = path && vault.getAbstractFileByPath(path);
  return file?.extension === 'md' ? file : null;
}

async function createColumnFile(app, ownerPath, index, markdown) {
  const owner = ownerPath && app.vault.getAbstractFileByPath(ownerPath);
  if (!owner || !['md', 'canvas'].includes(owner.extension)) throw new Error('Open the original note or Canvas before creating a column note.');
  const parent = owner.path.includes('/') ? owner.path.slice(0, owner.path.lastIndexOf('/') + 1) : '';
  const name = (owner.basename || owner.path.slice(parent.length).replace(/\.[^.]+$/, '')) + ' - Column ' + (index + 1);
  for (let suffix = 1; suffix <= 1000; suffix++) {
    const path = parent + name + (suffix === 1 ? '' : ' ' + suffix) + '.md';
    if (app.vault.getAbstractFileByPath(path)) continue;
    return app.vault.create(path, markdown);
  }
  throw new Error('Could not choose an unused column note name.');
}

async function openColumnFile(app, file) {
  const leaf = app.workspace.getLeaf('tab');
  await leaf.openFile(file, { active: true, state: { mode: 'source' } });
  app.workspace.setActiveLeaf(leaf, { focus: true });
}

// Retain a small, explicit allowlist of clipboard formatting without inserting clipboard DOM.
function formattedPaste(field, event) {
  const clip = event.clipboardData;
  const plain = clip?.getData('text/plain') || '';
  const html = clip?.getData('text/html') || '';
  if (!html || html.length > 200000 || event.defaultPrevented) return;
  // Source-mode Markdown (including code and plugin markup) must retain its exact clipboard text.
  if (/(?:^|\n) {0,3}(?:\x60{3,}|~{3,}|<!--)|<span\b|==[^=\n]+==|\[\[|\$[^$\n]+\$|(?:^|\n)\s*(?:[-*+]|\d+[.)])\s+\S|(?:^|\n)\s*#{1,6}\s|(?:\*\*|__|~~)\S/.test(plain)) return;
  const fragment = field.ownerDocument.createElement('template');
  if (!fragment.content || typeof field.setRangeText !== 'function') return;
  fragment.innerHTML = html;
  const root = fragment.content;
  if (root.querySelector('pre, table, img, svg, math, .cm-line, [data-language], .internal-embed, .math')) return;
  const escape = (s) => s.replace(/[&<>]/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;'}[c]));
  const tags = new Map([['B','strong'],['STRONG','strong'],['I','em'],['EM','em'],['U','u'],['S','s'],['STRIKE','s'],['DEL','s'],['MARK','mark'],['CODE','code'],['SUB','sub'],['SUP','sup']]);
  const color = /^(?:#[0-9a-f]{3,8}|[a-z]{1,30}|(?:rgba?|hsla?)\([\d.% ,/+-]+\))$/i;
  const decoration = /^(?:none|underline|line-through|overline)(?: (?:underline|line-through|overline))*$/i;
  const properties = [['color',color],['background-color',color],['font-size',/^\d+(?:\.\d+)?(?:px|pt|em|rem|%)$/i],['font-weight',/^(?:normal|bold|bolder|lighter|[1-9]00)$/i],['font-style',/^(?:normal|italic|oblique)$/i],['text-decoration',decoration],['text-decoration-line',decoration]];
  let rich = false, unsupported = false;
  function walk(n, depth = 0) {
    if (depth > 48) { unsupported = true; return ''; }
    if (n.nodeType === 3) return escape(n.data.replace(/[\r\n]/g, ' '));
    if (n.nodeType !== 1) return '';
    const tag = n.tagName;
    if (['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','META','LINK','HEAD'].includes(tag)) return '';
    if (!tags.has(tag) && !/^(SPAN|BR|P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|A|BODY|HTML)$/.test(tag)) { unsupported = true; return ''; }
    if (tag === 'BR') return '\n';
    if (tag === 'UL' || tag === 'OL') {
      rich = true;
      return '\n\n' + Array.from(n.children).map((li,i) => (tag === 'UL' ? '- ' : ((Number(n.getAttribute('start')) || 1) + i) + '. ')
        + walk(li, depth + 1).trim().replace(/\n/g, '\n    ')).join('\n') + '\n\n';
    }
    let inner = Array.from(n.childNodes, c => walk(c, depth + 1)).join('');
    if (!inner.trim()) return inner;
    if (tag === 'A') {
      const href = n.getAttribute('href') || '';
      if (/^(?:https?:\/\/|mailto:)[^\u0000-\u0020<>"\x27]+$/i.test(href)) { rich = true; inner = '<a href="' + escape(href) + '">' + inner + '</a>'; }
      else { unsupported = true; }
    }
    const css = properties.map(([key, pattern]) => [key, n.style?.getPropertyValue(key).trim() || '', pattern])
      .filter(([, value, pattern]) => value && pattern.test(value)).map(([key, value]) => key + ': ' + value + ';').join(' ');
    const inline = tags.get(tag);
    if (inline) { rich = true; inner = '<' + inline + '>' + inner + '</' + inline + '>'; }
    if (css && !inner.includes('\n')) { rich = true; inner = '<span data-inkwell="1" style="' + css + '">' + inner + '</span>'; }
    if (/^H[1-6]$/.test(tag)) { rich = true; return '\n\n' + '#'.repeat(Number(tag[1])) + ' ' + inner.trim() + '\n\n'; }
    if (tag === 'BLOCKQUOTE') { rich = true; return '\n\n' + inner.trim().split('\n').map(s => '> ' + s).join('\n') + '\n\n'; }
    if (tag === 'P' || tag === 'DIV') return '\n\n' + inner.trim() + '\n\n';
    return inner;
  }
  const value = Array.from(root.childNodes, n => walk(n)).join('').replace(/\n{3,}/g, '\n\n').trim();
  if (!rich || !value || unsupported) return;
  event.preventDefault();
  field.setRangeText(value, field.selectionStart, field.selectionEnd, 'end');
  const Event = field.ownerDocument.defaultView?.Event;
  if (Event) field.dispatchEvent(new Event('input', {bubbles:true}));
}

function attachTextEditor(column, index, state, render, save, openNote, saveMarkdown) {
  const controls = add(column, 'div', 'note-divider-controls');
  keepRendered(controls);
  const toggle = button(controls, 'Edit text');
  const openButton = button(controls, 'Open as note');
  openButton.title = 'Create or open a real Markdown note for this column. Your original column stays as a fallback.';
  const status = add(controls, 'div', 'note-divider-status');
  status.setAttribute('role', 'status');
  const markdown = button(controls, 'Edit Markdown');
  markdown.title = 'Edit the whole cell, including graphs and other fenced blocks.';
  const sync = () => { toggle.hidden = markdown.hidden = !!linkedColumn(splitColumns(state.source)[index]).path; };
  sync();
  openButton.addEventListener('click', async () => {
    if (state.editing || state.saving) return;
    state.saving = openButton.disabled = true;
    status.textContent = '';
    try { await openNote(index); sync(); }
    catch (error) { status.textContent = error.message || 'Could not open a column note.'; }
    finally { state.saving = openButton.disabled = false; }
  });
  toggle.setAttribute('aria-label', 'Edit text in ' + (column.getAttribute?.('aria-label') || ('column ' + (index + 1))));
  toggle.setAttribute('aria-expanded', 'false');
  markdown.setAttribute('aria-expanded', 'false');
  let editor;
  const startEdit = (full) => {
    if (editor || state.editing || state.saving) return;
    state.editing = true;
    toggle.hidden = markdown.hidden = true;
    const opener = full ? markdown : toggle;
    opener.setAttribute('aria-expanded', 'true');
    editor = add(controls, 'div', 'note-divider-editor');
    const original = splitColumns(state.source)[index];
    let prose = full ? [{text: original}] : proseParts(original).filter((part) => !part.code && part.text.trim());
    if (!prose.length) prose = [{ text: '' }];
    const inputs = prose.map(({text}, i) => {
      const field = add(editor, 'textarea', 'note-divider-field');
      field.value = proseValue(text);
      field.addEventListener('paste', event => formattedPaste(field, event));
      field.rows = Math.min(8, Math.max(2, field.value.split('\n').length + 1));
      field.setAttribute('aria-label', full ? 'Cell Markdown' : 'Text section ' + (i + 1));
      field.placeholder = full ? 'Paste Markdown, including fenced blocks' : 'Add text above the graph';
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
      sync();
      opener.setAttribute('aria-expanded', 'false');
    };
    cancel.addEventListener('click', close);
    commit.addEventListener('click', async () => {
      if (commit.disabled) return;
      commit.disabled = cancel.disabled = true;
      status.textContent = '';
      try {
        state.source = full ? await saveMarkdown(index, inputs[0].value)
          : await save(index, inputs.map((field) => field.value));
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
  };
  toggle.addEventListener('click', () => startEdit(false));
  markdown.addEventListener('click', () => startEdit(true));
}

const maxColumns = 6;
const maxRows = 6;
const gridPattern = /^ {0,3}<!-- note-divider-grid: ([0-9]+)x([0-9]+) -->[ \t]*$/;

function validGrid(columns, rows) {
  return Number.isInteger(columns) && columns >= 2 && columns <= maxColumns
    && Number.isInteger(rows) && rows >= 1 && rows <= maxRows;
}

function evenWidths(count) {
  const quotient = Math.floor(100 / count);
  return Array.from({ length: count }, (_, i) => quotient + (i < 100 % count ? 1 : 0));
}

function validWidths(values, count) {
  return Array.isArray(values) && values.length === count
    && values.every(value => Number.isInteger(value) && value >= (count === 2 ? 15 : 8))
    && values.reduce((sum, value) => sum + value, 0) === 100;
}

/** Keep the ordinary split delimiter; width metadata is optional and nonrendered. */
function readMultiColumns(source) {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex(line => line.trim());
  const gridMatch = gridPattern.exec(lines[first] ?? '');
  const gridLine = gridMatch ? lines.splice(first, 1)[0] : '';
  const rows = gridMatch ? Number(gridMatch[2]) : 1;
  const declaredColumns = gridMatch ? Number(gridMatch[1]) : null;
  if (gridMatch && !validGrid(declaredColumns, rows)) {
    throw new Error('Use 2–6 columns and 1–6 rows.');
  }
  const dividers = [];
  let open = null;
  for (const [i, line] of lines.entries()) {
    if (open) { if (fenceEnd(line, open)) open = null; continue; }
    const fence = fenceStart(line);
    if (fence) { open = fence[1]; continue; }
    if (/^ {0,3}<!-- split -->[ \t]*$/.test(line)) dividers.push(i);
  }
  if (!dividers.length) throw new Error('Put <!-- split --> on its own line between columns.');
  const count = declaredColumns ?? dividers.length + 1;
  if (!gridMatch && count > maxColumns) throw new Error('Use between 2 and ' + maxColumns + ' columns.');
  if (gridMatch && dividers.length + 1 !== count * rows) {
    throw new Error('This grid needs ' + (count * rows) + ' cells. Put <!-- split --> between cells.');
  }
  let widths = evenWidths(count);
  const afterFirst = lines[dividers[0] + 1] ?? '';
  const widthComment = /^ {0,3}<!-- note-divider-width(s)?: ([0-9, ]+) -->[ \t]*$/.exec(afterFirst);
  if (widthComment) {
    const numbers = widthComment[2].split(',').map(s => Number(s.trim()));
    const values = widthComment[1] ? numbers : [numbers[0], 100 - numbers[0]];
    if (!validWidths(values, count)) throw new Error('Column widths must add up to 100%; use the divider handles to set them.');
    widths = values;
  }
  let start = 0;
  const parts = [...dividers, lines.length].map((end,index) => {
    const value = lines.slice(start, end).join('\n');
    start = end + (index === 0 && widthComment ? 2 : 1);
    return value;
  });
  if (parts.some(part => !part.trim())) throw new Error('Add Markdown on both sides of each split line.');
  return { parts, columns: count, rows, gridLine, gridIndex: first,
    delimiters: dividers.map(i => lines[i]), widths, widthComment: widthComment ? afterFirst : '' };
}

function writeMultiColumns(model, changedWidths) {
  const { parts, delimiters } = model;
  let widthLine = model.widthComment;
  if (changedWidths) {
    if (!validWidths(changedWidths, model.columns)) throw new Error('Invalid column widths.');
    const defaults = evenWidths(model.columns);
    widthLine = changedWidths.every((value, i) => value === defaults[i]) ? ''
      : changedWidths.length === 2 ? '<!-- note-divider-width: ' + changedWidths[0] + ' -->'
      : '<!-- note-divider-widths: ' + changedWidths.join(',') + ' -->';
  }
  const result = [parts[0]];
  for (let i = 1; i < parts.length; i++) {
    result.push(delimiters[i - 1] ?? marker);
    if (i === 1 && widthLine) result.push(widthLine);
    result.push(parts[i]);
  }
  const source = result.join('\n');
  if (!model.gridLine) return source;
  const lines = source.split('\n');
  // Keep the directive before the first cell even if editing removed its initial whitespace.
  const first = lines.findIndex(line => line.trim());
  lines.splice(Math.min(model.gridIndex, first), 0, model.gridLine);
  return lines.join('\n');
}

function wrapColumnList(parts, columns = parts?.length, rows = 1) {
  if (!validGrid(columns, rows) || !Array.isArray(parts) || parts.length !== columns * rows
    || parts.some(part => typeof part !== 'string' || !part.trim())) throw new Error('Choose 2–6 columns and 1–6 rows, with content in every cell.');
  const ranges = parts.join('\n').match(/^ {0,3}~{3,}/gm) || [];
  const bars = '~'.repeat(Math.max(3, ...ranges.map(f => f.trim().length + 1)));
  const grid = rows > 1 ? '<!-- note-divider-grid: ' + columns + 'x' + rows + ' -->\n' : '';
  return bars + language + '\n' + grid + parts.join('\n\n' + marker + '\n\n') + '\n' + bars;
}

class DividerCountModal extends Modal {
  constructor(app, apply) { super(app); this.apply = apply; }
  onOpen() {
    this.setTitle('Choose a divider layout');
    const form = add(this.contentEl, 'form', 'note-divider-count-form');
    const pick = (name, min, max) => {
      const label = add(form, 'label', 'note-divider-count-label');
      label.textContent = name;
      const select = add(label, 'select', 'note-divider-count-select');
      for (let count = min; count <= max; count++) {
        const option = add(select, 'option', '');
        option.value = option.textContent = String(count);
      }
      return select;
    };
    const columns = pick('Columns', 2, maxColumns);
    const rows = pick('Rows', 1, maxRows);
    const summary = add(form, 'div', 'note-divider-layout-summary');
    summary.setAttribute('aria-live', 'polite');
    const update = () => { summary.textContent = Number(columns.value) * Number(rows.value) + ' cells'; };
    update();
    const actions = add(form, 'div', 'note-divider-edit-actions');
    const insert = button(actions, 'Insert divider');
    insert.type = 'submit';
    insert.classList.add('mod-cta');
    button(actions, 'Cancel').addEventListener('click', () => this.close());
    // Enter confirms the selected number; arrows still change the selection.
    for (const select of [columns, rows]) {
      select.addEventListener('change', update);
      select.addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        form.requestSubmit(insert);
      });
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const width = Number(columns.value), height = Number(rows.value);
      if (!validGrid(width, height)) return;
      try { this.apply(width, height); }
      catch (error) { new Notice(error.message || 'Could not insert the divider.'); }
      this.close();
    });
    columns.focus();
  }
  onClose() { this.contentEl.replaceChildren(); }
}

/** Capture the exact editor/range before a modal can alter its focus or selection. */
function insertDividerWithPicker(app, editor, owner) {
  const original = editor.getValue();
  const selected = editor.getSelection();
  const from = {...editor.getCursor('from')}, to = {...editor.getCursor('to')};
  const snapshot = owner?.file;
  const lead = from.ch || (from.line > 0 && editor.getLine(from.line - 1).trim()) ? '\n\n' : '';
  const tail = editor.getLine(to.line).slice(to.ch).trim() ? '\n\n' : '\n';
  const expectedCm = editor.cm;
  new DividerCountModal(app, (count, rows = 1) => {
    if (editor.getValue() !== original || (snapshot && owner.file !== snapshot)
      || (expectedCm && (!expectedCm.dom.isConnected || expectedCm !== editor.cm))) {
      throw new Error('The editor changed. Open the divider command again.');
    }
    const headings = rows > 1 ? Array.from({ length: count * rows }, (_, i) => gridCellName(i, count))
      : count === 2 ? ['Left column','Right column'] : Array.from({ length: count }, (_, i) => 'Column ' + (i + 1));
    if (selected.trim()) headings[0] = selected;
    editor.replaceRange(lead + wrapColumnList(headings, count, rows) + tail, from, to, 'note-divider');
    editor.focus?.();
  }).open();
}

function gridCellName(index, columns) {
  return 'Row ' + (Math.floor(index / columns) + 1) + ', column ' + (index % columns + 1);
}

/** Resize adjacent pairs without moving the remaining columns. All sizes sum to 100. */
function installColumnSplitters(layout, columns, current, save, onError = () => {}, rows = 1) {
  const count = columns.length;
  const min = count === 2 ? 15 : 8;
  let saved = validWidths(current, count) ? [...current] : evenWidths(count);
  let widths = [...saved], active = null, saving = false;
  const doc = layout.ownerDocument;
  const bars = [];
  const paint = () => {
    layout.style.setProperty('--note-divider-columns',
      widths.map(value => 'minmax(0, ' + value + 'fr)').join(' .9rem '));
    bars.forEach((bar, i) => {
      bar.setAttribute('aria-valuemin', String(min));
      bar.setAttribute('aria-valuemax', String(widths[i] + widths[i + 1] - min));
      bar.setAttribute('aria-valuenow', String(widths[i]));
      bar.setAttribute('aria-valuetext', widths[i] + '% for column ' + (i + 1) + ', ' + widths[i + 1] + '% for column ' + (i + 2));
    });
  };
  const setPair = (index, requested) => {
    const total = widths[index] + widths[index + 1];
    widths[index] = Math.min(total - min, Math.max(min, Math.round(requested)));
    widths[index + 1] = total - widths[index];
    paint();
  };
  const finish = async () => {
    if (saving || saved.every((value, i) => value === widths[i])) return;
    const next = [...widths];
    saving = true;
    try { await save(next); saved = next; }
    catch (error) { widths = [...saved]; paint(); onError(error); }
    finally { saving = false; }
  };
  const stop = event => { event.preventDefault(); event.stopPropagation(); };
  const rtl = () => doc.defaultView?.getComputedStyle(layout).direction === 'rtl';
  layout.classList.add('note-divider-resizable');
  layout.style.setProperty('--note-divider-minimum', Math.max(390, count * 138) + 'px');
  for (let i = 0; i < count - 1; i++) {
    const bar = doc.createElement('div');
    bars.push(bar);
    bar.className = 'note-divider-splitter';
    bar.tabIndex = 0;
    bar.setAttribute('role', 'separator');
    bar.setAttribute('aria-label', 'Resize columns ' + (i + 1) + ' and ' + (i + 2));
    bar.setAttribute('aria-orientation', 'vertical');
    bar.title = 'Drag to resize adjacent columns. Double-click to even them out.';
    if (rows > 1) {
      bar.style.gridColumn = String(i * 2 + 2);
      bar.style.gridRow = '1 / span ' + rows;
    }
    layout.insertBefore(bar, columns[i + 1]);
    bar.addEventListener('pointerdown', event => {
      if (event.button !== 0 || active || saving) return;
      const track = layout.getBoundingClientRect().width - bars.reduce((sum, grip) => sum + grip.getBoundingClientRect().width, 0);
      if (track <= 0) return;
      stop(event);
      active = { id: event.pointerId, index: i, x: event.clientX, width: widths[i], track, rtl: rtl() };
      bar.focus({ preventScroll: true });
      bar.setPointerCapture(event.pointerId);
      layout.classList.add('note-divider-resizing');
    });
    bar.addEventListener('pointermove', event => {
      if (active?.id !== event.pointerId || active.index !== i) return;
      stop(event);
      setPair(i, active.width + (event.clientX - active.x) / active.track * 100 * (active.rtl ? -1 : 1));
    });
    const endDrag = (event, cancelled) => {
      if (active?.id !== event.pointerId || active.index !== i) return;
      active = null;
      stop(event);
      layout.classList.remove('note-divider-resizing');
      if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
      if (cancelled) { widths = [...saved]; paint(); }
      else void finish();
    };
    bar.addEventListener('pointerup', event => endDrag(event, false));
    bar.addEventListener('pointercancel', event => endDrag(event, true));
    bar.addEventListener('lostpointercapture', event => endDrag(event, true));
    bar.addEventListener('keydown', event => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      stop(event);
      if (saving || active) return;
      const step = (event.shiftKey ? 10 : 2) * (rtl() ? -1 : 1);
      setPair(i, event.key === 'Home' ? min : event.key === 'End' ? widths[i] + widths[i + 1] - min
        : widths[i] + (event.key === 'ArrowRight' ? step : -step));
      void finish();
    });
    for (const type of ['mousedown','click','touchstart']) bar.addEventListener(type, event => event.stopPropagation());
    bar.addEventListener('dblclick', event => {
      stop(event);
      if (saving || active) return;
      setPair(i, (widths[i] + widths[i + 1]) / 2);
      void finish();
    });
  }
  paint();
}

class NoteDivider extends Plugin {
  onload() {
    const renderColumns = async (source, host, ctx) => {
      let block;
      try { block = readColumns(source); }
      catch (error) {
        add(host, 'p', 'note-separator-error').textContent = 'Note Divider: ' + error.message;
        return;
      }
      const frame = add(host, 'div', 'note-separator');
      const layout = add(frame, 'div', 'note-separator-grid');
      const component = new MarkdownRenderChild(frame);
      ctx.addChild(component);
      const isGrid = block.rows > 1;
      if (isGrid) layout.classList.add('note-divider-multi-row');
      const names = isGrid ? block.parts.map((_, i) => gridCellName(i, block.columns))
        : block.parts.length === 2 ? ['Left column', 'Right column'] : block.parts.map((_, i) => 'Column ' + (i + 1));
      const columns = names.map((name, i) => {
        const el = add(layout, 'section', 'note-separator-column');
        el.setAttribute('aria-label', name);
        if (isGrid) {
          const col = i % block.columns;
          el.style.gridRow = String(Math.floor(i / block.columns) + 1);
          el.style.gridColumn = String(col * 2 + 1);
          if (i >= block.columns) el.classList.add('note-divider-not-first-row');
          if (col === 0) el.classList.add('note-divider-first-column');
          if (col === block.columns - 1) el.classList.add('note-divider-last-column');
        }
        return el;
      });
      const state = { source, editing: false, saving: false };
      const ownerPath = () => dividerSourcePath(this.app, host, ctx.sourcePath);
      const layers = columns.map((column) => ({ host: add(column, 'div', 'note-divider-content'), child: null }));
      const render = async (index) => {
        const layer = layers[index];
        const target = linkedColumn(splitColumns(state.source)[index]);
        let markdown = target.markdown;
        let path = ownerPath() || ctx.sourcePath || '';
        linkedPreviewOwners.delete(layer.host);
        let message;
        if (target.path) {
          const file = getColumnFile(this.app.vault, target.path);
          let cycle = target.path === path;
          let depth = 0;
          for (let parent = frame.parentElement; parent; parent = parent.parentElement) {
            if (parent.dataset?.noteDividerSource) {
              depth++;
              if (parent.dataset.noteDividerSource === target.path) cycle = true;
            }
          }
          if (file && !cycle && depth < 12) {
            markdown = await this.app.vault.cachedRead(file);
            path = file.path;
            linkedPreviewOwners.set(layer.host, file.path);
          } else message = cycle || depth >= 12
            ? 'Recursive column-note preview stopped. Showing the saved inline fallback.'
            : 'Column note missing. Showing the saved inline fallback.';
        }
        if (layer.child) component.removeChild(layer.child);
        layer.host.replaceChildren();
        if (layer.host.dataset) layer.host.dataset.noteDividerSource = path;
        if (message) add(layer.host, 'p', 'note-divider-status').textContent = message;
        const child = new MarkdownRenderChild(layer.host);
        layer.child = child;
        component.addChild(child);
        await MarkdownRenderer.render(this.app, markdown, layer.host, path, child);
      };
      const save = (index, values) => saveText(this.app, host, ownerPath(), state.source, index, values);
      const saveMarkdown = (index, value) => savePatch(this.app, host, ownerPath(),
        raw => replaceCellMarkdown(raw, state.source, index, value));
      const open = async (index) => {
        const target = linkedColumn(splitColumns(state.source)[index]);
        let file = getColumnFile(this.app.vault, target.path);
        if (!file) {
          if (target.path) throw new Error('Could not find ' + target.path + '. Move the note back or update the link in divider source.');
          const path = ownerPath();
          if (!path) throw new Error('Open the original note or Canvas before creating a column note.');
          // Preflight the exact original block before making a new file. Revalidate on save.
          await savePatch(this.app, host, path, raw => replaceBlock(raw, state.source, actual => actual), true);
          if (ownerPath() !== path) throw new Error('This divider moved. Reopen it before creating a column note.');
          file = await createColumnFile(this.app, path, index, target.markdown);
          try {
            if (ownerPath() !== path) throw new Error('This divider moved before it could be linked.');
            state.source = await savePatch(this.app, host, path,
              (raw) => replaceColumnFile(raw, state.source, index, file.path));
          } catch (error) {
            throw new Error('Created ' + file.path + ' but could not link it. The original column is intact. ' + error.message);
          }
          if (frame.isConnected) void render(index).catch(console.error);
        }
        await openColumnFile(this.app, file);
      };
      columns.forEach((column, index) => attachTextEditor(column, index, state, render, save, open, saveMarkdown));
      if (typeof layout.insertBefore === 'function') {
        installColumnSplitters(layout, columns.slice(0, block.columns), block.widths, async (ratio) => {
          if (state.editing || state.saving) throw new Error('Finish editing the column before resizing.');
          state.saving = true;
          try { state.source = await savePatch(this.app, host, ownerPath(), (raw) => replaceWidth(raw, state.source, ratio)); }
          finally { state.saving = false; }
        }, (error) => new Notice(error.message), block.rows);
      }
      if (typeof component.registerEvent === 'function' && typeof this.app.vault?.on === 'function') {
        const refresh = (...paths) => {
          if (!frame.isConnected) return;
          splitColumns(state.source).forEach((part, index) => {
            if (paths.includes(linkedColumn(part).path)) void render(index).catch(console.error);
          });
        };
        component.registerEvent(this.app.vault.on('modify', (file) => refresh(file.path)));
        component.registerEvent(this.app.vault.on('delete', (file) => refresh(file.path)));
        component.registerEvent(this.app.vault.on('rename', (file, oldPath) => refresh(oldPath, file.path)));
      }
      try {
        await Promise.all(columns.map((_column, index) => render(index)));
      } catch (error) {
        console.error('Note Divider could not render its Markdown', error);
        add(frame, 'p', 'note-separator-error').textContent = 'Note Divider could not render this block.';
      }
    };
    this.registerMarkdownCodeBlockProcessor(language, renderColumns);
    this.registerMarkdownCodeBlockProcessor(legacyLanguage, renderColumns);

    this.addCommand({
      id: 'insert-two-columns',
      name: 'Insert divider',
      editorCallback: (editor, owner) => insertDividerWithPicker(this.app, editor, owner),
    });
  }
}

module.exports = NoteDivider;
module.exports.splitColumns = splitColumns;
module.exports.wrapColumns = wrapColumns;
module.exports.replaceDivider = replaceDivider;
module.exports.saveText = saveText;
module.exports.dividerSourcePath = dividerSourcePath;

module.exports.replaceWidth = replaceWidth;
module.exports.replaceColumnFile = replaceColumnFile;
module.exports.linkedColumn = linkedColumn;
module.exports.createColumnFile = createColumnFile;
module.exports.openColumnFile = openColumnFile;

module.exports.readMultiColumns = readMultiColumns;
module.exports.wrapColumnList = wrapColumnList;
module.exports.DividerCountModal = DividerCountModal;

module.exports.replaceCellMarkdown = replaceCellMarkdown;
