'use strict';
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join } = require('node:path');
const { execFileSync } = require('node:child_process');
const tmp = mkdtempSync(join(tmpdir(), 'note-divider-owner-'));
try {
  const css = readFileSync(resolve(__dirname,'../styles.css'),'utf8');
  const js = readFileSync(resolve(__dirname, '../main.js'), 'utf8');
  const html = `<!doctype html><meta charset="utf-8"><style>${css}</style><body data-result="running"><script>
  class Plugin {
    registerMarkdownCodeBlockProcessor(lang,fn){if(lang==='note-divider')this.render=fn;}
    addCommand(){}
  }
  class MarkdownRenderChild {constructor(el){this.containerEl=el;} addChild(){} removeChild(){}}
  const MarkdownRenderer={async render(_,markdown,host){host.textContent=markdown;}};
  const module={exports:{}};
  ((require,module)=>{${js}})(()=>({Plugin,MarkdownRenderChild,MarkdownRenderer,Notice:class{},Modal:class{}}),module);
  const assert=(x,msg)=>{if(!x)throw new Error(msg);};
  async function run(canvas) {
    const source='**Left untouched**\u005cn<!-- split -->\u005cn**Right original**';
    const block='~~~note-divider\u005cn'+source+'\u005cn~~~';
    let raw='Notes above\u005cn'+block+'\u005cnNotes below';
    const pane=document.createElement('div'), host=document.createElement('div'), card=document.createElement('div'), other=document.createElement('div');
    card.className=other.className='canvas-node'; document.body.append(pane);
    if(canvas) {pane.append(card,other);card.append(host);} else pane.append(host);
    const file={path:canvas?'Study/Card.canvas':'Study/Note.md',extension:canvas?'canvas':'md',basename:canvas?'Card':'Note'};
    const wrong={path:'Other.md',extension:'md'};
    const files=new Map([[file.path,file],[wrong.path,wrong]]);
    const a={nodeEl:card,text:block,setText(t){this.text=t;}}, b={nodeEl:other,text:block,setText(t){this.text=t;}};
    const usage={saves:0,opened:[],writes:0};
    const editor={getValue:()=>raw,offsetToPos:i=>i,replaceRange(t,a,b){usage.writes++;raw=raw.slice(0,a)+t+raw.slice(b);}};
    const vault={getAbstractFileByPath:p=>files.get(p),process(){throw Error('Unexpected vault write');},
      async create(path,markdown){const f={path,extension:'md',markdown};files.set(path,f);return f;},
      async cachedRead(f){return f.markdown;}
    };
    const view=canvas?{file,canvas:{nodes:new Map([['a',a],['b',b]]),requestSave(){usage.saves++;}}}:{file,getMode:()=> 'source',editor};
    const local={containerEl:pane,view}; const elsewhere=document.createElement('div'); document.body.append(elsewhere);
    const unrelated={containerEl:elsewhere,view:{file:wrong,getMode:()=> 'source',editor:{getValue:()=>block,replaceRange(){throw Error('Unrelated note changed');}}}};
    const plugin=new module.exports(); plugin.app={vault,workspace:{
      getLeavesOfType:t=>t==='canvas'?(canvas?[local]:[]):canvas?[unrelated]:[local,unrelated],
      getLeaf:()=>({async openFile(f){usage.opened.push(f);}}),setActiveLeaf(){}, getActiveFile(){throw Error('Active file consulted');}
    }};
    plugin.onload();
    await plugin.render(source,host,{sourcePath:canvas?wrong.path:'',addChild(){}});
    const right=host.querySelector('[aria-label="Right column"]');
    const btn=title=>[...right.querySelectorAll('button')].find(b=>b.textContent===title);
    const delay=()=>new Promise(r=>setTimeout(r,10));
    async function edit(label,contents) {
      btn(label).click();const field=right.querySelector('textarea');assert(field,'Missing editor '+label);
      field.value=contents;
      btn('Save').click();await delay();
      assert(!right.querySelector('textarea'),right.innerText);
    }
    await edit('Edit text','**Right revised**');
    await edit('Edit Markdown','## Right\u005cn\u005cn==preserved==');
    btn('Open as note').click();await delay();
    const content=canvas?a.text:raw;
    assert(content.includes('**Left untouched**'),'Left changed');
    assert(content.includes('note-divider-file:'),'No linked reference');
    assert(content.includes('==preserved=='),'Markdown lost');
    assert(usage.opened[0]?.path===file.path.replace(/\\.(md|canvas)$/,' - Column 2.md'),'Wrong new note');
    assert(usage.opened[0].markdown==='## Right\u005cn\u005cn==preserved==','Wrong saved note content');
    if(canvas) assert(b.text===block && usage.saves===3,'Other card changed');
    else assert(usage.writes===3 && raw.startsWith('Notes above'),'Editor write or outside text lost');
  }
  (async()=>{try {await run(false);await run(true);document.body.dataset.result='ok';}
    catch (e) {document.body.dataset.result='fail';let p=document.createElement('pre');p.id='failure';p.textContent=e.stack;document.body.append(p);}})();
  </script>`;
  const f = join(tmp,'smoke.html'); writeFileSync(f, html);
  const output = execFileSync(process.env.CHROMIUM || 'chromium',['--no-sandbox','--disable-dev-shm-usage','--headless','--disable-gpu','--virtual-time-budget=2500','--dump-dom','file://'+f],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:18000});
  if (!/<body data-result="ok"/.test(output)) throw Error(output.match(/<pre id="failure">([^<]*)/)?.[1] || 'Chromium smoke did not finish');
  console.log('Chromium real DOM: right-column Edit text, Edit Markdown, Open as note passed on Markdown and Canvas fixtures.');
} finally { rmSync(tmp,{recursive:true,force:true}); }
