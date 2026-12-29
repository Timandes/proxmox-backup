import assert from 'node:assert/strict';
import {readFile,writeFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {X509Certificate,createHash} from 'node:crypto';
import {runCli} from '../../proxmox-backup-cli.mjs';

const base=process.env.PB_TEST_APP_URL??'http://app:4173',prefix='/app/proxmox-backup/api/';
let csrf='';
async function request(path,{method='GET',body,expected}={}){
  const response=await fetch(base+prefix+path,{method,headers:method==='GET'?{}:{Origin:base,'Content-Type':'application/json','X-PB-CSRF':csrf},body:method==='GET'?undefined:JSON.stringify(body)});
  if(path==='status')csrf=response.headers.get('X-PB-CSRF')??'';
  const value=await response.json();
  assert.equal(response.status,expected??(method==='GET'?200:200),`${path}: ${JSON.stringify(value)}`);
  return value;
}
async function waitFor(fn,label,timeout=90000){
  const end=Date.now()+timeout;while(Date.now()<end){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,250));}throw new Error('Timed out: '+label);
}
async function finished(taskId,run){
  const value=await waitFor(async()=>{const {run:value}=await request(`tasks/${taskId}/runs/${run.id}`);return ['queued','running','stopping'].includes(value.state)?undefined:value;},'run '+run.id);
  assert.equal(value.state,'succeeded',JSON.stringify(value));return value;
}
const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
const taskById=async id=>(await request('tasks')).tasks.find(t=>t.id===id);

const status=await request('status');assert.equal(status.cli.state,'ready',JSON.stringify(status));assert.equal(status.cli.version,'4.0.11');
assert.match(csrf,/^[a-f0-9]{64}$/);
assert.equal((await fetch(base+'/healthz')).status,200);
assert.match(await (await fetch(base+'/app/proxmox-backup/')).text(),/<html/);

if(process.argv.includes('--verify-restart')){
  const saved=JSON.parse(await readFile('/fixture/results/receipt.json','utf8'));
  const target=(await request('targets')).targets.find(t=>t.id===saved.targetId);
  assert.equal(target.credentialConfigured,true);assert.equal(JSON.stringify(target).includes('local-isolated-acceptance-password'),false);
  const task=await taskById(saved.taskId);assert(task);assert.equal(task.config.shareId,saved.shareId);
  const runs=(await request(`tasks/${task.id}/runs`)).runs;
  for(const id of saved.runIds)assert(runs.some(r=>r.id===id&&r.state==='succeeded'));
  await request(`targets/${target.id}/test`,{method:'POST',body:{expectedRevision:target.revision}});
  const {run}=await request(`tasks/${task.id}/run`,{method:'POST',expected:202,body:{expectedRevision:task.expectedRevision}});await finished(task.id,run);
  const retentionReceipt=JSON.parse(await readFile('/fixture/results/retention-receipt.json','utf8'));
  const retained=await taskById(retentionReceipt.taskId);assert.deepEqual(retained.retention,retentionReceipt.policy);
  const savedCleanup=(await request(`tasks/${retained.id}/runs`)).runs.find(r=>r.id===retentionReceipt.runId);assert.equal(savedCleanup.backup.state,'succeeded');assert.equal(savedCleanup.retention.state,'succeeded');
  const afterRestart=await finished(retained.id,(await request(`tasks/${retained.id}/run`,{method:'POST',expected:202,body:{expectedRevision:retained.expectedRevision}})).run);assert.equal(afterRestart.retention.state,'succeeded');
  const limitedHistory=(await request(`tasks/${retentionReceipt.limitedTaskId}/runs`)).runs;assert(limitedHistory.some(r=>r.state==='succeeded'&&r.retention.state==='failed'&&r.retention.detail==='cli_permission_denied'));
  console.log('PASS restart: retention policy, backup checkpoint, cleanup success and permission warning survive; native prune succeeds again');
  console.log('PASS restart: target, saved credential, stable share ID, tasks and history preserved; real backup succeeded again');
}else{
  const {shares}=await request('shares');assert.equal(shares.length,2,JSON.stringify(shares));
  const source=shares.find(s=>s.label==='source'),destination=shares.find(s=>s.label==='restore');
  assert(source?.readable&&!source.writable);assert(destination?.writable);
  const fingerprint=new X509Certificate(await readFile('/fixture/certs/proxy.pem')).fingerprint256.toLowerCase();
  const namespace='docker-acceptance';
  const credentials={host:'pbs',port:8007,datastore:'acceptance',namespace,authMethod:'password',username:'acceptance@pbs',secret:'local-isolated-acceptance-password',fingerprint};
  const cli=command=>runCli('/usr/local/bin/proxmox-backup-client',[...command,'--repository','acceptance@pbs@pbs:8007:acceptance'],credentials,{credential:credentials.secret,remainingMs:()=>30000,tempDir:'/tmp'});
  await cli(['namespace','create',namespace]);
  let {target}=await request('targets',{method:'POST',expected:201,body:credentials});
  assert.equal(target.name,'pbs:8007/'+namespace);
  assert.equal(JSON.stringify(target).includes('local-isolated-acceptance-password'),false);
  await request(`targets/${target.id}/test`,{method:'POST',body:{expectedRevision:target.revision}});
  let {task}=await request('tasks',{method:'POST',expected:201,body:{name:'Docker acceptance',type:'backup',targetId:target.id,config:{shareId:source.id,source:''}}});
  const rejected=await fetch(base+prefix+`tasks/${task.id}/run`,{method:'POST',headers:{Origin:'http://untrusted.invalid','Content-Type':'application/json'},body:JSON.stringify({expectedRevision:task.expectedRevision})});assert.equal(rejected.status,403);
  const {run}=await request(`tasks/${task.id}/run`,{method:'POST',expected:202,body:{expectedRevision:task.expectedRevision}});
  const backup=await finished(task.id,run);console.log('PASS real PBS backup with locked CLI and read-only mounted source');
  task=await taskById(task.id);
  const {snapshots}=await request(`tasks/${task.id}/snapshots`,{method:'POST',body:{expectedRevision:task.expectedRevision}});assert(snapshots.length>=1);
  const snapshot=snapshots[0];assert.deepEqual(snapshot.archives,['data.pxar']);
  const restore=await request(`tasks/${task.id}/restore`,{method:'POST',expected:202,body:{expectedRevision:task.expectedRevision,snapshot:snapshot.snapshot,archive:'data.pxar',shareId:destination.id,destination:'restored'}});
  await finished(restore.task.id,restore.run);
  for(const file of ['alpha.txt','binary.bin','nested/中文.txt'])assert.equal(sha(await readFile(join('/fixture/source',file))),sha(await readFile(join('/fixture/restore/restored',file))));
  console.log('PASS real PBS restore across filesystems, SHA-256 matches for text, binary and Unicode paths');
  // The same restore task must fail without changing any published file.
  const restoreTask=await taskById(restore.task.id);
  const repeat=await request(`tasks/${restoreTask.id}/run`,{method:'POST',expected:202,body:{expectedRevision:restoreTask.expectedRevision}});
  const conflict=await waitFor(async()=>{const {run:r}=await request(`tasks/${restoreTask.id}/runs/${repeat.run.id}`);return ['queued','running','stopping'].includes(r.state)?undefined:r;},'restore collision');
  assert.equal(conflict.state,'failed');assert.equal(conflict.detail,'target_exists');
  assert.equal(sha(await readFile('/fixture/source/alpha.txt')),sha(await readFile('/fixture/restore/restored/alpha.txt')));
  console.log('PASS restore collision rejected; existing files unchanged');
  task=await taskById(task.id);
  const schedule={enabled:true,mode:'cron',expression:'*/15 * * * * *',timeZone:'UTC'};
  ({task}=await request(`tasks/${task.id}/schedule`,{method:'POST',body:{expectedRevision:task.expectedRevision,schedule}}));
  const scheduled=await waitFor(async()=>{
    const {runs}=await request(`tasks/${task.id}/runs`);const done=runs.find(r=>r.trigger==='schedule'&&r.state==='succeeded');
    const failed=runs.find(r=>r.trigger==='schedule'&&['failed','expired','timed_out'].includes(r.state));if(failed)throw new Error(JSON.stringify(failed));return done;
  },'actual cron backup');
  assert(scheduled.scheduledAt);assert(scheduled.triggerKey);assert.equal(scheduled.executionUid,1000);
  task=await taskById(task.id);
  await request(`tasks/${task.id}/schedule`,{method:'POST',body:{expectedRevision:task.expectedRevision,schedule:{...schedule,enabled:false}}});
  console.log('PASS actual scheduler triggered real PBS backup; schedule disabled after acceptance');
  await waitFor(async()=>{const {runs}=await request(`tasks/${task.id}/runs`);return !runs.some(r=>['queued','running','stopping'].includes(r.state));},'scheduled group idle');
  task=await taskById(task.id);
  const guards=[];
  const {target:rootTarget}=await request('targets',{method:'POST',expected:201,body:{...credentials,namespace:'',name:'Root namespace control'}});
  for(const [name,targetId] of [['Same namespace control',target.id],['Root namespace control',rootTarget.id]]){
    const {task:guard}=await request('tasks',{method:'POST',expected:201,body:{name,type:'backup',targetId,config:{shareId:source.id,source:''}}});
    const {run:guardRun}=await request(`tasks/${guard.id}/run`,{method:'POST',expected:202,body:{expectedRevision:guard.expectedRevision}});await finished(guard.id,guardRun);
    const current=await taskById(guard.id);guards.push({task:current,snapshots:(await request(`tasks/${guard.id}/snapshots`,{method:'POST',body:{expectedRevision:current.expectedRevision}})).snapshots});
  }
  const body=()=>({snapshot:snapshot.snapshot,expectedRevision:task.expectedRevision});
  await request(`tasks/${task.id}/snapshots/delete`,{method:'POST',expected:400,body:{...body(),snapshot:guards[0].snapshots[0].snapshot}});
  await cli(['snapshot','protected','update',snapshot.snapshot,'true','--ns',namespace]);
  const protectedRows=(await request(`tasks/${task.id}/snapshots`,{method:'POST',body:{expectedRevision:task.expectedRevision}})).snapshots;
  assert(protectedRows.find(s=>s.snapshot===snapshot.snapshot)?.protected);
  const protectedResult=await request(`tasks/${task.id}/snapshots/delete`,{method:'POST',expected:409,body:body()});assert.equal(protectedResult.error,'snapshot_protected');
  // Fixture setup only: the product never removes protection on its own.
  await cli(['snapshot','protected','update',snapshot.snapshot,'false','--ns',namespace]);
  ({target}=await request(`targets/${target.id}`,{method:'POST',body:{...credentials,name:target.name,username:'reader@pbs',secret:'local-isolated-reader-password',expectedRevision:target.revision}}));
  task=await taskById(task.id);
  const denied=await request(`tasks/${task.id}/snapshots/delete`,{method:'POST',expected:502,body:body()});assert.equal(denied.error,'cli_permission_denied');
  ({target}=await request(`targets/${target.id}`,{method:'POST',body:{...credentials,name:target.name,expectedRevision:target.revision}}));task=await taskById(task.id);
  let before=(await request(`tasks/${task.id}/snapshots`,{method:'POST',body:{expectedRevision:task.expectedRevision}})).snapshots;
  assert(before.length>=2);const historyCount=(await request(`tasks/${task.id}/runs`)).runs.length;
  const deleted=await request(`tasks/${task.id}/snapshots/delete`,{method:'POST',body:body()});assert.deepEqual(deleted,{deleted:true,snapshot:snapshot.snapshot});
  let remaining=(await request(`tasks/${task.id}/snapshots`,{method:'POST',body:{expectedRevision:task.expectedRevision}})).snapshots;
  assert.deepEqual(remaining,before.filter(s=>s.snapshot!==snapshot.snapshot));
  for(const guard of guards){const current=await taskById(guard.task.id);assert.deepEqual((await request(`tasks/${current.id}/snapshots`,{method:'POST',body:{expectedRevision:current.expectedRevision}})).snapshots,guard.snapshots);}
  for(const row of remaining)await request(`tasks/${task.id}/snapshots/delete`,{method:'POST',body:{snapshot:row.snapshot,expectedRevision:task.expectedRevision}});
  assert.deepEqual((await request(`tasks/${task.id}/snapshots`,{method:'POST',body:{expectedRevision:task.expectedRevision}})).snapshots,[]);
  assert.equal((await request(`tasks/${task.id}/runs`)).runs.length,historyCount);assert(await taskById(task.id));
  for(const file of ['alpha.txt','binary.bin','nested/中文.txt'])assert.equal(sha(await readFile(join('/fixture/source',file))),sha(await readFile(join('/fixture/restore/restored',file))));
  console.log('PASS namespace isolation, protected/permission rejection, exact and last snapshot deletion; other groups, history and source hashes preserved');

  // Retention uses only disposable synthetic groups, never an external server.
  const {task:retentionTask}=await request('tasks',{method:'POST',expected:201,body:{name:'Retention acceptance',type:'backup',targetId:target.id,config:{shareId:source.id,source:''}}});
  for(let i=0;i<4;i++){
    const current=await taskById(retentionTask.id);await finished(current.id,(await request(`tasks/${current.id}/run`,{method:'POST',expected:202,body:{expectedRevision:current.expectedRevision}})).run);
    await new Promise(r=>setTimeout(r,1100));
  }
  let retentionCurrent=await taskById(retentionTask.id);
  const listRetention=async()=>(await request(`tasks/${retentionTask.id}/snapshots`,{method:'POST',body:{expectedRevision:(await taskById(retentionTask.id)).expectedRevision}})).snapshots;
  const originalRows=await listRetention();assert.equal(originalRows.length,4);
  const oldest=[...originalRows].sort((a,b)=>a.snapshot.localeCompare(b.snapshot))[0];
  await cli(['snapshot','protected','update',oldest.snapshot,'true','--ns',namespace]);
  const child=namespace+'/child';await cli(['namespace','create',child]);
  await cli(['backup','data.pxar:/fixture/source','--backup-type','host','--backup-id',retentionTask.config.backupId,'--backup-time',String(Math.floor(Date.now()/1000)-60),'--crypt-mode','none','--ns',child]);
  const groupRows=ns=>runCli('/usr/local/bin/proxmox-backup-client',['snapshot','list','host/'+retentionTask.config.backupId,'--repository','acceptance@pbs@pbs:8007:acceptance','--ns',ns,'--output-format','json'],credentials,{credential:credentials.secret,remainingMs:()=>30000,tempDir:'/tmp',json:true});
  const childBefore=await groupRows(child);
  const policy={mode:'rules',keepLast:2};
  const preview=await request(`tasks/${retentionTask.id}/retention/preview`,{method:'POST',body:{expectedRevision:retentionCurrent.expectedRevision,retention:policy}});
  assert.equal(preview.rows.length,4);assert.equal(preview.summary.kept,3);assert.equal(preview.summary.removed,1);assert.equal(preview.summary.protected,1);
  assert.equal((await listRetention()).length,4,'dry-run must not delete');
  ({task:retentionCurrent}=await request(`tasks/${retentionTask.id}/retention`,{method:'POST',body:{expectedRevision:retentionCurrent.expectedRevision,retention:policy}}));
  const cleanup=await finished(retentionTask.id,(await request(`tasks/${retentionTask.id}/run`,{method:'POST',expected:202,body:{expectedRevision:retentionCurrent.expectedRevision}})).run);
  assert.equal(cleanup.backup.state,'succeeded');assert.equal(cleanup.retention.state,'succeeded',JSON.stringify(cleanup));assert.equal(cleanup.retention.summary.protected,1);
  const kept=await listRetention();assert.equal(kept.length,3);assert(kept.some(r=>r.snapshot===oldest.snapshot&&r.protected));
  assert.deepEqual(await groupRows(child),childBefore,'depth0 must preserve same group in child namespace');
  for(const guard of guards){const current=await taskById(guard.task.id);assert.deepEqual((await request(`tasks/${current.id}/snapshots`,{method:'POST',body:{expectedRevision:current.expectedRevision}})).snapshots,guard.snapshots);}
  const newest=[...kept].sort((a,b)=>b.snapshot.localeCompare(a.snapshot))[0];
  const retainedRestore=await request(`tasks/${retentionTask.id}/restore`,{method:'POST',expected:202,body:{expectedRevision:retentionCurrent.expectedRevision,snapshot:newest.snapshot,archive:'data.pxar',shareId:destination.id,destination:'retention-restored'}});await finished(retainedRestore.task.id,retainedRestore.run);
  for(const file of ['alpha.txt','binary.bin','nested/中文.txt'])assert.equal(sha(await readFile(join('/fixture/source',file))),sha(await readFile(join('/fixture/restore/retention-restored',file))));
  console.log('PASS native retention: dry-run, keepLast2 + protected, exact group and child namespace isolation, retained restore hashes');
  const rootControl=guards[1].task;let rootCurrent=await taskById(rootControl.id);
  ({task:rootCurrent}=await request(`tasks/${rootCurrent.id}/retention`,{method:'POST',body:{expectedRevision:rootCurrent.expectedRevision,retention:{mode:'rules',keepLast:1}}}));
  const rootCleanup=await finished(rootCurrent.id,(await request(`tasks/${rootCurrent.id}/run`,{method:'POST',expected:202,body:{expectedRevision:rootCurrent.expectedRevision}})).run);assert.equal(rootCleanup.retention.state,'succeeded');
  const {target:limitedTarget}=await request('targets',{method:'POST',expected:201,body:{...credentials,username:'backup-only@pbs',secret:'local-isolated-backup-only-password',name:'Backup-only acceptance'}});
  const {task:limitedTask}=await request('tasks',{method:'POST',expected:201,body:{name:'No prune privilege',type:'backup',targetId:limitedTarget.id,config:{shareId:source.id,source:''},retention:policy}});
  const deniedCleanup=await finished(limitedTask.id,(await request(`tasks/${limitedTask.id}/run`,{method:'POST',expected:202,body:{expectedRevision:limitedTask.expectedRevision}})).run);assert.equal(deniedCleanup.backup.state,'succeeded');assert.equal(deniedCleanup.retention.state,'failed');assert.equal(deniedCleanup.retention.detail,'cli_permission_denied');
  console.log('PASS root namespace native prune and backup-only ACL: backup succeeds, cleanup permission warning persists');
  ({task:retentionCurrent}=await request(`tasks/${retentionTask.id}/schedule`,{method:'POST',body:{expectedRevision:retentionCurrent.expectedRevision,schedule}}));
  const scheduledCleanup=await waitFor(async()=>{const {runs}=await request(`tasks/${retentionTask.id}/runs`);return runs.find(r=>r.trigger==='schedule'&&r.state==='succeeded');},'scheduled native prune');assert.equal(scheduledCleanup.retention.state,'succeeded');
  retentionCurrent=await taskById(retentionTask.id);await request(`tasks/${retentionTask.id}/schedule`,{method:'POST',body:{expectedRevision:retentionCurrent.expectedRevision,schedule:{...schedule,enabled:false}}});
  console.log('PASS actual Cron backup followed by native prune');
  await writeFile('/fixture/results/retention-receipt.json',JSON.stringify({taskId:retentionTask.id,runId:cleanup.id,policy,limitedTaskId:limitedTask.id}));
  await writeFile('/fixture/results/receipt.json',JSON.stringify({targetId:target.id,taskId:task.id,shareId:source.id,runIds:[backup.id,scheduled.id],restoreTaskId:restore.task.id},null,2));
  const tree=await readdir('/fixture/restore');assert.deepEqual(tree.sort(),['restored','retention-restored'].sort(),'no leftover restore workspaces');
  console.log('PASS no leftover restore staging directories');
}
