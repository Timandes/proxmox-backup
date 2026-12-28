import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutor} from './proxmox-backup-executor.mjs';
import {fixture,flush,until} from './test-fixtures/executor.mjs';
const rules={mode:'rules',keepLast:2};
const success=task=>({state:'succeeded',result:{snapshot:`host/gui-${task.id}/2030-01-01T00:00:00Z`,archive:'data.pxar'}});
async function started(t,options={}){const f=await fixture(t,createExecutor),task=await f.task({retention:rules,...options});const run=await f.executor.submit(f.request(task));await until(()=>f.handles.length===1);return {...f,task,run};}
test('backup checkpoint precedes unique prune stage, frozen policy and continuous run claim',async t=>{
 const f=await started(t);f.handles[0].finish(success(f.task));await until(()=>f.handles.length===2);
 const current=await f.store.getRun(f.task.id,f.run.id),plan=f.handles[1].plan;
 assert.equal(current.state,'running');assert.equal(current.backup.state,'succeeded');assert.equal(current.retention.state,'running');
 assert.notEqual(plan.runId,f.run.id);assert.equal(plan.parentRunId,f.run.id);assert.equal(plan.taskType,'prune');assert.deepEqual(plan.policy,rules);assert.equal(plan.remainingMs,300000);
 await f.store.saveRetention(f.task.id,{mode:'keep-all'},f.task.expectedRevision);assert.deepEqual(plan.policy,rules);
 await assert.rejects(f.executor.withSnapshotMutation(f.handles[0].plan.remoteResource??JSON.stringify(['pbs.example.test',8007,'main','','host',f.task.config.backupId]),async()=>{}),{code:'operation_busy'});
 f.handles[1].finish({state:'succeeded',result:{summary:{kept:2,removed:1,protected:0}}});await flush();
 const done=await f.store.getRun(f.task.id,f.run.id);assert.equal(done.state,'succeeded');assert.equal(done.retention.state,'succeeded');assert.equal(done.retention.summary.removed,1);assert.equal((await f.store.listRuns(f.task.id)).length,1);
});
test('keep-all and failed backup never start prune',async t=>{
 for(const [policy,outcome] of [[{mode:'keep-all'},'succeeded'],[rules,'failed']]){const f=await started(t,{retention:policy});f.handles[0].finish(outcome==='succeeded'?success(f.task):{state:'failed',detail:'cli_auth_failed'});await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));assert.equal(f.handles.length,1);const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(r.state,outcome);assert.equal(r.retention.state,'skipped');assert.equal(r.retention.reason,outcome==='succeeded'?'keep_all':'backup_failed');}
});
test('cleanup rejection, uncertain response and stop preserve successful backup',async t=>{
 for(const detail of ['cli_permission_denied','prune_uncertain','operation_interrupted']){const f=await started(t);f.handles[0].finish(success(f.task));await until(()=>f.handles.length===2);f.handles[1].finish({state:'failed',detail});await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(r.state,'succeeded');assert.equal(r.backup.state,'succeeded');assert.equal(r.retention.state,detail==='cli_permission_denied'?'failed':'uncertain');assert.equal(r.retention.detail,detail);}
});
test('prune timeout is clipped to total budget and claim waits for proven exit',async t=>{
 const f=await started(t,{timeout:20});await f.advance(15000);f.handles[0].finish(success(f.task));await until(()=>f.handles.length===2);const h=f.handles[1];h.holdExit=true;assert.equal(h.plan.remainingMs,5000);
 await f.advance(5000);assert.equal((await f.store.getRun(f.task.id,f.run.id)).state,'stopping');
 await assert.rejects(f.executor.withSnapshotMutation(JSON.stringify(['pbs.example.test',8007,'main','','host',f.task.config.backupId]),async()=>{}),{code:'operation_busy'});
 h.finish({state:'failed',detail:'prune_uncertain'});await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(r.state,'succeeded');assert.equal(r.retention.state,'uncertain');
});
test('same-group restore blocks retention admission both ways while other groups remain parallel',async t=>{
 const f=await started(t),restore=await f.store.createTask({name:'Restore',type:'restore',targetId:f.target.id,config:{snapshot:`host/gui-${f.task.id}/2030-01-01T00:00:00Z`,archive:'data.pxar',destinationShareId:'restore',destination:'new'}},{creatorUid:0});
 await assert.rejects(f.executor.submit(f.request(restore)),{code:'operation_busy'});
 const other=await f.store.createTask({name:'Other',type:'backup',targetId:f.target.id,config:{shareId:'source',source:''}},{creatorUid:0});await f.executor.submit(f.request(other));await until(()=>f.handles.length===2);
 f.handles[0].finish({state:'failed'});await flush();await f.executor.submit(f.request(restore));await until(()=>f.handles.length===3);
 await assert.rejects(f.executor.submit(f.request(f.task)),{code:'operation_busy'});
});
test('queued retention claims group at acceptance and scheduled conflicts become skipped',async t=>{
 const f=await fixture(t,createExecutor);await f.store.saveSettings({scheduledConcurrency:1});const first=await f.task({scheduled:true});await f.executor.submit(f.request(first,'schedule'));await until(()=>f.handles.length===1);
 const task=await f.task({scheduled:true,retention:rules});const run=await f.executor.submit(f.request(task,'schedule'));assert.equal(run.state,'queued');
 const restore=await f.store.createTask({name:'Restore',type:'restore',targetId:f.target.id,config:{snapshot:`host/gui-${task.id}/2030-01-01T00:00:00Z`,archive:'data.pxar',destinationShareId:'restore',destination:'new'}},{creatorUid:0});await assert.rejects(f.executor.submit(f.request(restore)),{code:'operation_busy'});
 await f.store.saveRetention(task.id,{mode:'rules',keepLast:9},task.expectedRevision);f.handles[0].finish();await until(()=>f.handles.length===2);f.handles[1].finish(success(task));await until(()=>f.handles.length===3);assert.deepEqual(f.handles[2].plan.policy,rules);
});
test('replace during cleanup waits for OS exit and retains old backup success',async t=>{
 const f=await started(t,{policy:'replace'});f.handles[0].finish(success(f.task));await until(()=>f.handles.length===2);const h=f.handles[1];h.holdExit=true;
 const next=await f.executor.submit(f.request(f.task));await flush();assert.equal(f.handles.length,2);assert.equal(next.state,'queued');h.finish({state:'failed',detail:'operation_interrupted'});await until(()=>f.handles.length===3);
 const old=await f.store.getRun(f.task.id,f.run.id);assert.equal(old.state,'succeeded');assert.equal(old.retention.state,'uncertain');
});
test('failed intent never launches cleanup; committed intent with lost acknowledgement becomes uncertain',async t=>{
 for(const committed of [false,true]){const f=await started(t);const start=f.store.startRetention;f.store.startRetention=async(...args)=>{if(committed)await start(...args);throw Error('injected intent acknowledgement failure');};f.handles[0].finish(success(f.task));await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(f.handles.length,1);assert.equal(r.state,'succeeded');assert.equal(r.retention.state,committed?'uncertain':'skipped');}
});
test('lost result after proven prune exit becomes uncertain and releases claim',async t=>{
 const f=await started(t);f.handles[0].finish(success(f.task));await until(()=>f.handles.length===2);
 const h=f.handles[1];h.loseResult();await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(r.state,'succeeded');assert.equal(r.retention.state,'uncertain');
 let entered=false;await f.executor.withSnapshotMutation(JSON.stringify(['pbs.example.test',8007,'main','','host',f.task.config.backupId]),async()=>entered=true);assert(entered);
});
test('checkpoint acknowledgement failure retains observed backup and prevents prune on shutdown',async t=>{
 const f=await started(t);const checkpoint=f.store.checkpointBackup;let calls=0;f.store.checkpointBackup=async(...args)=>{if(calls++===0)throw Error('injected checkpoint write failure');return checkpoint(...args);};
 f.handles[0].finish(success(f.task));await flush();assert.equal(f.handles.length,1);await f.executor.stop();const r=await f.store.getRun(f.task.id,f.run.id);assert.equal(r.state,'succeeded');assert.equal(r.backup.state,'succeeded');assert.equal(r.retention.state,'skipped');assert.equal(f.handles.length,1);
});
test('scheduled admission uses policy current at atomic acceptance even when authorization awaited',async t=>{
 const f=await fixture(t,createExecutor);let source=await f.task({scheduled:true});
 const restore=await f.store.createTask({name:'Restore',type:'restore',targetId:f.target.id,config:{snapshot:`host/gui-${source.id}/2030-01-01T00:00:00Z`,archive:'data.pxar',destinationShareId:'restore',destination:'new'}},{creatorUid:0});await f.executor.submit(f.request(restore));await until(()=>f.handles.length===1);
 // Policy can change without changing execution identity, including at the
 // asynchronous store admission boundary after source authorization.
 const admit=f.store.admitRun;let injected=false;
 f.store.admitRun=async(request,options)=>{if(!injected){injected=true;source=await f.store.saveRetention(source.id,rules,source.expectedRevision);}return admit(request,options);};
 const run=await f.executor.submit(f.request(source,'schedule'));assert.equal(run.state,'skipped');assert.equal(run.detail,'operation_busy');assert.deepEqual(run.retention.policy,rules);assert.equal(f.handles.length,1);
});
test('backup success cannot become durable after total deadline and must not launch prune',async t=>{
 const f=await started(t,{timeout:5});const checkpoint=f.store.checkpointBackup;let delayed=false;
 f.store.checkpointBackup=async(...args)=>{if(!delayed){delayed=true;await f.advance(5000);}return checkpoint(...args);};
 f.handles[0].finish(success(f.task));await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const run=await f.store.getRun(f.task.id,f.run.id);assert.equal(run.state,'timed_out');assert.equal(run.backup,undefined);assert.equal(f.handles.length,1);
});
test('replace accepted before old success acknowledgement retains cancellation after proven exit',async t=>{
 const f=await started(t,{policy:'replace'});const admit=f.store.admitRun;let intercepted=false;
 f.store.admitRun=async(...args)=>{const accepted=await admit(...args);if(!intercepted){intercepted=true;f.handles[0].finish(success(f.task));await flush();}return accepted;};
 const next=await f.executor.submit(f.request(f.task));await flush();assert.equal((await f.store.getRun(f.task.id,f.run.id)).state,'cancelled');await until(()=>f.handles.length===2);assert.equal((await f.store.getRun(f.task.id,next.id)).state,'running');
 const other=await f.store.createTask({name:'Other',type:'backup',targetId:f.target.id,config:{shareId:'other',source:''}},{creatorUid:0});await f.executor.submit(f.request(other));await until(()=>f.handles.length===3);
});
test('successful worker reply after deadline is timed out even before timer callback runs',async t=>{
 const f=await started(t,{timeout:5});f.clock.now=()=>Date.parse(f.run.deadlineAt);f.handles[0].finish(success(f.task));await until(async()=>!['running','stopping'].includes((await f.store.getRun(f.task.id,f.run.id)).state));const run=await f.store.getRun(f.task.id,f.run.id);assert.equal(run.state,'timed_out');assert.equal(run.backup,undefined);assert.equal(f.handles.length,1);
});
test('scheduled retention conflict with manual snapshot deletion persists skipped occurrence exactly once',async t=>{
 const f=await fixture(t,createExecutor),task=await f.task({scheduled:true,retention:rules});const resource=JSON.stringify(['pbs.example.test',8007,'main','','host',task.config.backupId]);let release,entered;
 const gate=new Promise(r=>release=r),ready=new Promise(r=>entered=r);const deletion=f.executor.withSnapshotMutation(resource,async()=>{entered();await gate;});await ready;
 try{const request=f.request(task,'schedule');const run=await f.executor.submit(request);assert.equal(run.state,'skipped');assert.equal(run.detail,'operation_busy');const duplicate=await f.executor.submit(request);assert.equal(duplicate.id,run.id);assert.equal((await f.store.listRuns(task.id)).length,1);assert.equal(f.handles.length,0);const saved=(await f.store.listTasks({canonical:true})).find(t=>t.id===task.id);assert.equal(saved.scheduleCheckpoint.runId,run.id);}finally{release();await deletion;}
});
