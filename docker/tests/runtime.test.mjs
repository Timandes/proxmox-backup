import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {startRuntime} from '../runtime.mjs';

test('Linux runtime uses unchanged API, exclusively owns data and closes cleanly',{skip:process.platform!=='linux'||process.getuid()===0},async t=>{
  const dir=await mkdtemp('/tmp/pb-runtime-test-');t.after(()=>rm(dir,{recursive:true,force:true}));
  const dataDir=join(dir,'data');await mkdir(dataDir,{mode:0o700});
  const options={dataDir,cliPath:'/usr/bin/true',host:'127.0.0.1',port:0};
  const app=await startRuntime(options);t.after(()=>app.close());const base='http://127.0.0.1:'+app.port;
  const response=await fetch(base+'/app/proxmox-backup/api/tasks');assert.equal(response.status,200);assert.deepEqual(await response.json(),{tasks:[]});
  assert.equal((await fetch(base+'/healthz')).status,200);
  await assert.rejects(()=>startRuntime(options),/owned|locked/);
  assert.equal((await lstat(join(dataDir,'workflow'))).mode&0o777,0o700);
  await app.close();await app.close();
  const again=await startRuntime(options);await again.close();
});
test('invalid data and overlapping share roots fail before starting',{skip:process.platform!=='linux'||process.getuid()===0},async()=>{
  await assert.rejects(()=>startRuntime({dataDir:'/tmp/pb-missing-data-directory',cliPath:'/usr/bin/true'}));
  await assert.rejects(()=>startRuntime({dataDir:'/shares/data',shareRoot:'/shares',cliPath:'/usr/bin/true'}),/overlap/);
});
