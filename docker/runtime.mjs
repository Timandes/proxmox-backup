import {mkdir,mkdtemp,lstat,realpath,open,access,chmod,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,isAbsolute,normalize} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {createGatewayApp} from '../proxmox-backup-gateway.mjs';
import {createShareProvider} from '../proxmox-backup-shares.mjs';
import {createMountAccess} from './mounts.mjs';
import {startAuthorization} from './authorization.mjs';
import {startProxy} from './proxy.mjs';

const canonical=p=>typeof p==='string'&&isAbsolute(p)&&normalize(p)===p&&p!=='/'&&!p.endsWith('/')&&!/[\x00-\x1f\x7f]/.test(p);
const within=(a,b)=>a===b||a.startsWith(b+'/');
const privateFile=s=>s.isFile()&&s.uid===process.getuid()&&s.nlink===1&&(s.mode&0o7777)===0o600;

export async function isWorkflowReady(workflow){
  try{const status=await workflow.scheduling();return status.available===true&&status.state==='running';}catch{return false;}
}

export async function startRuntime({dataDir='/data',shareRoot='/shares',cliPath='/usr/local/bin/proxmox-backup-client',host='0.0.0.0',port=4173,signal}={}, {gatewayFactory=createGatewayApp}={}){
  if(process.platform!=='linux'||process.getuid()===0||process.versions.node.split('.')[0]!=='22')throw new Error('Requires Linux, Node.js 22 and a non-root numeric UID');
  if(![dataDir,shareRoot,cliPath].every(canonical)||!Number.isInteger(port)||port<0||port>65535)throw new Error('Invalid container configuration');
  if(within(dataDir,shareRoot)||within(shareRoot,dataDir))throw new Error('Data and share directories must not overlap');
  const rootInfo=await lstat(dataDir);
  if(!rootInfo.isDirectory()||rootInfo.uid!==process.getuid()||await realpath(dataDir)!==dataDir)throw new Error('Data directory must exist and belong to the process UID');
  await access(dataDir,constants.W_OK|constants.X_OK);await access(cliPath,constants.X_OK);
  signal?.throwIfAborted();
  process.umask(0o077);
  let database,rootHandle,runtimeDir,authorization,app,backend,proxy,ready=false,closing;
  async function close(){
    return closing??=(async()=>{
      ready=false;const errors=[];
      const proxyClosed=proxy?.close().catch(e=>errors.push(e));
      try{await app?.locals.workflow.close();}catch(e){errors.push(e);}
      if(backend)await new Promise(resolve=>{backend.close(resolve);backend.closeAllConnections();});
      proxy?.server.closeAllConnections();await proxyClosed;
      try{await authorization?.close();}catch(e){errors.push(e);}
      try{database?.close();}catch(e){errors.push(e);}
      try{await rootHandle?.close();}catch(e){errors.push(e);}
      if(runtimeDir)try{await rm(runtimeDir,{recursive:true,force:true});}catch(e){errors.push(e);}
      if(errors.length)throw new AggregateError(errors,'Container shutdown failed');
    })();
  }
  try{
    const mountAccess=createMountAccess({root:shareRoot,privatePaths:[dataDir]});
    await mountAccess.list();signal?.throwIfAborted();
    rootHandle=await open(dataDir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    const pinned='/proc/self/fd/'+rootHandle.fd,lockPath=join(pinned,'docker-control.sqlite');
    const handle=await open(lockPath,constants.O_RDWR|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
    try{if(!privateFile(await handle.stat()))throw new Error('Unsafe container lock file');}finally{await handle.close();}
    for(const suffix of ['-journal','-wal','-shm']){
      const info=await lstat(lockPath+suffix).catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(info&&!privateFile(info))throw new Error('Unsafe container lock sidecar');
    }
    database=new DatabaseSync(lockPath);
    try{database.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; CREATE TABLE IF NOT EXISTS instance(id INTEGER); BEGIN EXCLUSIVE;');}
    catch{throw new Error('Data directory already owned by another instance or locked');}
    runtimeDir=await mkdtemp('/tmp/proxmox-backup-');
    const socketPath=join(runtimeDir,'authorization.sock'),appSocket=join(runtimeDir,'app.sock'),token=randomBytes(32).toString('hex'),uid=process.getuid();
    authorization=await startAuthorization({socketPath,token,uid,access:mountAccess});signal?.throwIfAborted();
    const shares=createShareProvider({socketPath,getToken:()=>token});
    app=gatewayFactory({cliPath,stateDir:join(dataDir,'workflow'),shares,getRuntime:async()=>({cliPath,shareProvider:{socketPath,token}})});
    await app.locals.workflow.init();
    signal?.throwIfAborted();
    if(!await isWorkflowReady(app.locals.workflow))throw new Error('Original scheduler did not become ready');
    backend=await new Promise((resolve,reject)=>{const server=app.listen(appSocket,()=>resolve(server));server.once('error',reject);});
    await chmod(appSocket,0o600);
    signal?.throwIfAborted();
    ready=true;proxy=await startProxy({socketPath:appSocket,uid,host,port,healthy:async()=>ready&&await isWorkflowReady(app.locals.workflow)});
    signal?.throwIfAborted();
    return {port:proxy.server.address().port,close,servers:[authorization.server,backend,proxy.server]};
  }catch(error){try{await close();}catch{}throw error;}
}
