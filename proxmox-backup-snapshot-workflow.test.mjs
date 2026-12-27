import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {createWorkflow} from './proxmox-backup-workflow.mjs';
const target={host:'backup.example.test',port:8007,datastore:'main',namespace:'isolated',authMethod:'password',username:'tester@pbs',secret:'synthetic-private'};
async function fixture(t){
 const dir=await mkdtemp('/tmp/pb-snapshot-flow-');let allowed=true,execute=async plan=>plan.query==='snapshots'?[]:{deleted:true,snapshot:plan.snapshot};const plans=[];
 const shares={resolve:async()=>{if(!allowed)throw Object.assign(new Error('revoked'),{code:'authorization_required',status:403});return {label:'Source',path:'/synthetic'};}};
 const workflow=createWorkflow({stateDir:dir,shares,processes:{recover:async()=>[],close:async()=>{}},queries:{recover:async()=>{},close:async()=>{},execute:async plan=>{plans.push(plan);return execute(plan);}},scheduler:{start:async()=>{},sync:async()=>{},stop:async()=>{}}});
 t.after(async()=>{await workflow.close();await rm(dir,{recursive:true,force:true});});
 const saved=await workflow.createTarget(1000,target),task=await workflow.create(1000,{name:'Source',type:'backup',targetId:saved.id,config:{shareId:'source',source:''}});
 return {workflow,task,target:saved,plans,revoke:()=>allowed=false,setExecute:fn=>execute=fn,snapshot:'host/'+task.config.backupId+'/2026-01-01T00:00:00Z'};
}
test('remote listing and deletion remain available without source access and do not create business runs',async t=>{
 const f=await fixture(t);f.revoke();
 assert.deepEqual(await f.workflow.snapshots(1000,f.task.id,{expectedRevision:f.task.expectedRevision}),[]);
 assert.equal(typeof f.workflow.deleteSnapshot,'function');
 assert.deepEqual(await f.workflow.deleteSnapshot(1000,f.task.id,{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision}),{deleted:true,snapshot:f.snapshot});
 const plan=f.plans.at(-1);assert.equal(plan.connection.namespace,'isolated');assert.equal(plan.credential,'synthetic-private');assert.equal(plan.backupId,f.task.config.backupId);
 assert.equal((await f.workflow.runs(f.task.id)).length,0);assert.equal((await f.workflow.list()).length,1);assert(!JSON.stringify(await f.workflow.list()).includes('synthetic-private'));
});
test('snapshot delete requires fresh task and target revision and strictly rejects scope injection',async t=>{
 const f=await fixture(t);assert.equal(typeof f.workflow.deleteSnapshot,'function');
 for(const body of [{snapshot:f.snapshot},{snapshot:f.snapshot,expectedRevision:'0'.repeat(64)},{snapshot:f.snapshot+'/extra',expectedRevision:f.task.expectedRevision},{snapshot:f.snapshot.replace('host/','vm/'),expectedRevision:f.task.expectedRevision},{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision,namespace:'other'}])await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,body));
 assert.equal(f.plans.length,0);
 await f.workflow.updateTarget(1000,f.target.id,{...target,namespace:'moved',expectedRevision:f.target.revision});
 await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision}),{code:'task_changed'});assert.equal(f.plans.length,0);
});
test('accepted deletion freezes target and rejects concurrent deletion until supervised operation exits',async t=>{
 const f=await fixture(t);assert.equal(typeof f.workflow.deleteSnapshot,'function');let finish,entered;
 const start=new Promise(r=>entered=r),gate=new Promise(r=>finish=r);f.setExecute(async plan=>{entered();await gate;return {deleted:true,snapshot:plan.snapshot};});
 const pending=f.workflow.deleteSnapshot(1000,f.task.id,{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision});await start;
 try{
  await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision}),{code:'operation_busy'});
  await f.workflow.updateTarget(1000,f.target.id,{...target,namespace:'new',expectedRevision:f.target.revision});assert.equal(f.plans[0].connection.namespace,'isolated');
 }finally{finish();await pending;}
 const task=(await f.workflow.list())[0];await f.workflow.deleteSnapshot(1000,task.id,{snapshot:f.snapshot,expectedRevision:task.expectedRevision});assert.equal(f.plans.at(-1).connection.namespace,'new');
});
test('unknown worker exit remains uncertain and keeps same remote group blocked',async t=>{
 const f=await fixture(t);f.setExecute(async()=>{throw Object.assign(Error('raw private failure'),{exitUncertain:true,code:'cli_failed'});});
 const body={snapshot:f.snapshot,expectedRevision:f.task.expectedRevision};
 await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,body),{code:'snapshot_delete_uncertain'});
 await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,body),{code:'operation_busy'});
});
test('missing worker acknowledgement after proven exit is uncertain while remote query remains available',async t=>{
 const f=await fixture(t);f.setExecute(async plan=>{if(plan.query==='snapshots')return [];throw Object.assign(Error('no worker result'),{code:'cli_failed'});});
 await assert.rejects(f.workflow.deleteSnapshot(1000,f.task.id,{snapshot:f.snapshot,expectedRevision:f.task.expectedRevision}),{code:'snapshot_delete_uncertain'});
 assert.deepEqual(await f.workflow.snapshots(1000,f.task.id,{}),[]);
});
