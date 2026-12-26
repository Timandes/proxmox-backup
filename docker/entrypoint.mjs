import {startRuntime} from './runtime.mjs';

let runtime,stopping=false;
async function stop(failed=false){
  if(stopping)return;stopping=true;if(failed)process.exitCode=1;
  try{await runtime?.close();}catch{console.error('Container shutdown failed.');process.exitCode=1;}
}
try{
  runtime=await startRuntime({
    dataDir:process.env.PB_DATA_DIR??'/data',shareRoot:process.env.PB_SHARE_ROOT??'/shares',
    cliPath:process.env.PB_CLI_PATH??'/usr/local/bin/proxmox-backup-client',
    host:process.env.PB_LISTEN_HOST??'0.0.0.0',port:Number(process.env.PB_PORT??4173),
  });
  for(const server of runtime.servers)server.on('error',()=>{console.error('Container service failed.');void stop(true);});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void stop());
  console.log(`Proxmox Backup ready on port ${runtime.port}; UID ${process.getuid()}; no application login.`);
}catch(error){console.error('Unable to initialize container: '+error.message);process.exitCode=1;}
