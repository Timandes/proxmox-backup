import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {dockerRecord,assertDockerRecord} from '../artifacts.mjs';

test('stale Docker runtime modules are rejected even when upstream files match',async t=>{
  const root=await realpath(await mkdtemp('/tmp/pb-artifact-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(root+'/docker');
  await writeFile(root+'/docker/context-files.json',JSON.stringify({verified:['docker/entrypoint.mjs']}));
  await writeFile(root+'/docker/entrypoint.mjs','old runtime');const recorded=await dockerRecord(root);
  await writeFile(root+'/docker/entrypoint.mjs','new runtime');
  await assert.rejects(()=>assertDockerRecord(root,recorded),/stale|mismatch/i);
});
