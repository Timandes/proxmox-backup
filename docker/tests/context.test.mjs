import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {getContextFiles} from '../context.mjs';

test('exact context allowlist excludes untracked private files under any directory',async t=>{
  const root=await realpath(await mkdtemp('/tmp/pb-context-'));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(root+'/docker');
  await writeFile(root+'/original.mjs','original');
  await writeFile(root+'/docker/upstream.json',JSON.stringify({files:[{path:'original.mjs',mode:'100644',sha256:createHash('sha256').update('original').digest('hex')}]}));
  await writeFile(root+'/docker/context-files.json',JSON.stringify({files:['docker/context-files.json','docker/upstream.json','docker/entrypoint.mjs']}));
  await writeFile(root+'/docker/entrypoint.mjs','entry');
  for(const name of ['private.key','private.p12','private.pfx','private.db','private.sqlite','notes.txt']){
    await writeFile(root+'/'+name,'SYNTHETIC PRIVATE MATERIAL');await writeFile(root+'/docker/'+name,'SYNTHETIC PRIVATE MATERIAL');
  }
  assert.deepEqual(await getContextFiles(root),['docker/context-files.json','docker/entrypoint.mjs','docker/upstream.json','original.mjs']);
});
