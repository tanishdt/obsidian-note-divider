'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const calls = [];
const original = Module._load;
class Plugin {
  registerMarkdownCodeBlockProcessor(name, fn) { (this.processors ??= new Map()).set(name, fn); }
  addCommand(command) { this.command = command; }
}
class MarkdownRenderChild { constructor(el) { this.containerEl = el; } addChild() {} removeChild() {} }
const MarkdownRenderer = { render: async (...args) => calls.push(args) };
Module._load = (name, ...args) => name === 'obsidian'
  ? { Plugin, MarkdownRenderChild, MarkdownRenderer } : original(name, ...args);
const NoteDivider = require('../main.js');
Module._load = original;
const { splitColumns, wrapColumns } = NoteDivider;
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
  assert(wrapped.startsWith('~~~~~note-divider\n'));
  assert.deepEqual(splitColumns(wrapped.split('\n').slice(1,-1).join('\n')).map((s) => s.trim()), [left, 'Right']);
});
test('registered processor renders both columns through Obsidian with Canvas context', async () => {
  const el = () => ({ ownerDocument: {createElement: el}, children: [], attrs: {}, addEventListener(){}, replaceChildren(){ this.children.length=0; },
    appendChild(n) {this.children.push(n);}, setAttribute(k,v) {this.attrs[k]=v;} });
  const plugin = new NoteDivider();
  plugin.app = {};
  plugin.onload();
  assert.deepEqual([...plugin.processors.keys()], ['note-divider','note-separator']);
  const process = plugin.processors.get('note-divider');
  const host = el(), managed = [];
  await process('left\n' + split + '\nright', host, {sourcePath:'Study.canvas',addChild(c){managed.push(c);}});
  const columns = host.children[0].children[0].children;
  assert.equal(columns.length, 2);
  assert.equal(columns[0].attrs['aria-label'], 'Left column');
  assert.equal(columns[1].attrs['aria-label'], 'Right column');
  assert.deepEqual(calls.map(([,source,el,path])=>[source,el,path]), [['left',columns[0].children[0],'Study.canvas'],['right',columns[1].children[0],'Study.canvas']]);
  assert.equal(managed.length, 1);
  assert(calls.every((args) => args[4] instanceof MarkdownRenderChild));
  const oldHost = el();
  await plugin.processors.get('note-separator')('old left\n' + split + '\nold right', oldHost, {sourcePath:'Study.canvas', addChild(){}});
  assert.deepEqual(calls.slice(-2).map(([, source]) => source), ['old left', 'old right']);
  const invalid = el();
  await process('no marker', invalid, {addChild(){}});
  assert.match(invalid.children[0].textContent,/split/);
});
test('the insert command preserves selected Markdown in the left column', () => {
  const plugin=new NoteDivider(); plugin.onload();
  let text;
  plugin.command.editorCallback({
    getSelection:()=> '## Selected', getCursor:()=>({line:0,ch:0}), getLine:()=> '## Selected',
    replaceSelection:(s)=>{text=s;}
  });
  assert.match(text,/^~~~note-divider\n## Selected/);
  assert(text.includes(split));
});

test('edits prose only and retains the previous divider tag, marker, and graph bytes', () => {
  const graph = ['```sketchgraph','{"id":"g","items":[]}', '```'].join('\n');
  const source = '\n# Old\n\n'+graph+'\n\nAfter\n\n'+split+'\n\n# Right\n';
  const note = 'Intro\r\n~~~note-separator\r\n'+source.replaceAll('\n','\r\n')+'\r\n~~~\r\nend';
  const result=NoteDivider.replaceDivider(note,source,0,['# New','After']);
  assert.equal(result.count,1);
  assert.equal(result.next,note.replace('# Old','# New'));
  assert.equal(NoteDivider.replaceDivider(note,source,0,['# Old','After']).next,note);
  assert.equal(NoteDivider.replaceDivider(note,source.replace('# Old','# Changed'),0,['x','y']).count,0);
  assert.equal(NoteDivider.replaceDivider(note+'\n'+note,source,0,['x','y']).count,2);
  assert.throws(()=> NoteDivider.replaceDivider(note,source,0,['```fake','y']), /prose only/);
  assert.throws(()=> NoteDivider.replaceDivider(note,source,1,['']), /each column/);
});
test('graph-only columns can gain prose without changing the graph', () => {
  const graph = ['```sketchgraph','{"id":"g"}','```'].join('\n');
  const source = graph+'\n\n'+split+'\n\nright';
  const result=NoteDivider.replaceDivider('~~~note-divider\n'+source+'\n~~~',source,0,['Notes']);
  assert.equal(result.source,'Notes\n\n'+source);
});
test('save targets only the rendered Canvas card, even when two cards contain identical text', async () => {
  const source='left\n'+split+'\nright';
  const text='~~~note-divider\n'+source+'\n~~~';
  const card={contains:()=> true};
  const host={closest:()=>card};
  const makeNode=(el)=>({nodeEl:el,text,setText(v){this.text=v;}});
  const untouched=makeNode({contains:()=>false}), target=makeNode(card);
  let saves=0;
  const canvas={nodes:new Map([['a',untouched],['b',target]]),requestSave(){saves++;}};
  const file={path:'Study.canvas',extension:'canvas'};
  const app={vault:{getAbstractFileByPath:()=>file},workspace:{getLeavesOfType:()=>[{view:{file,canvas,containerEl:{contains:()=>true}}}]}};
  assert.equal(await NoteDivider.saveText(app,host,file.path,source,0,['New left']),'New left\n'+split+'\nright');
  assert.equal(untouched.text,text);
  assert.match(target.text,/New left/);
  assert.equal(saves,1);
  await assert.rejects(()=>NoteDivider.saveText(app,host,file.path,source,0,['Stale edit']),/changed/);
  assert.equal(saves,1);
});
test('open Markdown editor updates live text rather than replacing unrelated unsaved content', async () => {
  const source='left\n'+split+'\nright';
  let current='Unsaved\n~~~note-divider\n'+source+'\n~~~\nMore unsaved';
  const host={closest:()=>null};
  const file={path:'Study.md',extension:'md'};
  const editor={getValue:()=>current,offsetToPos:(i)=>i,replaceRange:(text,start,end)=>{current=current.slice(0,start)+text+current.slice(end);}};
  const app={vault:{getAbstractFileByPath:()=>file,process(){throw Error('should use live editor');}},
    workspace:{getLeavesOfType:()=>[{view:{file,getMode:()=> 'source',editor,containerEl:{contains:()=>true}}}]}};
  await NoteDivider.saveText(app,host,file.path,source,1,['New right']);
  assert.equal(current,'Unsaved\n~~~note-divider\nleft\n'+split+'\nNew right\n~~~\nMore unsaved');
});

test('Edit text keeps the two rendered columns intact and saves prose only', async () => {
  const graph=['```sketchgraph','{"id":"ui"}','```'].join('\n');
  const source='Left prose\n\n'+graph+'\n'+split+'\nRight prose';
  const el=()=>({ownerDocument:{createElement:el},children:[],handlers:new Map(),isConnected:true,
    appendChild(n){this.children.push(n);n.parent=this;}, replaceChildren(){this.children=[];},
    remove(){this.parent.children=this.parent.children.filter((n)=>n!==this);},setAttribute(){},
    focus(){this.focused=true;},closest(){return null;},
    addEventListener(t,fn){const list=this.handlers.get(t)||[];list.push(fn);this.handlers.set(t,list);},
    async fire(t){for(const fn of this.handlers.get(t)||[]) await fn({stopPropagation(){}});}
  });
  const file={path:'Study.md',extension:'md'};
  let raw='~~~note-divider\n'+source+'\n~~~';
  let writes=0;
  const plugin=new NoteDivider();
  plugin.app={workspace:{getLeavesOfType:()=>[]},vault:{getAbstractFileByPath:()=>file,
    async process(_file,change){const next=change(raw);if(next!==raw)writes++;raw=next;}
  }};
  plugin.onload();
  const host=el();
  await plugin.processors.get('note-divider')(source,host,{sourcePath:file.path,addChild(){}});
  const [left,right]=host.children[0].children[0].children;
  const [content,controls]=left.children;
  assert.equal(right.children.length,2);
  await controls.children[0].fire('click');
  let [input,actions]=controls.children[1].children;
  assert.equal(input.value,'Left prose');
  assert.equal(input.focused,true);
  assert.equal(left.children[0],content);
  input.value='Discard this edit';
  await actions.children[1].fire('click');
  assert.equal(writes,0);
  await controls.children[0].fire('click');
  [input,actions]=controls.children[1].children;
  input.value='New left prose';
  await actions.children[0].fire('click');
  assert.equal(writes,1);
  assert.equal(raw,'~~~note-divider\n'+source.replace('Left prose','New left prose')+'\n~~~');
  assert.equal(left.children[0],content);
  assert.equal(controls.children[0].hidden,false);
});
