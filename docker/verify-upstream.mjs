import {readFile,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';

export async function verifyUpstream(root,manifest){
  for(const record of manifest.files){
    const file=resolve(root,record.path),info=await lstat(file);
    if(!file.startsWith(resolve(root)+'/')||!info.isFile()||await realpath(file)!==file||
      ((info.mode&0o111)?'100755':'100644')!==record.mode||
      createHash('sha256').update(await readFile(file)).digest('hex')!==record.sha256)throw new Error('Upstream mismatch: '+record.path);
  }
  return {count:manifest.files.length};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=dirname(dirname(fileURLToPath(import.meta.url)));
  const result=await verifyUpstream(root,JSON.parse(await readFile(new URL('./upstream.json',import.meta.url),'utf8')));
  console.log(`Upstream integrity PASS: ${result.count} original files unchanged`);
}
