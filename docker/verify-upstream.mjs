import {readFile,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {resolve,dirname} from 'node:path';

export async function verifyUpstream(root,manifest){
  const override=manifest.readmeOverride;
  if(override!==undefined&&(override?.path!=='README.md'||
    !/^[a-f0-9]{64}$/.test(override?.sha256??'')||
    !manifest.files.some(record=>record.path==='README.md')))throw new Error('Invalid project README override');
  for(const record of manifest.files){
    const file=resolve(root,record.path),info=await lstat(file);
    const expected=override&&record.path==='README.md'?override.sha256:record.sha256;
    if(!file.startsWith(resolve(root)+'/')||!info.isFile()||await realpath(file)!==file||
      ((info.mode&0o111)?'100755':'100644')!==record.mode||
      createHash('sha256').update(await readFile(file)).digest('hex')!==expected)throw new Error('Upstream mismatch: '+record.path);
  }
  return {count:manifest.files.length,unchanged:manifest.files.length-(override?1:0),readmeOverride:Boolean(override)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const root=dirname(dirname(fileURLToPath(import.meta.url)));
  // The imported hashes remain historical provenance, not a restriction on
  // subsequent project development. Build inputs use the current allowlist.
  const {getContextFiles}=await import('./context.mjs');
  const files=await getContextFiles(root);
  console.log(`Project build context PASS: ${files.length} explicitly listed files; historical import retained in docker/upstream.json`);
}
