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

  await writeFile('/fixture/results/receipt.json',JSON.stringify({targetId:target.id,taskId:task.id,shareId:source.id,runIds:[backup.id,scheduled.id],restoreTaskId:restore.task.id},null,2));
  const tree=await readdir('/fixture/restore');assert.deepEqual(tree,['restored'],'no leftover restore workspaces');
  console.log('PASS no leftover restore staging directories');
}
