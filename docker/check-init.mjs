import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
const image=process.argv[2]??'proxmox-backup:local',name='pb-init-check-'+randomUUID();
const docker=args=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']});
try{
  docker(['run','-d','--platform','linux/amd64','--name',name,image]);
  const end=Date.now()+30000;let status;
  while(Date.now()<end){
    try{status=JSON.parse(docker(['exec',name,'node','-e',"fetch('http://127.0.0.1:4173/app/proxmox-backup/api/status').then(r=>r.json()).then(v=>console.log(JSON.stringify(v))).catch(()=>process.exit(1))"]));break;}
    catch{await new Promise(r=>setTimeout(r,200));}
  }
  assert.equal(status?.cli?.state,'ready',JSON.stringify(status));
  docker(['stop','-t','20',name]);assert.equal(docker(['inspect','--format','{{.State.ExitCode}}',name]).trim(),'0');
  console.log('PASS direct docker run without --init: real CLI supervision and clean shutdown');
}finally{spawnSync('docker',['rm','-f',name],{stdio:'ignore'});}
