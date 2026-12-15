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
let activeModal;
class Modal { constructor(app) { this.app = app; } open() { activeModal = this; } }
const MarkdownRenderer = { render: async (...args) => calls.push(args) };
Module._load = (name, ...args) => name === 'obsidian'
  ? { Plugin, MarkdownRenderChild, MarkdownRenderer, Modal } : original(name, ...args);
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
  assert.throws(() => splitColumns('left\n' + split + '\n' + split + '\nright'), /both sides/);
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
test('the insert command offers a count and preserves selected Markdown in odd layouts', () => {
  const plugin=new NoteDivider(); plugin.onload();
  let text;
  plugin.command.editorCallback({
    getValue:()=> '## Selected',
    getSelection:()=> '## Selected', getCursor:()=>({line:0,ch:0}), getLine:()=> '## Selected',
    replaceRange:(s)=>{text=s;}
  });
  assert.equal(text, undefined);
  assert(activeModal instanceof NoteDivider.DividerCountModal);
  activeModal.apply(3);
  assert.match(text,/^~~~note-divider\n## Selected/);
  const sections = splitColumns(text.trimEnd().split('\n').slice(1,-1).join('\n'));
  assert.deepEqual(sections.map(s=>s.trim()), ['## Selected','Column 2','Column 3']);
  for (const count of [2,3,4,5,6]) {
    const parts=Array.from({length:count},(_,i)=>'Section '+i);
    const model=NoteDivider.readMultiColumns(NoteDivider.wrapColumnList(parts).split('\n').slice(1,-1).join('\n'));
    assert.deepEqual(model.parts.map(s=>s.trim()),parts);
    assert.equal(model.widths.reduce((a,b)=>a+b,0),100);
  }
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
  let [input,actions]=controls.children[4].children;
  assert.equal(input.value,'Left prose');
  assert.equal(input.focused,true);
  assert.equal(left.children[0],content);
  input.value='Discard this edit';
  await actions.children[1].fire('click');
  assert.equal(writes,0);
  await controls.children[0].fire('click');
  [input,actions]=controls.children[4].children;
  input.value='New left prose';
  await actions.children[0].fire('click');
  assert.equal(writes,1);
  assert.equal(raw,'~~~note-divider\n'+source.replace('Left prose','New left prose')+'\n~~~');
  assert.equal(left.children[0],content);
  assert.equal(controls.children[0].hidden,false);
  await controls.children[3].fire('click');
  [input,actions]=controls.children[4].children;
  const nested = NoteDivider.wrapColumns('Nested left','Nested right');
  input.value='Full Markdown\n\n'+graph+'\n\n'+nested;
  await actions.children[0].fire('click');
  assert.equal(writes,2);
  assert.match(raw,/^~~~~note-divider\nFull Markdown/);
  assert.ok(raw.includes(nested));
  assert.ok(raw.includes(graph));
  assert.match(raw,/Right prose\n~~~~$/);
});

test('width updates retain linked references, CRLF, graph bytes and unrelated content', () => {
  const graph = ['```sketchgraph', '{"id":"g"}', '```'].join('\n');
  const source = '\n# Left\n' + graph + '\n' + split + '\n\nRight';
  const raw = ('Other\n~~~note-divider\n' + source + '\n~~~\nRemain').replaceAll('\n','\r\n');
  const wide = NoteDivider.replaceWidth(raw, source, 35);
  assert.equal(wide.next, raw.replace(split,split+'\r\n<!-- note-divider-width: 35 -->'));
  assert.match(wide.source,/note-divider-width: 35/);
  const linked = NoteDivider.replaceColumnFile(wide.next, wide.source, 1, 'Study/Right 日本.md');
  const parts = splitColumns(linked.source);
  assert.deepEqual(NoteDivider.linkedColumn(parts[1]), {path:'Study/Right 日本.md', markdown:'\nRight'});
  assert.ok(parts[0].includes(graph));
  assert.equal(NoteDivider.replaceWidth(linked.next, source, 40).count,0);
  assert.match(NoteDivider.replaceWidth(linked.next, linked.source, 50).source,/note-divider-file:/);
  assert.equal(NoteDivider.linkedColumn('<!-- note-divider-file: ../private.md -->').path,null);
  assert.equal(NoteDivider.linkedColumn('<!-- note-divider-file: %2Fprivate.md -->').path,null);
});

test('opens a separately created Markdown file with normal source editor and preserves existing files', async () => {
  const note = { path:'Study/Review.canvas', extension:'canvas', basename:'Review' };
  const one = { path:'Study/Review - Column 1.md', extension:'md' };
  const files = new Map([[note.path,note],[one.path,one]]);
  const calls=[];
  const leaf={openFile: async (...args)=>calls.push(args)};
  const app = { vault:{getAbstractFileByPath:(p)=>files.get(p), async create(path, markdown){
    assert(!files.has(path)); const file={path,extension:'md',markdown}; files.set(path,file);return file;
  }}, workspace:{getLeaf(kind){assert.equal(kind,'tab');return leaf;},setActiveLeaf(target,opts){calls.push([target,opts]);}} };
  const file=await NoteDivider.createColumnFile(app,note.path,0,'First\n```sketchgraph\n{}\n```');
  assert.equal(file.path,'Study/Review - Column 1 2.md');
  assert.ok(file.markdown.includes('```sketchgraph'));
  await NoteDivider.openColumnFile(app,file);
  assert.deepEqual(calls[0],[file,{active:true,state:{mode:'source'}}]);
  assert.deepEqual(calls[1],[leaf,{focus:true}]);
  assert.deepEqual(files.get(one.path),one);
});

test('Open as note keeps original inline source, presents linked Canvas preview when the renderer supplies no source path', async () => {
  const file={path:'Study/Lesson.canvas',extension:'canvas',basename:'Lesson'};
  const source='Left prose\n'+split+'\nRight prose';
  const files=new Map([[file.path,file]]);
  const el=()=>({ownerDocument:{createElement:el},children:[],dataset:{},handlers:new Map(),isConnected:true,
    appendChild(n){this.children.push(n);n.parent=this;n.parentElement=this;},replaceChildren(){this.children=[];},
    setAttribute(){},closest:()=>card,addEventListener(t,fn){this.handlers.set(t,fn);},async fire(t){await this.handlers.get(t)?.({});}
  });
  const card=el(),host=el(), opened=[];
  const node={nodeEl:card,text:'~~~note-divider\n'+source+'\n~~~',setText(next){this.text=next;}};
  const workspace={getLeaf:()=>({async openFile(file){opened.push(file);}}),setActiveLeaf(){},
    getLeavesOfType:()=>[{view:{file,canvas:{nodes:new Map([['n',node]]),requestSave(){}},containerEl:{contains:el=>el===card || el===host}}}]};
  const vault={getAbstractFileByPath:(p)=>files.get(p),async create(path,markdown){
    const file={path,extension:'md',markdown}; files.set(path,file);return file;
  },cachedRead: async(file)=>file.markdown};
  const plugin=new NoteDivider();plugin.app={workspace,vault};plugin.onload();
  await plugin.processors.get('note-divider')(source,host,{sourcePath:"",addChild(){}});
  const [left]=host.children[0].children[0].children;
  const editButton=left.children[1].children[0], openButton=left.children[1].children[1];
  await openButton.fire('click');
  await new Promise((resolve)=>setImmediate(resolve));
  assert.equal(opened[0].path,'Study/Lesson - Column 1.md');
  assert.equal(editButton.hidden,true);
  assert.ok(node.text.includes('note-divider-file: Study%2FLesson%20-%20Column%201.md -->\nLeft prose'));
  assert.deepEqual(calls.at(-1).slice(1,4),['Left prose',left.children[0],opened[0].path]);
  await openButton.fire('click');
  assert.equal(opened.length,2);
  assert.equal(files.size,2);
});

 test('multi-column widths and native note references retain all other columns and graph source', () => {
  const graph='\`\`\`sketchgraph\n{"id":"one"}\n\`\`\`';
  const source=['left',graph,'right'].join('\n'+split+'\n');
  const raw='~~~note-divider\n'+source+'\n~~~';
  const resized=NoteDivider.replaceWidth(raw,source,[22,45,33]);
  assert.match(resized.source,/<!-- note-divider-widths: 22,45,33 -->/);
  assert.deepEqual(NoteDivider.readMultiColumns(resized.source).widths,[22,45,33]);
  assert.deepEqual(splitColumns(resized.source),['left',graph,'right']);
  const note=NoteDivider.replaceColumnFile(resized.next,resized.source,2,'Study/Right.md');
  assert.deepEqual(splitColumns(note.source).slice(0,2), ['left',graph]);
  assert.deepEqual(NoteDivider.linkedColumn(splitColumns(note.source)[2]), {path:'Study/Right.md',markdown:'right'});
  assert.deepEqual(NoteDivider.readMultiColumns(note.source).widths,[22,45,33]);
});

test('all multi-row choices round-trip with cells in row-major order', () => {
  for (let columns = 2; columns <= 6; columns++) {
    for (let rows = 1; rows <= 6; rows++) {
      const expected = Array.from({length:columns*rows}, (_, i) => 'Cell ' + (i+1));
      const raw = NoteDivider.wrapColumnList(expected, columns, rows);
      const source = raw.split('\n').slice(1,-1).join('\n');
      const block = NoteDivider.readMultiColumns(source);
      assert.deepEqual(block.parts.map(part=>part.trim()), expected);
      assert.equal(block.columns, columns);
      assert.equal(block.rows, rows);
      assert.equal(block.widths.length, columns);
    }
  }
  assert.throws(() => NoteDivider.readMultiColumns('<!-- note-divider-grid: 2x6 -->\nleft\n' + split + '\nright'), /12 cells/);
  assert.throws(() => NoteDivider.readMultiColumns('<!-- note-divider-grid: 9x2 -->\nleft\n' + split + '\nright'), /2–6/);
});

test('grid width, prose and linked-note edits target only the requested row-major cell', () => {
  const raw = NoteDivider.wrapColumnList(['left', 'right', 'third', 'fourth'],2,2);
  const source = raw.split('\n').slice(1,-1).join('\n');
  const sized = NoteDivider.replaceWidth(raw,source,[34,66]);
  const edit = NoteDivider.replaceDivider(sized.next,sized.source,2,['new third']);
  const linked = NoteDivider.replaceColumnFile(edit.next,edit.source,3,'Study/Last cell.md');
  const model = NoteDivider.readMultiColumns(linked.source);
  assert.equal(model.rows,2);
  assert.deepEqual(model.widths,[34,66]);
  assert.deepEqual(model.parts.slice(0,3).map(p=>p.trim()),['left','right','new third']);
  assert.equal(NoteDivider.linkedColumn(model.parts[3]).path,'Study/Last cell.md');
});

test('whole-cell Markdown accepts fenced graphs and grows a conflicting outer fence', () => {
  const raw = NoteDivider.wrapColumnList(['left', 'right', 'third', 'fourth'],2,2);
  const source = raw.split('\n').slice(1,-1).join('\n');
  const markdown = '# Chart\n\n~~~sketchgraph\n{"items":[]}\n' + split + '\n~~~';
  const changed = NoteDivider.replaceCellMarkdown(raw, source, 3, markdown);
  assert.match(changed.next,/^~~~~note-divider\n/);
  assert.match(changed.next,/\n~~~~$/);
  assert.deepEqual(splitColumns(changed.source).map(x=>x.trim()),['left','right','third',markdown]);
  assert.equal(NoteDivider.replaceCellMarkdown(changed.next, changed.source, 3, markdown).next,changed.next);
  assert.throws(()=>NoteDivider.replaceCellMarkdown(raw,source,3,split),/divider markers/);
  assert.throws(()=>NoteDivider.replaceCellMarkdown(raw,source,3,'~~~sketchgraph\nunclosed'),/Close the code block/);
});

test('Insert divider creates the requested grid and preserves selected Markdown at top-left', () => {
  const plugin=new NoteDivider(); plugin.onload();
  let text;
  plugin.command.editorCallback({
    getValue:()=> 'Selected title',
    getSelection:()=> 'Selected title', getCursor:()=>({line:0,ch:0}), getLine:()=> 'Selected title',
    replaceRange:(s)=>{text=s;}
  });
  activeModal.apply(2,6);
  const block=NoteDivider.readMultiColumns(text.trimEnd().split('\n').slice(1,-1).join('\n'));
  assert.equal(block.rows,6);
  assert.equal(block.parts.length,12);
  assert.equal(block.parts[0].trim(),'Selected title');
  assert.equal(block.parts.at(-1).trim(),'Row 6, column 2');
});
