import {writeFile,access} from 'node:fs/promises';
import {runContainer} from '../../entrypoint.mjs';
const root=process.argv[2];
await runContainer(async()=>{
  await writeFile(root+'/started','1');
  for(;;){try{await access(root+'/release');break;}catch{await new Promise(r=>setTimeout(r,20));}}
  return {port:0,servers:[],close:()=>writeFile(root+'/closed','closed')};
});
