import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,access} from 'node:fs/promises';
const subject=await import('./proxmox-backup-snapshots.mjs').catch(e=>{if(e.code==='ERR_MODULE_NOT_FOUND')return {};throw e;});
const backupId='gui-12345678-1234-1234-1234-123456789abc';
const snapshot='host/'+backupId+'/2026-01-01T00:00:00Z';
const connection={host:'backup.example.test',port:8007,datastore:'main',namespace:'lab/source',authMethod:'password',username:'tester@pbs'};
async function fixture(t,rows){
 const dir=await mkdtemp('/tmp/pb-forget-');t.after(()=>rm(dir,{recursive:true,force:true}));await writeFile(dir+'/rows.json',JSON.stringify(rows));
 const cliPath=dir+'/cli.mjs';await writeFile(cliPath,`#!${process.execPath}
import fs from 'node:fs';import assert from 'node:assert/strict';
const dir=${JSON.stringify(dir)},a=process.argv.slice(2),r=JSON.parse(fs.readFileSync(dir+'/rows.json'));
assert.equal(fs.readFileSync(3,'utf8').trim(),'synthetic-private-password');assert.equal(process.env.PBS_PASSWORD,undefined);
assert.deepEqual(a.slice(a.indexOf('--repository')),['--repository','tester@pbs@backup.example.test:8007:main','--ns','lab/source',...(a[1]==='forget'?[]:['--output-format','json'])]);
if(a[0]==='snapshot'&&a[1]==='list'){assert.equal(a[2],${JSON.stringify('host/'+backupId)});console.log(JSON.stringify(r));}
else if(a[0]==='snapshot'&&a[1]==='files')console.log(JSON.stringify([{filename:'data.pxar.didx'}]));
else if(a[0]==='snapshot'&&a[1]==='forget'){assert.equal(a[2],${JSON.stringify(snapshot)});fs.writeFileSync(dir+'/deleted',a[2]);if(fs.existsSync(dir+'/deny')){console.error('permission check failed private-password');process.exit(1);}fs.writeFileSync(dir+'/rows.json',JSON.stringify(r.filter(x=>x['backup-time']!==1767225600)));if(fs.existsSync(dir+'/lost')){console.error(fs.readFileSync(dir+'/lost','utf8'));process.exit(1);}}
else process.exit(5);
`,{mode:0o700});
 return {dir,plan:{backupId,snapshot,connection,credential:'synthetic-private-password',runtime:{cliPath,workRoot:dir}},options:{remainingMs:()=>5000}};
}
const row={'backup-type':'host','backup-id':backupId,'backup-time':1767225600,protected:false};
test('forget verifies exact current snapshot and deletes only it with saved namespace and private credentials',async t=>{
 assert.equal(typeof subject.forgetSnapshot,'function');const other={...row,'backup-time':1767225601};const f=await fixture(t,[row,other]);
 assert.deepEqual(await subject.forgetSnapshot(f.plan,f.options),{deleted:true,snapshot});
 assert.deepEqual(JSON.parse(await readFile(f.dir+'/rows.json')),[other]);
});
test('protected, missing and malformed snapshots never issue forget',async t=>{
 assert.equal(typeof subject.forgetSnapshot,'function');
 for(const [rows,patch,code] of [[[{...row,protected:true}],{},'snapshot_protected'],[[],{},'snapshot_not_found'],[[row],{snapshot:snapshot+'/extra'},'snapshot_not_allowed'],[[row],{snapshot:'host/'+backupId+'/2026-02-30T00:00:00Z'},'snapshot_not_allowed'],[[row],{snapshot:snapshot.replace('gui-','gui-other-')},'snapshot_not_allowed']]){
  const f=await fixture(t,rows);await assert.rejects(subject.forgetSnapshot({...f.plan,...patch},f.options),{code});await assert.rejects(access(f.dir+'/deleted'));
 }
});
test('snapshot listing includes protection state and permission diagnostics remain classified',async t=>{
 assert.equal(typeof subject.readSnapshots,'function');const f=await fixture(t,[{...row,protected:true}]);
 assert.deepEqual(await subject.readSnapshots(f.plan,f.options),[{snapshot,archives:['data.pxar'],protected:true}]);
 await writeFile(f.dir+'/rows.json',JSON.stringify([row]));await writeFile(f.dir+'/deny','1');await assert.rejects(subject.forgetSnapshot(f.plan,f.options),e=>e.code==='cli_permission_denied'&&!e.message.includes('private-password'));
});
test('remote resource keys include datastore namespace and group but ignore credential identity and host case',()=>{
 assert.equal(typeof subject.snapshotGroupResource,'function');
 const key=subject.snapshotGroupResource(connection,backupId);
 assert.equal(subject.snapshotGroupResource({...connection,host:connection.host.toUpperCase(),username:'different@pbs'},backupId),key);
 assert.notEqual(subject.snapshotGroupResource({...connection,namespace:'other'},backupId),key);
 assert.notEqual(subject.snapshotGroupResource({...connection,datastore:'other'},backupId),key);
 assert.notEqual(subject.snapshotGroupResource(connection,backupId+'other'),key);
});
test('connection reset or TLS failure after forget commit is uncertain and can be reconciled by querying',async t=>{
 for(const message of ['connection reset by peer','TLS error while reading response']){
  const f=await fixture(t,[row]);await writeFile(f.dir+'/lost',message);
  await assert.rejects(subject.forgetSnapshot(f.plan,f.options),{code:'snapshot_delete_uncertain'});
  assert.deepEqual(JSON.parse(await readFile(f.dir+'/rows.json')),[]);assert.deepEqual(await subject.readSnapshots(f.plan,f.options),[]);
 }
});
test('equivalent IPv6 and IPv4 literal forms share one remote resource key',()=>{
 const key=subject.snapshotGroupResource({...connection,host:'2001:db8::1'},backupId);
 assert.equal(subject.snapshotGroupResource({...connection,host:'2001:0db8:0:0:0:0:0:1'},backupId),key);
 assert.equal(subject.snapshotGroupResource({...connection,host:'2001:DB8:0::1'},backupId),key);
 assert.equal(subject.snapshotGroupResource({...connection,host:'127.0.0.1'},backupId),subject.snapshotGroupResource({...connection,host:'127.000.000.001'},backupId));
});
