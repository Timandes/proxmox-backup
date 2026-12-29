import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,access} from 'node:fs/promises';
const subject=await import('./proxmox-backup-prune.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e;});
const backupId='gui-12345678-1234-1234-1234-123456789abc';
const row={'backup-type':'host','backup-id':backupId,'backup-time':1767225600,keep:true,protected:true};
async function fixture(t,rows=[row,{...row,'backup-time':1767225601,keep:false,protected:false}]){
 const dir=await mkdtemp('/tmp/pb-prune-');t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(dir+'/rows',JSON.stringify(rows));
 const cliPath=dir+'/cli';await writeFile(cliPath,`#!${process.execPath}
import fs from 'node:fs';import assert from 'node:assert/strict';
const d=${JSON.stringify(dir)},a=process.argv.slice(2);if(a.includes('--max-depth')){console.error("parameter verification failed - max-depth: schema does not allow additional properties");process.exit(255);}assert.equal(fs.readFileSync(3,'utf8').trim(),'synthetic-private');assert.equal(process.env.PBS_PASSWORD,undefined);
if(a[0]==='prune')fs.writeFileSync(d+'/args',JSON.stringify(a));if(a[0]==='prune'&&!a.includes('--dry-run'))fs.writeFileSync(d+'/submitted','yes');
if(a[0]==='snapshot'&&fs.existsSync(d+'/after-error')){console.error('permission check failed');process.exit(1);}
if(fs.existsSync(d+'/error')){console.error(fs.readFileSync(d+'/error','utf8'));process.exit(1);}
const text=fs.readFileSync(d+'/rows','utf8');if(a[0]==='prune'&&text==='[]'){console.error('Error: ENOENT: No such file or directory');process.exit(255);}console.log(text);
if(a[0]==='prune'&&!a.includes('--dry-run')&&!fs.existsSync(d+'/partial')){try{const rows=JSON.parse(text);if(Array.isArray(rows))fs.writeFileSync(d+'/rows',JSON.stringify(rows.filter(r=>r.keep)));}catch{}}
`,{mode:0o700});
 return {dir,plan:{backupId,policy:{mode:'rules',keepLast:2},connection:{host:'backup.example.test',port:8007,datastore:'main',namespace:'lab/source',authMethod:'password',username:'tester@pbs'},credential:'synthetic-private',runtime:{cliPath,workRoot:dir}},options:{remainingMs:()=>5000}};
}
test('native prune freezes exact group, all rules, namespace, non-recursive group endpoint and private credential',async t=>{
 assert.equal(typeof subject.pruneBackupGroup,'function');const f=await fixture(t);f.plan.policy={mode:'rules',keepLast:2,keepHourly:3,keepDaily:4,keepWeekly:5,keepMonthly:6,keepYearly:7};
 assert.deepEqual(await subject.pruneBackupGroup(f.plan,f.options),{summary:{kept:1,removed:1,protected:1}});
 assert.deepEqual(JSON.parse(await readFile(f.dir+'/args')),['prune','host/'+backupId,'--repository','tester@pbs@backup.example.test:8007:main','--ns','lab/source','--keep-last','2','--keep-hourly','3','--keep-daily','4','--keep-weekly','5','--keep-monthly','6','--keep-yearly','7','--output-format','json']);
});
test('preview is native dry-run, root omits namespace, keep-all never invokes CLI',async t=>{
 assert.equal(typeof subject.previewRetention,'function');const f=await fixture(t);f.plan.connection.namespace='';const r=await subject.previewRetention(f.plan,f.options);
 assert.equal(r.rows.length,2);assert.deepEqual(r.summary,{kept:1,removed:1,protected:1});await assert.rejects(access(f.dir+'/submitted'));
 const args=JSON.parse(await readFile(f.dir+'/args'));assert(!args.includes('--ns'));assert(args.includes('--dry-run'));
 const other=await fixture(t);assert.deepEqual(await subject.previewRetention({...other.plan,policy:{mode:'keep-all'}},other.options),{skipped:true,reason:'keep_all'});await assert.rejects(access(other.dir+'/args'));
});
test('whole result validation rejects cross-group, invalid timestamp, duplicate and inconsistent protection',async t=>{
 assert.equal(typeof subject.previewRetention,'function');
 for(const rows of [[{...row,'backup-id':'other'}],[{...row,'backup-time':0}],[row,row],[{...row,keep:false}],[{...row,keep:'yes'}],[{...row,protected:1}]]){
  const f=await fixture(t,rows);await assert.rejects(subject.previewRetention(f.plan,f.options),{code:'cli_failed'});
 }
 const large=await fixture(t,Array.from({length:1001},(_,i)=>({...row,'backup-time':row['backup-time']+i})));assert.equal((await subject.previewRetention(large.plan,large.options)).rows.length,1001);
});
test('native explicit rejection is failed; lost or malformed acknowledgement is uncertain after submission',async t=>{
 assert.equal(typeof subject.pruneBackupGroup,'function');
 for(const [message,code] of [['permission check failed','cli_permission_denied'],['authentication failed','cli_auth_failed'],['unable to acquire lock','cli_lock_failed'],['connection reset by peer','prune_uncertain'],['TLS error while reading response','prune_uncertain']]){const f=await fixture(t);await writeFile(f.dir+'/error',message);await assert.rejects(subject.pruneBackupGroup(f.plan,f.options),{code});}
 for(const payload of ['{broken','{}',' '.repeat(4*1024*1024+1)]){const f=await fixture(t);await writeFile(f.dir+'/rows',payload);await assert.rejects(subject.pruneBackupGroup(f.plan,f.options),{code:'prune_uncertain'});}
});
test('native success with a failed removal is reconciled as uncertain without retry',async t=>{
 const f=await fixture(t);await writeFile(f.dir+'/partial','yes');await assert.rejects(subject.pruneBackupGroup(f.plan,f.options),{code:'prune_uncertain'});
});
test('post-prune verification failure cannot be mistaken for an explicit prune rejection',async t=>{
 const f=await fixture(t);await writeFile(f.dir+'/after-error','yes');await assert.rejects(subject.pruneBackupGroup(f.plan,f.options),{code:'prune_uncertain'});
});
test('preview of a missing or empty remote group returns an empty result without prune',async t=>{
 for(const namespace of ['', 'lab/source']){
  const f=await fixture(t,[]);f.plan.connection.namespace=namespace;
  assert.deepEqual(await subject.previewRetention(f.plan,f.options),{rows:[],summary:{kept:0,removed:0,protected:0}});
  await assert.rejects(access(f.dir+'/args'));await assert.rejects(access(f.dir+'/submitted'));
 }
});
test('mutating prune must not hide a group disappearing after successful backup',async t=>{
 const f=await fixture(t,[]);await assert.rejects(subject.pruneBackupGroup(f.plan,f.options),{code:'prune_uncertain'});
});
