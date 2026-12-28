import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {createWorkflow} from './proxmox-backup-workflow.mjs';
const target={host:'backup.example.test',port:8007,datastore:'main',namespace:'isolated',authMethod:'password',username:'tester@pbs',secret:'synthetic-private'};
async function fixture(t){
 const dir=await mkdtemp('/tmp/pb-snapshot-flow-');let allowed=true,execute=async plan=>({rows:[],summary:{kept:0,removed:0,protected:0}});const plans=[];
 const shares={resolve:async()=>{if(!allowed)throw Object.assign(new Error('revoked'),{code:'authorization_required',status:403});return {label:'Source',path:'/synthetic'};}};
 const workflow=createWorkflow({stateDir:dir,shares,processes:{recover:async()=>[],close:async()=>{}},queries:{recover:async()=>{},close:async()=>{},execute:async plan=>{plans.push(plan);return execute(plan);}},scheduler:{start:async()=>{},sync:async()=>{},stop:async()=>{}}});
 t.after(async()=>{await workflow.close();await rm(dir,{recursive:true,force:true});});
 const saved=await workflow.createTarget(1000,target),task=await workflow.create(1000,{name:'Source',type:'backup',targetId:saved.id,config:{shareId:'source',source:''}});
 return {workflow,task,target:saved,plans,revoke:()=>allowed=false,setExecute:fn=>execute=fn,snapshot:'host/'+task.config.backupId+'/2026-01-01T00:00:00Z'};
}
test('retention save uses CAS and preview freezes unsaved policy without source authorization or runs',async t=>{
 const f=await fixture(t);f.revoke();const body={retention:{mode:'rules',keepLast:2},expectedRevision:f.task.expectedRevision};
 assert.equal(typeof f.workflow.previewRetention,'function');assert.equal(typeof f.workflow.configureRetention,'function');
 await f.workflow.previewRetention(1000,f.task.id,body);
 assert.deepEqual(f.plans.at(-1).policy,body.retention);assert.equal(f.plans.at(-1).connection.namespace,'isolated');
 assert.deepEqual((await f.workflow.list())[0].retention,{mode:'keep-all'});assert.equal((await f.workflow.runs(f.task.id)).length,0);
 const saved=await f.workflow.configureRetention(1000,f.task.id,body);assert.deepEqual(saved.retention,body.retention);assert.notEqual(saved.expectedRevision,f.task.expectedRevision);
 await assert.rejects(f.workflow.configureRetention(1000,f.task.id,body),{code:'task_changed'});
 await assert.rejects(f.workflow.previewRetention(1000,f.task.id,body),{code:'task_changed'});
});
test('retention APIs reject absent revision, rules and scope overrides before queries',async t=>{
 const f=await fixture(t);assert.equal(typeof f.workflow.previewRetention,'function');
 for(const body of [{retention:{mode:'rules',keepLast:2}},{expectedRevision:f.task.expectedRevision},{retention:{mode:'rules'},expectedRevision:f.task.expectedRevision},{retention:{mode:'rules',keepLast:2},expectedRevision:f.task.expectedRevision,backupId:'other'}]){
  await assert.rejects(f.workflow.previewRetention(1000,f.task.id,body));await assert.rejects(f.workflow.configureRetention(1000,f.task.id,body));
 }assert.equal(f.plans.length,0);
});
