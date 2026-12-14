'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const calls = [];
const original = Module._load;
class Plugin {
  registerMarkdownCodeBlockProcessor(name, fn) { this.process = fn; this.lang = name; }
  addCommand(command) { this.command = command; }
}
class MarkdownRenderChild { constructor(el) { this.containerEl = el; } }
const MarkdownRenderer = { render: async (...args) => calls.push(args) };
Module._load = (name, ...args) => name === 'obsidian'
  ? { Plugin, MarkdownRenderChild, MarkdownRenderer } : original(name, ...args);
const NoteSeparator = require('../main.js');
Module._load = original;
const { splitColumns, wrapColumns } = NoteSeparator;
const split = '<!-- split -->';

test('keeps ordinary Markdown and nested sketch fences', () => {
  const left = '## Left\r\n\r\n' + '```sketchgraph\r\n{"items":[]}\r\n```';
  assert.deepEqual(splitColumns(left + '\r\n' + split + '\r\n## Right'), [left.replaceAll('\r', ''), '## Right']);
});
test('only recognizes the delimiter outside literal code', () => {
  const left = '```txt\n' + split + '\n```\n    ' + split;
  assert.deepEqual(splitColumns(left + '\n' + split + '\nright'), [left, 'right']);
  assert.throws(() => splitColumns('```txt\n' + split), /between/);
  assert.throws(() => splitColumns('left\n' + split + '\n' + split + '\nright'), /just one/);
  assert.throws(() => splitColumns('left\n' + split + '\n  '), /both sides/);
});
test('generated outer fence is longer than a nested tilde fence', () => {
  const left = '~~~~python\npass\n~~~~';
  const wrapped = wrapColumns(left, 'Right');
  assert(wrapped.startsWith('~~~~~note-separator\n'));
  assert.deepEqual(splitColumns(wrapped.split('\n').slice(1,-1).join('\n')).map((s) => s.trim()), [left, 'Right']);
});
test('registered processor renders both columns through Obsidian with Canvas context', async () => {
  const el = () => ({ ownerDocument: {createElement: el}, children: [], attrs: {},
    appendChild(n) {this.children.push(n);}, setAttribute(k,v) {this.attrs[k]=v;} });
  const plugin = new NoteSeparator();
  plugin.app = {};
  plugin.onload();
  assert.equal(plugin.lang,'note-separator');
  const host = el(), managed = [];
  await plugin.process('left\n' + split + '\nright', host, {sourcePath:'Study.canvas',addChild(c){managed.push(c);}});
  const columns = host.children[0].children[0].children;
  assert.equal(columns.length, 2);
  assert.equal(columns[0].attrs['aria-label'], 'Left column');
  assert.equal(columns[1].attrs['aria-label'], 'Right column');
  assert.deepEqual(calls.map(([,source,el,path])=>[source,el,path]), [['left',columns[0],'Study.canvas'],['right',columns[1],'Study.canvas']]);
  assert(calls.every((args) => args[4] === managed[0]));
  const invalid = el();
  await plugin.process('no marker', invalid, {addChild(){}});
  assert.match(invalid.children[0].textContent,/split/);
});
test('the insert command preserves selected Markdown in the left column', () => {
  const plugin=new NoteSeparator(); plugin.onload();
  let text;
  plugin.command.editorCallback({
    getSelection:()=> '## Selected', getCursor:()=>({line:0,ch:0}), getLine:()=> '## Selected',
    replaceSelection:(s)=>{text=s;}
  });
  assert.match(text,/^~~~note-separator\n## Selected/);
  assert(text.includes(split));
});
