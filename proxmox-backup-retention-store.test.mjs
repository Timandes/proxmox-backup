import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,chmod,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createStateStore} from './proxmox-backup-store.mjs';
import {validateTask} from './proxmox-backup-model.mjs';
import {upgradeRetentionStore} from './proxmox-backup-retention-upgrade.mjs';

const connection={name:'Synthetic',host:'fixture.invalid',port:8007,datastore:'main',namespace:'lab',authMethod:'password',username:'fixture@pbs',secret:'synthetic-test-secret'};
async function fixture(t){
 const dir=await mkdtemp('/tmp/pb-retention-store-');await chmod(dir,0o700);t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createStateStore({stateDir:dir});await store.init();t.after(()=>store.close());
 const target=await store.createTarget(connection);
 const input={name:'Synthetic',type:'backup',targetId:target.id,config:{shareId:'source',source:''}};
 const task=await store.createTask(input,{creatorUid:1000});
 return {dir,store,target,task,input};
}
test('backup retention is defaulted, CAS guarded, durable and independent of backup execution identity',async t=>{
 const f=await fixture(t),before=await f.store.resolveTask(f.task.id,{canonical:true});
 assert.deepEqual(before.task.retention,{mode:'keep-all'});
 const changed=await f.store.saveRetention(f.task.id,{mode:'rules',keepLast:7},before.task.expectedRevision);
 assert.notEqual(changed.expectedRevision,before.task.expectedRevision);
 assert.equal(changed.executionRevision,before.task.executionRevision);
 assert.equal((await f.store.resolveTask(f.task.id)).configurationKey,before.configurationKey);
 await assert.rejects(f.store.saveRetention(f.task.id,{mode:'keep-all'},before.task.expectedRevision),{code:'task_changed'});
 const edited=await f.store.updateTask(f.task.id,{...f.input,name:'Renamed',expectedRevision:changed.expectedRevision});
 assert.deepEqual(edited.retention,{mode:'rules',keepLast:7},'omitted policy must not reset saved rules');
 await f.store.close();const reopened=createStateStore({stateDir:f.dir});t.after(()=>reopened.close());
 assert.deepEqual((await reopened.listTasks())[0].retention,{mode:'rules',keepLast:7});
 assert.equal(JSON.stringify(await reopened.listTasks()).includes(connection.secret),false);
});
test('task API accepts rules only for backup and rejects restore retention',async t=>{
 const f=await fixture(t);
 assert.deepEqual(validateTask({...f.input,retention:{mode:'rules',keepDaily:7,keepWeekly:4}}).retention,{mode:'rules',keepDaily:7,keepWeekly:4});
 const restore={name:'Restore',type:'restore',targetId:f.target.id,config:{snapshot:`host/gui-${f.task.id}/2030-01-01T00:00:00Z`,archive:'data.pxar',destinationShareId:'restore',destination:'new'}};
 assert.throws(()=>validateTask({...restore,retention:{mode:'keep-all'}}),{code:'invalid_retention'});
 const task=await f.store.createTask(restore,{creatorUid:1000});
 assert.equal(Object.hasOwn(task,'retention'),false);
 await assert.rejects(f.store.saveRetention(task.id,{mode:'rules',keepLast:1},task.expectedRevision),{code:'invalid_retention'});
});
test('v2 store migrates with a private backup while targets, histories and groups survive',async t=>{
 const f=await fixture(t);await f.store.close();
 const {DatabaseSync}=await import('node:sqlite'),file=join(f.dir,'workflow.sqlite');
 const db=new DatabaseSync(file);db.exec('PRAGMA user_version=2; ALTER TABLE tasks DROP COLUMN retention;');db.close();
 const before=await readFile(file),store=createStateStore({stateDir:f.dir});t.after(()=>store.close());
 const tasks=await store.listTasks();assert.deepEqual(tasks[0].retention,{mode:'keep-all'});assert.equal(tasks[0].config.backupId,f.task.config.backupId);
 assert.equal((await store.resolveTarget(f.target.id)).secret,connection.secret);
 const backup=(await readdir(f.dir)).find(n=>n.startsWith('.workflow-v2-')&&n.endsWith('.sqlite'));assert(backup);
 const saved=new DatabaseSync(join(f.dir,backup),{readOnly:true});assert.equal(saved.prepare('PRAGMA user_version').get().user_version,2);assert.equal(saved.prepare('SELECT count(*) AS n FROM tasks').get().n,1);saved.close();
 assert(before.length>0);
});
async function active(f,policy={mode:'rules',keepLast:2}){
 const task=await f.store.saveRetention(f.task.id,policy,f.task.expectedRevision);
 const resolved=await f.store.resolveTask(task.id),now='2030-01-01T00:00:00.000Z';
 const {run}=await f.store.admitRun({taskId:task.id,trigger:'manual',triggeredByUid:1000,expectedRevision:task.expectedRevision},
  {now,requestedAt:now,deadlineAt:'2030-01-01T00:30:00.000Z',executionUid:1000,configurationKey:resolved.configurationKey});
 await f.store.claimRun(run.id,{now});
 return {task,run,checkpoint:{snapshot:`host/gui-${task.id}/2030-01-01T00:00:01Z`,archive:'data.pxar',finishedAt:'2030-01-01T00:00:02.000Z'}};
}
test('success checkpoint and prune intention are durable, ordered and immutable',async t=>{
 const f=await fixture(t),a=await active(f);
 assert.deepEqual(a.run.retention,{policy:{mode:'rules',keepLast:2},state:'pending'});
 await assert.rejects(f.store.startRetention(a.run.id,'2030-01-01T00:00:01.000Z'),{code:'invalid_run'});
 const cp=await f.store.checkpointBackup(a.run.id,a.checkpoint);assert.equal(cp.backup.state,'succeeded');assert.equal(cp.snapshot,a.checkpoint.snapshot);
 await assert.rejects(f.store.checkpointBackup(a.run.id,{...a.checkpoint,snapshot:`host/gui-${f.task.id}/2030-01-01T00:00:03Z`}),{code:'invalid_run'});
 const started=await f.store.startRetention(a.run.id,'2030-01-01T00:00:03.000Z');assert.equal(started.retention.state,'running');
 await assert.rejects(f.store.settleRun(a.run.id,{expectedStates:['running'],patch:{state:'failed',finishedAt:'2030-01-01T00:00:04.000Z'}}),{code:'invalid_run'});
 await assert.rejects(f.store.settleRun(a.run.id,{expectedStates:['running'],patch:{state:'succeeded',finishedAt:'2030-01-01T00:00:04.000Z',retention:{...started.retention,policy:{mode:'rules',keepLast:1},state:'failed'}}}),{code:'invalid_run'});
 const done=await f.store.settleRun(a.run.id,{expectedStates:['running'],patch:{state:'succeeded',finishedAt:'2030-01-01T00:00:04.000Z',retention:{...started.retention,state:'failed',detail:'cli_permission_denied',finishedAt:'2030-01-01T00:00:04.000Z'}}});
 assert.equal(done.state,'succeeded');assert.equal(done.backup.snapshot,a.checkpoint.snapshot);assert.equal(done.retention.detail,'cli_permission_denied');
});
test('startup distinguishes committed backup before and after prune intention without replay',async t=>{
 for(const start of [false,true]){
  const f=await fixture(t),a=await active(f);await f.store.checkpointBackup(a.run.id,a.checkpoint);
  if(start)await f.store.startRetention(a.run.id,'2030-01-01T00:00:03.000Z');
  await f.store.close();const store=createStateStore({stateDir:f.dir});t.after(()=>store.close());
  const run=(await store.listRuns(f.task.id))[0];assert.equal(run.state,'succeeded');assert.equal(run.backup.snapshot,a.checkpoint.snapshot);
  assert.equal(run.retention.state,start?'uncertain':'skipped');assert.equal(run.retention.detail,'operation_interrupted');
 }
});
test('v2 retention migration failure leaves original schema, rows and version intact',async t=>{
 const f=await fixture(t);await f.store.close();const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(join(f.dir,'workflow.sqlite'));t.after(()=>db.close());
 db.exec('PRAGMA user_version=2; ALTER TABLE tasks DROP COLUMN retention;');
 const before=db.prepare('SELECT * FROM tasks').all();
 await assert.rejects(upgradeRetentionStore({database:db,stateDir:f.dir,failpoint:stage=>{if(stage==='after_column')throw Error('injected migration fault');}}),/injected/);
 assert.equal(db.prepare('PRAGMA user_version').get().user_version,2);assert.deepEqual(db.prepare('SELECT * FROM tasks').all(),before);
});
