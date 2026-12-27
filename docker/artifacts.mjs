import {readFile,writeFile,lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {getContextFiles} from './context.mjs';

const digest=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
const projectRecord=async root=>Promise.all((await getContextFiles(root)).map(async path=>({path,sha256:await digest(resolve(root,path))})));
export async function assertProjectRecord(root,record){
  const runtime=rows=>rows.filter(({path})=>!path.endsWith('.md'));
  if(!Array.isArray(record)||JSON.stringify(runtime(await projectRecord(root)))!==JSON.stringify(runtime(record)))throw new Error('Stale project sources: artifact mismatch');
}
export async function dockerRecord(root){
  const {verified}=JSON.parse(await readFile(resolve(root,'docker/context-files.json'),'utf8'));
  return Promise.all(verified.map(async path=>({path,sha256:await digest(resolve(root,path))})));
}
export async function assertDockerRecord(root,record){
  if(JSON.stringify(await dockerRecord(root))!==JSON.stringify(record))throw new Error('Stale Docker runtime/build files: artifact mismatch');
}
export async function recordArtifact(root,{cli=true}={}){
  const manifest=JSON.parse(await readFile(resolve(root,'docker/upstream.json'),'utf8'));
  const source=await projectRecord(root);
  const native=[];for(const path of ['bin/pb-cli','bin/pb-publish','bin/pb-cleanup','bin/pb-run'])native.push({path,sha256:await digest(resolve(root,path))});
  return {node:process.versions.node,upstream:manifest.commit,sourceManifest:await digest(resolve(root,'docker/upstream.json')),source,docker:await dockerRecord(root),native,cli:cli?await digest('/opt/pbs-client/usr/bin/proxmox-backup-client'):null,tini:cli?await digest('/usr/bin/tini'):null};
}
export async function verifyArtifact(root){
  const recorded=JSON.parse(await readFile(resolve(root,'docker/build-artifacts.json'),'utf8'));
  const current=await recordArtifact(root,{cli:recorded.cli!==null});
  if(JSON.stringify(current)!==JSON.stringify(recorded))throw new Error('Image artifact contents mismatch');
  return recorded;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=dirname(dirname(fileURLToPath(import.meta.url)));
  if(process.argv[2]==='record')await writeFile(resolve(root,'docker/build-artifacts.json'),JSON.stringify(await recordArtifact(root,{cli:!process.argv.includes('--no-cli')}))+'\n');
  else console.log(JSON.stringify(await verifyArtifact(root)));
}
