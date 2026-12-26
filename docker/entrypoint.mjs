import {startRuntime} from './runtime.mjs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

export async function runContainer(start=startRuntime){
  const controller=new AbortController();let runtime,startup,stopping;
  const stop=(failed=false)=>{
    if(failed)process.exitCode=1;controller.abort();
    return stopping??=(async()=>{
      let instance;try{instance=await startup;}catch{}
      try{await instance?.close();}catch{console.error('Container shutdown failed.');process.exitCode=1;}
    })();
  };
  const onSignal=()=>void stop();
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,onSignal);
  try{
    startup=start({
      dataDir:process.env.PB_DATA_DIR??'/data',shareRoot:process.env.PB_SHARE_ROOT??'/shares',
      cliPath:process.env.PB_CLI_PATH??'/usr/local/bin/proxmox-backup-client',
      host:process.env.PB_LISTEN_HOST??'0.0.0.0',port:Number(process.env.PB_PORT??4173),signal:controller.signal,
    });
    runtime=await startup;
    if(controller.signal.aborted){await stop();return;}
    for(const server of runtime.servers)server.on('error',()=>{console.error('Container service failed.');void stop(true);});
    console.log(`Proxmox Backup ready on port ${runtime.port}; UID ${process.getuid()}; no application login.`);
  }catch(error){
    if(!controller.signal.aborted){console.error('Unable to initialize container: '+error.message);process.exitCode=1;}
    if(stopping)await stopping;
  }finally{
    if(!runtime||controller.signal.aborted)for(const signal of ['SIGINT','SIGTERM'])process.removeListener(signal,onSignal);
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await runContainer();
