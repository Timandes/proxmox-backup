import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {mount} from './test-fixtures/dom.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {createStateStore} from './proxmox-backup-store.mjs';
import {validateTarget,validateStoredRun,validateTask} from './proxmox-backup-model.mjs';

const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,ws:false},appType:'custom'});
test.after(()=>vite.close());
const connection={host:'BACKUP.example.com',port:8007,datastore:'main',namespace:'',authMethod:'password',username:'root@pam',secret:'synthetic-test-only'};

test('event times and footer use browser timezone including DST without rewriting ISO datetime',async()=>{
 const {Time}=await vite.ssrLoadModule('/src/proxmox-backup-ui.jsx');
 const {BackupApp}=await vite.ssrLoadModule('/src/proxmox-backup-app.jsx');
 const previous=process.env.TZ;
 try{
  for(const [zone,instant,expected] of [
   ['Asia/Shanghai','2026-01-01T20:00:00Z','2026/1/2 04:00:00'],
   ['America/New_York','2026-03-08T06:30:00Z','2026/3/8 01:30:00'],
   ['America/New_York','2026-03-08T07:30:00Z','2026/3/8 03:30:00'],
   ['UTC','2026-01-01T20:00:00Z','2026/1/1 20:00:00']]){
   process.env.TZ=zone;
   const html=renderToStaticMarkup(React.createElement(Time,{value:instant}));
   assert(html.includes(expected),html);
   assert(html.includes('dateTime="'+instant.replace('Z','.000Z')+'"'));
   assert.match(renderToStaticMarkup(React.createElement(BackupApp,{secure:false})),new RegExp('显示时区：'+zone));
  }
  for(const value of [undefined,'broken'])assert.equal(renderToStaticMarkup(React.createElement(Time,{value})),'—');
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
test('new target names include namespace or Root while custom names and existing names remain stable',()=>{
 for(const [patch,expected] of [
  [{},'backup.example.com:8007/Root'],
  [{namespace:'lab/nas-4'},'backup.example.com:8007/lab/nas-4'],
  [{host:'2001:db8::1',port:9000},'[2001:db8::1]:9000/Root'],
  [{name:'  My PBS  ',namespace:'nas-4'},'My PBS']]){
  const result=validateTarget({...connection,...patch});assert.equal(result.name,expected);assert.equal(result.connection.namespace,patch.namespace??'');
 }
});
test('long generated target name survives store reopen and target history accepts 512 while task names stay 260',async t=>{
 const dir=await mkdtemp('/tmp/pb-target-name-');t.after(()=>rm(dir,{recursive:true,force:true}));
 const host=['a'.repeat(63),'b'.repeat(63),'c'.repeat(63),'d'.repeat(61)].join('.');
 const namespace=Array(7).fill('n'.repeat(32)).join('/');
 let store=createStateStore({stateDir:dir});let closed=false;t.after(async()=>{if(!closed)await store.close();});
 const target=await store.createTarget({...connection,host,namespace});assert.equal(target.name,host+':8007/'+namespace);assert(target.name.length>260);
 await store.close();store=createStateStore({stateDir:dir});const loaded=(await store.listTargets())[0];assert.equal(loaded.name,target.name);
 await store.close();closed=true;
 assert.throws(()=>validateTask({name:'x'.repeat(261),type:'backup',targetId:target.id,config:{shareId:'source',source:''}}),{code:'invalid_task'});
 const run={id:'12345678-1234-1234-1234-123456789abc',taskId:'12345678-1234-1234-1234-123456789abd',kind:'backup',trigger:'manual',state:'succeeded',startedAt:'2026-01-01T00:00:00Z',finishedAt:'2026-01-01T00:01:00Z',targetName:'x'.repeat(512)};
 assert.equal(validateStoredRun(run).targetName.length,512);
 assert.throws(()=>validateTarget({...connection,name:'x'.repeat(513)}));
});
test('password username defaults to root@pam only once and preserves edits and existing identities',async()=>{
 const {TargetForm}=await vite.ssrLoadModule('/src/proxmox-backup-targets.jsx');
 for(const [target,expected] of [[undefined,'root@pam'],[{authMethod:'password',username:'operator@pbs',credentialConfigured:true},'operator@pbs']]){
  const dom=await mount(TargetForm,{target,onSave:()=>{}});
  try{
   const auth=()=>dom.container.querySelector('[name="authMethod"]');const user=()=>dom.container.querySelector('[name="username"]');
   if(!target)await dom.change(auth(),'password');assert.equal(user().value,expected);
   assert.equal(dom.container.querySelector('[name="secret"]')?.value??'','');
   await dom.change(user(),'custom@pbs');await dom.change(auth(),'token');await dom.change(auth(),'password');assert.equal(user().value,'custom@pbs');
   await dom.change(user(),'');await dom.change(auth(),'token');await dom.change(auth(),'password');assert.equal(user().value,'');assert.equal(user().required,true);
  }finally{await dom.close();}
 }
});
test('legacy run history also displays local time and schedule preview explains execution timezone',async t=>{
 const {RunHistory}=await vite.ssrLoadModule('/src/proxmox-backup-automation.jsx');const previous=process.env.TZ;
 try{process.env.TZ='Asia/Shanghai';const html=renderToStaticMarkup(React.createElement(RunHistory,{runs:[{id:'one',kind:'backup',state:'succeeded',trigger:'manual',startedAt:'2026-01-01T20:00:00Z'}]}));assert(html.includes('2026/1/2 04:00:00'),html);}finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
 const {ScheduleForm}=await vite.ssrLoadModule('/src/proxmox-backup-schedule-form.jsx');
 t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({occurrences:['2026-01-01T20:00:00Z']})}));
 const task={expectedRevision:'a'.repeat(64),schedule:{enabled:true,mode:'cron',expression:'0 2 * * *',timeZone:'Europe/Berlin'}};let saved;
 const dom=await mount(ScheduleForm,{task,secure:true,onSave:value=>saved=value});
 try{await dom.click([...dom.container.querySelectorAll('button')].find(b=>b.textContent==='预览未来执行时间'));assert.match(dom.container.textContent,/浏览器本地时区显示；计划按 Europe\/Berlin 执行/);await dom.submit(dom.container.querySelector('form'));assert.equal(saved.timeZone,'Europe/Berlin');}finally{await dom.close();}
});
test('editing a target with omitted name preserves its saved label while explicitly clearing regenerates it',()=>{
 const old={name:'Existing saved label',connection:{...connection,namespace:'old'},secret:connection.secret};delete old.connection.secret;
 assert.equal(validateTarget({...connection,namespace:'new'},{old}).name,'Existing saved label');
 assert.equal(validateTarget({...connection,namespace:'new',name:''},{old}).name,'backup.example.com:8007/new');
});
