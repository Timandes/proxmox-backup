import {readFile,mkdtemp,rm,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

const lock=JSON.parse(await readFile(new URL('./cli.lock.json',import.meta.url),'utf8'));
if(process.platform!=='linux'||process.arch!=='x64')throw new Error('The locked PBS client requires linux/amd64');
const temp=await mkdtemp('/tmp/pbs-cli-'),deb=join(temp,'client.deb');
const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
try{
  execFileSync('curl',['--fail','--location','--silent','--show-error','--proto','=https','--proto-redir','=https','--retry','3',lock.url,'--output',deb],{stdio:'inherit'});
  if(await digest(deb)!==lock.package_sha256)throw new Error('PBS package SHA-256 mismatch');
  for(const [field,expected] of [['Package',lock.package],['Version',lock.version],['Architecture',lock.architecture]]){
    if(execFileSync('dpkg-deb',['-f',deb,field],{encoding:'utf8'}).trim()!==expected)throw new Error('PBS package metadata mismatch');
  }
  execFileSync('dpkg-deb',['-x',deb,'/opt/pbs-client']);
  const binary='/opt/pbs-client/usr/bin/proxmox-backup-client';
  if(!(await lstat(binary)).isFile()||await digest(binary)!==lock.binary_sha256)throw new Error('PBS binary SHA-256 mismatch');
  await lstat('/opt/pbs-client/usr/share/doc/proxmox-backup-client-static/copyright');
  console.log('Locked PBS CLI verified: '+lock.version);
}finally{await rm(temp,{recursive:true,force:true});}
