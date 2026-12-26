import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {startProxy} from '../proxy.mjs';

test('forwards bytes through a private socket and overwrites duplicate and hop-by-hop identities',async t=>{
  const dir=await mkdtemp('/tmp/pb-proxy-');t.after(()=>rm(dir,{recursive:true,force:true}));
  const socketPath=join(dir,'app.sock');
  const upstream=http.createServer(async(req,res)=>{
    let data='';for await(const chunk of req)data+=chunk;
    res.setHeader('X-PB-CSRF','synthetic-csrf');
    res.end(JSON.stringify({headers:req.headersDistinct,url:req.url,data}));
  });
  await new Promise(r=>upstream.listen(socketPath,r));t.after(()=>new Promise(r=>upstream.close(r)));
  let ready=true;
  const proxy=await startProxy({socketPath,uid:1234,host:'127.0.0.1',port:0,healthy:()=>ready});
  t.after(()=>proxy.close());const base='http://127.0.0.1:'+proxy.server.address().port;
  const raw=await new Promise((resolve,reject)=>{
    const req=http.request(base+'/app/proxmox-backup/api/targets?x=1',{method:'POST',headers:['Host','127.0.0.1','X-Trim-UserId','7','X-Trim-UserId','8','X-Trim-IsAdmin','false','X-Trim-Other','spoof','Connection','x-trim-isadmin, x-remove','X-Remove','secret','Content-Type','application/json']},res=>{
      let data='';res.on('data',c=>data+=c);res.on('end',()=>resolve({res,body:JSON.parse(data)}));
    });req.on('error',reject);req.end('{"name":"test"}');
  });
  assert.deepEqual(raw.body.headers['x-trim-userid'],['1234']);assert.deepEqual(raw.body.headers['x-trim-isadmin'],['true']);
  assert.equal(raw.body.headers['x-trim-other'],undefined);assert.equal(raw.body.headers['x-remove'],undefined);
  assert.equal(raw.body.data,'{"name":"test"}');assert.equal(raw.body.url,'/app/proxmox-backup/api/targets?x=1');assert.equal(raw.res.headers['x-pb-csrf'],'synthetic-csrf');
  assert.equal((await fetch(base+'/',{redirect:'manual'})).headers.get('location'),'/app/proxmox-backup/');
  assert.equal((await fetch(base+'/healthz')).status,200);ready=false;assert.equal((await fetch(base+'/healthz')).status,503);
});
test('reports unavailable backend without exposing socket paths',async t=>{
  const proxy=await startProxy({socketPath:'/tmp/pb-nonexistent-test.sock',uid:1234,host:'127.0.0.1',port:0});t.after(()=>proxy.close());
  const response=await fetch('http://127.0.0.1:'+proxy.server.address().port+'/app/proxmox-backup/api/tasks');
  assert.equal(response.status,502);assert.deepEqual(await response.json(),{error:'workflow_unavailable'});
});
test('disconnecting a browser closes its pending backend request',async t=>{
  const dir=await mkdtemp('/tmp/pb-proxy-abort-');t.after(()=>rm(dir,{recursive:true,force:true}));
  let arrived,closed;
  const started=new Promise(r=>arrived=r),cancelled=new Promise(r=>closed=r);
  const upstream=http.createServer((_req,res)=>{res.on('close',closed);arrived();});
  const socketPath=join(dir,'app.sock');await new Promise(r=>upstream.listen(socketPath,r));
  t.after(()=>new Promise(r=>upstream.close(r)));
  const proxy=await startProxy({socketPath,uid:1234,host:'127.0.0.1',port:0});t.after(()=>proxy.close());
  const client=http.get('http://127.0.0.1:'+proxy.server.address().port+'/app/proxmox-backup/api/status');client.on('error',()=>{});
  await started;client.destroy();
  await Promise.race([cancelled,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Backend query was not cancelled')),1000);timer.unref();})]);
});
