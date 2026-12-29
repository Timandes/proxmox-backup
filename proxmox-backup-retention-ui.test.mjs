import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {mount} from './test-fixtures/dom.mjs';
import {access} from 'node:fs/promises';
const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,ws:false},appType:'custom'});test.after(()=>vite.close());
const exists=await access('src/proxmox-backup-retention-form.jsx').then(()=>true,()=>false);
const subject=exists?await vite.ssrLoadModule('/src/proxmox-backup-retention-form.jsx'):{};
const task={id:'task',type:'backup',expectedRevision:'a'.repeat(64),retention:{mode:'keep-all'}};
const button=(dom,text)=>[...dom.container.querySelectorAll('button')].find(b=>b.textContent===text);
test('creation preselects a unique source and target, keeps optional fields collapsed and uses three steps',async()=>{
 const {TaskWizard}=await vite.ssrLoadModule('/src/proxmox-backup-panels.jsx');let saved;const props={shares:[{id:'source',label:'Files',readable:true}],targets:[{id:'pbs',name:'PBS',credentialConfigured:true}],onSave:v=>saved=v};const dom=await mount(TaskWizard,props);
 try{assert.equal(dom.container.querySelector('[name="shareId"]').value,'source');assert.equal(dom.container.querySelector('details').open,false);assert.match(dom.container.textContent,/更多来源选项/);assert(!dom.container.textContent.includes('保留策略'));
 await dom.submit(dom.container.querySelector('form'));assert.equal(dom.container.querySelector('[aria-label="任务备份目标"]').value,'pbs');await dom.submit(dom.container.querySelector('form'));await dom.submit(dom.container.querySelector('form'));assert.deepEqual(saved,{name:'',type:'backup',targetId:'pbs',config:{shareId:'source',source:''}});
 }finally{await dom.close();}
 const many=await mount(TaskWizard,{...props,shares:[...props.shares,{id:'second',readable:true}],targets:[...props.targets,{id:'another',name:'Other'}]});try{assert.equal(many.container.querySelector('[name="shareId"]').value,'');}finally{await many.close();}
});
test('retention default is keep-all, empty and invalid rules cannot submit, preview does not save',async()=>{
 assert.equal(typeof subject.RetentionForm,'function');let saved,previewed;const dom=await mount(subject.RetentionForm,{task,onSave:(v,version)=>saved={v,version},onPreview:async(v,version)=>{previewed={v,version};return {rows:[{snapshot:'host/gui-test/2026-01-01T00:00:00Z',keep:true,protected:true}],summary:{kept:1,removed:0,protected:1}};}});
 try{assert.equal(dom.container.querySelector('[value="keep-all"]').checked,true);await dom.click(dom.container.querySelector('[value="rules"]'));assert.equal(button(dom,'保存策略').disabled,true);
 for(const value of ['0','-1','1.5','2147483648']){await dom.change(dom.container.querySelector('[name="keepLast"]'),value);assert.equal(button(dom,'保存策略').disabled,true);}
 await dom.change(dom.container.querySelector('[name="keepLast"]'),'2');await dom.click(button(dom,'预览清理'));assert.equal(saved,undefined);assert.deepEqual(previewed,{v:{mode:'rules',keepLast:2},version:task.expectedRevision});assert.match(dom.container.textContent,/受保护/);assert.match(dom.container.textContent,/预计保留 1/);
 await dom.submit(dom.container.querySelector('form'));assert.deepEqual(saved,previewed);
 }finally{await dom.close();}
});
test('advanced rules explain native periods and policy drafts retain their original CAS revision',async()=>{
 assert.equal(typeof subject.RetentionForm,'function');let saved;const original={...task,retention:{mode:'rules',keepDaily:7,keepWeekly:4}};const dom=await mount(subject.RetentionForm,{task:original,onSave:(v,version)=>saved={v,version}});
 try{assert(!dom.container.textContent.includes('每日 7 ＋ 每周 4'));assert.match(dom.container.textContent,/每个周期/);await dom.change(dom.container.querySelector('[name="keepDaily"]'),'8');await dom.submit(dom.container.querySelector('form'));assert.equal(saved.version,task.expectedRevision);assert.deepEqual(saved.v,{mode:'rules',keepDaily:8,keepWeekly:4});}finally{await dom.close();}
});
test('cleanup failure and uncertain outcome are visible even when backup succeeded; old run stays unknown',()=>{
 assert.equal(typeof subject.RetentionOutcome,'function');const render=run=>renderToStaticMarkup(React.createElement(subject.RetentionOutcome,{run}));
 for(const state of ['failed','uncertain']){const html=render({kind:'backup',state:'succeeded',backup:{state:'succeeded'},retention:{state,policy:{mode:'rules',keepLast:2},detail:'prune_uncertain'}});assert.match(html,/备份成功/);assert.match(html,/role="alert"/);assert.match(html,/不会自动重试/);}
 assert.match(render({kind:'backup',state:'succeeded'}),/未记录保留清理/);assert.equal(render({kind:'restore'}),'');assert.match(render({kind:'backup',state:'running',retention:{state:'running',policy:{mode:'rules',keepLast:2}}}),/正在清理/);
});
test('task workspace exposes source-independent preview and save with original CAS and visible cleanup warning',async t=>{
 const {BackupApp}=await vite.ssrLoadModule('/src/proxmox-backup-app.jsx');let saved;
 const id='12345678-1234-1234-1234-123456789abc';let current={...task,id,name:'Files',config:{shareId:'source',source:'',backupId:'gui-'+id},targetId:'pbs',targetRevision:1,revision:1,execution:{timeoutSeconds:1800,overlapPolicy:'skip'},lastRun:{id:'run',kind:'backup',state:'succeeded',retention:{state:'failed',policy:{mode:'rules',keepLast:2},detail:'cli_permission_denied'}}};const calls=[];
 t.mock.method(globalThis,'fetch',async(url,options={})=>{const path=url.replace('./api/','');const body=options.body?JSON.parse(options.body):undefined;if(body)calls.push({path,body});let value;
 if(path.endsWith('/retention/preview'))value={rows:[],summary:{kept:0,removed:0,protected:0}};
 else if(path.endsWith('/retention')){saved=body;current={...current,retention:body.retention,revision:2,expectedRevision:'b'.repeat(64)};value={task:current};}
 else value=({status:{cli:{state:'ready'}},tasks:{tasks:[current]},targets:{targets:[{id:'pbs',revision:1,credentialConfigured:true,datastore:'main',name:'PBS'}]},shares:{shares:[]},scheduling:{available:true},settings:{scheduledConcurrency:2}})[path]??{runs:[]};
 return {ok:true,headers:{get:()=>null},json:async()=>value};});
 const dom=await mount(BackupApp,{secure:true});try{assert.match(dom.container.querySelector('[aria-label="备份任务列表"]').textContent,/清理失败/);await dom.click(button(dom,'保留策略'));await dom.click(dom.container.querySelector('[value="rules"]'));await dom.change(dom.container.querySelector('[name="keepLast"]'),'3');await dom.click(button(dom,'预览清理'));assert.equal(saved,undefined);await dom.submit(dom.container.querySelector('[aria-label="保留策略"]'));assert.deepEqual(saved,{retention:{mode:'rules',keepLast:3},expectedRevision:task.expectedRevision});assert.equal(calls.filter(c=>c.path.endsWith('/retention/preview')).length,1);assert.match(dom.container.textContent,/设置已保存/);}finally{await dom.close();}
});
test('already displayed preview disappears on new task revision while draft and original CAS remain',async()=>{
 let saved;const props={task,onSave:(v,version)=>saved={v,version},onPreview:async()=>({rows:[],summary:{kept:0,removed:0,protected:0}})};const dom=await mount(subject.RetentionForm,props);
 try{await dom.click(dom.container.querySelector('[value="rules"]'));await dom.change(dom.container.querySelector('[name="keepLast"]'),'3');await dom.click(button(dom,'预览清理'));assert(dom.container.querySelector('[aria-label="清理预览"]'));
 await dom.rerender({...props,task:{...task,expectedRevision:'b'.repeat(64)}});assert.equal(!!dom.container.querySelector('[aria-label="清理预览"]'),false);assert.equal(dom.container.querySelector('[name="keepLast"]').value,'3');assert.match(dom.container.textContent,/任务配置已变化/);await dom.submit(dom.container.querySelector('form'));assert.equal(saved.version,task.expectedRevision);
 }finally{await dom.close();}
});
test('empty remote snapshot preview explicitly explains zero counts',async()=>{
 const dom=await mount(subject.RetentionForm,{task:{...task,retention:{mode:'rules',keepLast:2}},onPreview:async()=>({rows:[],summary:{kept:0,removed:0,protected:0}})});
 try{await dom.click(button(dom,'预览清理'));assert.match(dom.container.textContent,/当前任务在此目标下暂无远端快照/);assert.match(dom.container.textContent,/预计保留 0，预计移除 0/);}finally{await dom.close();}
});
