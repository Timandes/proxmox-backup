import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {startRuntime} from '../runtime.mjs';
import {createGatewayApp} from '../../proxmox-backup-gateway.mjs';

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
test('a proxy bind failure releases the data lock and background services',{skip:process.platform!=='linux'||process.getuid()===0},async t=>{
  const dir=await mkdtemp('/tmp/pb-bind-test-');t.after(()=>rm(dir,{recursive:true,force:true}));
  const a=join(dir,'a'),b=join(dir,'b');await mkdir(a,{mode:0o700});await mkdir(b,{mode:0o700});
  const first=await startRuntime({dataDir:a,cliPath:'/usr/bin/true',host:'127.0.0.1',port:0});t.after(()=>first.close());
  await assert.rejects(()=>startRuntime({dataDir:b,cliPath:'/usr/bin/true',host:'127.0.0.1',port:first.port}),{code:'EADDRINUSE'});
  const recovered=await startRuntime({dataDir:b,cliPath:'/usr/bin/true',host:'127.0.0.1',port:0});await recovered.close();
});
test('invalid data and overlapping share roots fail before starting',{skip:process.platform!=='linux'||process.getuid()===0},async()=>{
  await assert.rejects(()=>startRuntime({dataDir:'/tmp/pb-missing-data-directory',cliPath:'/usr/bin/true'}));
  await assert.rejects(()=>startRuntime({dataDir:'/shares/data',shareRoot:'/shares',cliPath:'/usr/bin/true'}),/overlap/);
});
test('scheduler startup that resolves in restarting state fails closed and releases the lock',{skip:process.platform!=='linux'||process.getuid()===0},async t=>{
  const dir=await mkdtemp('/tmp/pb-scheduler-ready-');t.after(()=>rm(dir,{recursive:true,force:true}));
  const options={dataDir:dir,cliPath:'/usr/bin/true',host:'127.0.0.1',port:0};
  const scheduler={start:async()=>{},sync:()=>{},stop:async()=>{},status:()=>({state:'restarting'})};
  await assert.rejects(()=>startRuntime(options,{gatewayFactory:o=>createGatewayApp({...o,scheduler})}),/scheduler/);
  const recovered=await startRuntime(options);await recovered.close();
});
test('cancellation during initialization waits for original init then releases all resources',{skip:process.platform!=='linux'||process.getuid()===0},async t=>{
  const dir=await mkdtemp('/tmp/pb-init-abort-');t.after(()=>rm(dir,{recursive:true,force:true}));
  const controller=new AbortController();let began,release;
  const started=new Promise(r=>began=r),gate=new Promise(r=>release=r);t.after(()=>release());
  const options={dataDir:dir,cliPath:'/usr/bin/true',host:'127.0.0.1',port:0};
  const pending=startRuntime({...options,signal:controller.signal},{gatewayFactory:o=>{
    const app=createGatewayApp(o),init=app.locals.workflow.init;
    app.locals.workflow.init=async()=>{await init();began();await gate;};return app;
  }});
  await started;controller.abort();release();await assert.rejects(()=>pending,{name:'AbortError'});
  const recovered=await startRuntime(options);await recovered.close();
});
