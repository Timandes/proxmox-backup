import {spawn} from 'node:child_process';
import {readFile,opendir,lstat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {verifyUpstream} from './verify-upstream.mjs';

// Send only the recorded source tree and Docker additions, even on engines
// without BuildKit's per-Dockerfile ignore support. Never send local state.
const root=dirname(dirname(fileURLToPath(import.meta.url))),manifest=JSON.parse(await readFile(new URL('./upstream.json',import.meta.url),'utf8'));
await verifyUpstream(root,manifest);
const files=manifest.files.map(f=>f.path);
async function visit(dir){
  for await(const entry of await opendir(join(root,dir))){
    if(entry.name.startsWith('.')||entry.name.endsWith('.tar')||entry.name.endsWith('.log'))continue;
    const path=dir+'/'+entry.name;
    if(entry.isDirectory())await visit(path);
    else if(entry.isFile())files.push(path);
    else throw new Error('Unsupported Docker build context entry: '+path);
  }
}
await visit('docker');
const args=process.argv.slice(2);
if(!args.includes('-f')&&!args.includes('--file'))args.push('-f','docker/Dockerfile');
const tar=spawn('tar',['--format=ustar','--no-xattrs','-cf','-','--null','-T','-'],{cwd:root,env:{...process.env,COPYFILE_DISABLE:'1'},stdio:['pipe','pipe','inherit']});
const build=spawn('docker',['build','--platform','linux/amd64',...args,'-'],{cwd:root,stdio:['pipe','inherit','inherit']});
tar.stdin.end(files.join('\0')+'\0');tar.stdout.pipe(build.stdin);
build.stdin.on('error',()=>tar.kill());
const statuses=await Promise.all([tar,build].map(child=>new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));})));
if(statuses.some(s=>s.code!==0))process.exitCode=1;
