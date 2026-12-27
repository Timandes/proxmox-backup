import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath,symlink} from 'node:fs/promises';
import {getContextFiles} from '../context.mjs';

test('exact context allowlist excludes untracked private files under any directory',async t=>{
  const root=await realpath(await mkdtemp('/tmp/pb-context-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(root+'/docker');
  await writeFile(root+'/original.mjs','original');
  await writeFile(root+'/docker/project-files.json',JSON.stringify({files:['original.mjs']}));
  await writeFile(root+'/docker/context-files.json',JSON.stringify({files:['docker/context-files.json','docker/project-files.json','docker/entrypoint.mjs']}));
  await writeFile(root+'/docker/entrypoint.mjs','entry');
  for(const name of ['private.key','private.p12','private.pfx','private.db','private.sqlite','notes.txt']){
    await writeFile(root+'/'+name,'SYNTHETIC PRIVATE MATERIAL');await writeFile(root+'/docker/'+name,'SYNTHETIC PRIVATE MATERIAL');
  }
  assert.deepEqual(await getContextFiles(root),['docker/context-files.json','docker/entrypoint.mjs','docker/project-files.json','original.mjs']);
});

async function controlled(t){
 const root=await realpath(await mkdtemp('/tmp/pb-project-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(root+'/docker');
 await writeFile(root+'/app.mjs','iterated application');
 await writeFile(root+'/docker/context-files.json',JSON.stringify({files:['docker/context-files.json','docker/project-files.json']}));
 return {root,manifest:files=>writeFile(root+'/docker/project-files.json',JSON.stringify({files}))};
}
test('current source can iterate and include new shared modules independently of historical hashes',async t=>{
 const {root,manifest}=await controlled(t);await manifest(['app.mjs']);
 assert((await getContextFiles(root)).includes('app.mjs'));
 await writeFile(root+'/snapshots.mjs','new shared feature');await manifest(['app.mjs','snapshots.mjs']);
 assert((await getContextFiles(root)).includes('snapshots.mjs'));
});
test('current build manifest rejects escapes, private files and ambiguous paths',async t=>{
 const {root,manifest}=await controlled(t);
 for(const path of ['../outside.mjs','/app.mjs','a/../app.mjs','.env','state.sqlite','secret.key','docker/.local/private.mjs','node_modules/a.mjs','.git/config','*.mjs','a\\b']){
  await manifest([path]);await assert.rejects(()=>getContextFiles(root),/Invalid.*path/i,path);
 }
 await manifest(['app.mjs','app.mjs']);await assert.rejects(()=>getContextFiles(root),/Duplicate/);
 await symlink(root+'/app.mjs',root+'/link.mjs');await manifest(['link.mjs']);await assert.rejects(()=>getContextFiles(root),/Unsafe/);
});
