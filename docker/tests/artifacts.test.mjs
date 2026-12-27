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

test('artifact verification accepts deliberate source iteration but detects source changes after build',async t=>{
 const {recordArtifact,verifyArtifact}=await import('../artifacts.mjs');
 const root=await realpath(await mkdtemp('/tmp/pb-source-artifact-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await mkdir(root+'/docker');await mkdir(root+'/bin');
 for(const name of ['pb-cli','pb-publish','pb-cleanup','pb-run'])await writeFile(root+'/bin/'+name,'synthetic helper');
 await writeFile(root+'/app.mjs','current feature');
 await writeFile(root+'/docker/upstream.json',JSON.stringify({commit:'historical-import',files:[{path:'app.mjs',mode:'100644',sha256:'0'.repeat(64)}]}));
 await writeFile(root+'/docker/project-files.json',JSON.stringify({files:['app.mjs']}));
 await writeFile(root+'/docker/context-files.json',JSON.stringify({files:['docker/context-files.json','docker/project-files.json','docker/upstream.json'],verified:['docker/context-files.json']}));
 const record=await recordArtifact(root,{cli:false});await writeFile(root+'/docker/build-artifacts.json',JSON.stringify(record));
 assert.equal((await verifyArtifact(root)).upstream,'historical-import');
 await writeFile(root+'/app.mjs','unbuilt later change');await assert.rejects(()=>verifyArtifact(root),/mismatch/i);
});
