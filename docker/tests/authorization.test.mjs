import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createShareProvider} from '../../proxmox-backup-shares.mjs';
import {startAuthorization} from '../authorization.mjs';

test('unchanged share provider uses private bridge and rejects wrong token, UID and unknown calls',async t=>{
  const root=await mkdtemp('/tmp/pb-auth-');t.after(()=>rm(root,{recursive:true,force:true}));
  const socketPath=join(root,'auth.sock'),uid=process.getuid();
  const service=await startAuthorization({socketPath,token:'synthetic-private-token',uid,access:{list:async()=>['/shares/docs'],check:async path=>({readable:path.startsWith('/shares/docs'),writable:false,deletable:false})}});
  t.after(()=>service.close());assert.equal((await stat(socketPath)).mode&0o777,0o600);
  const provider=createShareProvider({socketPath,getToken:()=> 'synthetic-private-token'});
  const [share]=await provider.list(uid);assert.equal(share.label,'docs');assert.equal(share.readable,true);assert.equal(share.writable,false);
  assert.equal(await provider.authorize(uid,'/shares/docs/file','read'),true);
  await assert.rejects(()=>provider.authorize(uid,'/shares/docs/file','write'),{code:'authorization_required'});
  await assert.rejects(()=>provider.list(uid+1),{code:'authorization_unavailable'});
  await assert.rejects(()=>createShareProvider({socketPath,getToken:()=> 'bad-token'}).list(uid),{code:'authorization_unavailable'});
  const response=await new Promise((resolve,reject)=>{
    const req=http.request({socketPath,path:'/api/v1/trimapp',method:'POST',headers:{authorization:'Bearer synthetic-private-token','content-type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    req.on('error',reject);req.end(JSON.stringify({req:'unknown',appName:'proxmox-backup',data:{}}));
  });assert.equal(response,400);
});
