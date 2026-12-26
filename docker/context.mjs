import {readFile,writeFile,lstat,realpath} from 'node:fs/promises';
import {resolve,posix as path} from 'node:path';
import {verifyUpstream} from './verify-upstream.mjs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname} from 'node:path';

export async function getContextFiles(root){
  const upstream=JSON.parse(await readFile(resolve(root,'docker/upstream.json'),'utf8'));
  const additions=JSON.parse(await readFile(resolve(root,'docker/context-files.json'),'utf8')).files;
  await verifyUpstream(root,upstream);
  if(!Array.isArray(additions)||!additions.length)throw new Error('Invalid Docker file allowlist');
  const files=[...upstream.files.map(f=>f.path),...additions];
  if(new Set(files).size!==files.length)throw new Error('Duplicate context file');
  for(const name of additions){
    if(!name.startsWith('docker/')||path.normalize(name)!==name||/[\x00-\x1f\x7f*?!\[\]\\]/.test(name))throw new Error('Invalid Docker context path');
    const file=resolve(root,name),info=await lstat(file);
    if(!info.isFile()||await realpath(file)!==file)throw new Error('Unsafe Docker context file: '+name);
  }
  return files.sort();
}
export const renderDockerIgnore=files=>'# Generated from docker/upstream.json and docker/context-files.json.\n**\n'+files.map(p=>'!'+p).join('\n')+'\n';
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=dirname(dirname(fileURLToPath(import.meta.url))),text=renderDockerIgnore(await getContextFiles(root));
  for(const name of ['Dockerfile.dockerignore','test-pbs.Dockerfile.dockerignore','source-tests.Dockerfile.dockerignore'])await writeFile(resolve(root,'docker',name),text);
}
