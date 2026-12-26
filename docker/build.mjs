import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
import {getContextFiles} from './context.mjs';

// Send only the recorded source tree and Docker additions, even on engines
// without BuildKit's per-Dockerfile ignore support. Never send local state.
const root=dirname(dirname(fileURLToPath(import.meta.url))),files=await getContextFiles(root);
const args=process.argv.slice(2);
if(!args.includes('-f')&&!args.includes('--file'))args.push('-f','docker/Dockerfile');
const tar=spawn('tar',['--format=ustar','--no-xattrs','-cf','-','--null','-T','-'],{cwd:root,env:{...process.env,COPYFILE_DISABLE:'1'},stdio:['pipe','pipe','inherit']});
const build=spawn('docker',['build','--platform','linux/amd64',...args,'-'],{cwd:root,stdio:['pipe','inherit','inherit']});
tar.stdin.end(files.join('\0')+'\0');tar.stdout.pipe(build.stdin);
build.stdin.on('error',()=>tar.kill());
const statuses=await Promise.all([tar,build].map(child=>new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));})));
if(statuses.some(s=>s.code!==0))process.exitCode=1;
