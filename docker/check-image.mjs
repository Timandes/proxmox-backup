import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertDockerRecord,assertProjectRecord} from './artifacts.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
for(const image of process.argv.slice(2)){
  const record=JSON.parse(execFileSync('docker',['run','--rm','--platform','linux/amd64','--entrypoint','node',image,'docker/artifacts.mjs','verify'],{encoding:'utf8'}));
  await assertDockerRecord(root,record.docker);
  await assertProjectRecord(root,record.source);
  const manifest=await readFile(new URL('./upstream.json',import.meta.url));
  if(createHash('sha256').update(manifest).digest('hex')!==record.sourceManifest)throw new Error('Image has a different upstream source manifest');
  const lock=JSON.parse(await readFile(new URL('./cli.lock.json',import.meta.url),'utf8'));
  if(record.cli!==lock.binary_sha256)throw new Error('Image CLI digest differs from lock');
  console.log('PASS current source, Docker modules, native helpers and locked CLI: '+image);
}
