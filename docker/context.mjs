import {readFile,writeFile,lstat,realpath} from 'node:fs/promises';
import {resolve,posix as path} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname} from 'node:path';

export async function getContextFiles(root){
  const project=JSON.parse(await readFile(resolve(root,'docker/project-files.json'),'utf8')).files;
  const additions=JSON.parse(await readFile(resolve(root,'docker/context-files.json'),'utf8')).files;
  if(!Array.isArray(project)||!project.length||!Array.isArray(additions)||!additions.length)throw new Error('Invalid project file allowlist');
  const files=[...project,...additions];
  if(new Set(files).size!==files.length)throw new Error('Duplicate context file');
  for(const name of files){
    if(typeof name!=='string'||path.isAbsolute(name)||path.normalize(name)!==name||name.startsWith('../')||
      /[\x00-\x1f\x7f*?!\[\]\\]/.test(name)||name.split('/').some(p=>['.git','.worktrees','.superpowers','.local','node_modules'].includes(p)||p.startsWith('.env'))||
      /\.(?:key|p12|pfx|sqlite(?:-.*)?|db(?:-.*)?)$/i.test(name))throw new Error('Invalid project context path');
    const file=resolve(root,name),info=await lstat(file);
    if(!info.isFile()||await realpath(file)!==file)throw new Error('Unsafe Docker context file: '+name);
  }
  if(additions.some(name=>!name.startsWith('docker/')))throw new Error('Invalid Docker context path');
  return files.sort();
}
export const renderDockerIgnore=files=>'# Generated from docker/project-files.json and docker/context-files.json.\n**\n'+files.map(p=>'!'+p).join('\n')+'\n';
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=dirname(dirname(fileURLToPath(import.meta.url))),text=renderDockerIgnore(await getContextFiles(root));
  for(const name of ['Dockerfile.dockerignore','test-pbs.Dockerfile.dockerignore','source-tests.Dockerfile.dockerignore'])await writeFile(resolve(root,'docker',name),text);
}
