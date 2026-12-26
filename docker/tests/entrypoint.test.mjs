import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

test('SIGTERM during initialization waits for the common cleanup path',async t=>{
  const root=await mkdtemp('/tmp/pb-entry-');t.after(()=>rm(root,{recursive:true,force:true}));
  const child=spawn(process.execPath,[fileURLToPath(new URL('./fixtures/initializing-entry.mjs',import.meta.url)),root],{stdio:'ignore'});t.after(()=>child.kill('SIGKILL'));
  const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
  const deadline=Date.now()+5000;
  for(;;){try{await readFile(root+'/started');break;}catch{if(Date.now()>deadline)throw Error('Entrypoint did not initialize');await new Promise(r=>setTimeout(r,20));}}
  child.kill('SIGTERM');await new Promise(r=>setTimeout(r,50));
  await writeFile(root+'/release','1');
  assert.deepEqual(await exited,{code:0,signal:null});
  assert.equal(await readFile(root+'/closed','utf8'),'closed');
});
