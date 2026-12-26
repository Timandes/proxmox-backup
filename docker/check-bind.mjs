import {execFileSync,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const image=process.argv[2]??'proxmox-backup:local',root='/tmp/pb-bind-check-'+randomUUID();
const run=args=>execFileSync('docker',['run','--rm','--platform','linux/amd64',...args],{encoding:'utf8'});
try{
  run(['--user','0:0','--entrypoint','node','-v',root+':/fixture',image,'-e',`
    const fs=require('fs');if(fs.readdirSync('/fixture').length)throw Error('Fixture already exists');
    for(const d of ['data','source','source/nested','restore','readonly','nested'])fs.mkdirSync('/fixture/'+d,{recursive:true});
    fs.writeFileSync('/fixture/readonly/public.txt','public');fs.writeFileSync('/fixture/source/denied','denied');
    const own=p=>{fs.chownSync(p,1000,1000);if(fs.statSync(p).isDirectory())for(const n of fs.readdirSync(p))own(p+'/'+n);};own('/fixture');
    fs.chmodSync('/fixture/source/denied',0);fs.chmodSync('/fixture/data',0o700);
  `]);
  const mounts=['-v',root+'/data:/data','-v',root+'/source:/shares/source','-v',root+'/restore:/shares/restore','-v',root+'/readonly:/shares/readonly:ro','-v',root+'/nested:/shares/source/nested:ro'];
  process.stdout.write(run([...mounts,'--entrypoint','node',image,'docker/tests/bind-acceptance.mjs']));
  const overlap=spawnSync('docker',['run','--rm','--platform','linux/amd64','-v',root+'/data:/data','-v',root+':/shares/source:ro',image],{encoding:'utf8',timeout:15000});
  if(overlap.status!==1||!String(overlap.stderr).includes('overlap'))throw new Error('Real private-data alias was not rejected: '+overlap.stderr);
  console.log('PASS actual bind source containing private /data fails before service startup');
}finally{
  run(['--user','0:0','--entrypoint','node','-v',root+':/fixture',image,'-e',"const fs=require('fs');for(const name of fs.readdirSync('/fixture'))fs.rmSync('/fixture/'+name,{recursive:true,force:true});"]);
}
