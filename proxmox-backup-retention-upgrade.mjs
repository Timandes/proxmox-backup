import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {normalizeRetention} from './proxmox-backup-retention-policy.mjs';
import {checkIntegrity} from './proxmox-backup-store-upgrade.mjs';

const unavailable=()=>{throw Object.assign(new Error('storage_unavailable'),{code:'storage_unavailable',status:503});};
const privateFile=s=>s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o7777)===0o600;
export async function upgradeRetentionStore({database,stateDir,failpoint=()=>{}}){
 const version=database.prepare('PRAGMA user_version').get().user_version;
 if(version===3){checkIntegrity(database);return;}
 if(version!==2)unavailable();
 const expected='id,name,type,target_id,execution_uid,config,schedule,execution,revision,execution_revision,schedule_revision,schedule_checkpoint';
 const columns=database.prepare('PRAGMA table_info(tasks)').all().map(r=>r.name).join(',');
 if(columns!==expected&&columns!==expected+',retention')unavailable();
 checkIntegrity(database);
 const path=join(stateDir,'.workflow-v2-'+randomUUID()+'.sqlite');
 const file=await fs.open(path,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR|constants.O_NOFOLLOW,0o600);
 try{
  await file.chmod(0o600);const identity=await file.stat();
  const mask=process.umask(0o077);try{database.prepare('VACUUM INTO ?').run(path);}finally{process.umask(mask);}
  const saved=await fs.lstat(path);if(!privateFile(saved)||saved.ino!==identity.ino||saved.dev!==identity.dev)unavailable();
  const {DatabaseSync}=await import('node:sqlite'),backup=new DatabaseSync(path,{readOnly:true});
  try{checkIntegrity(backup);if(backup.prepare('PRAGMA user_version').get().user_version!==2)unavailable();}finally{backup.close();}
  await file.sync();
 }finally{await file.close();}
 const pinned=process.platform==='linux'&&/^\/proc\/self\/fd\/\d+$/.test(stateDir);
 const dir=await fs.open(stateDir,constants.O_RDONLY|constants.O_DIRECTORY|(pinned?0:constants.O_NOFOLLOW));
 try{await dir.sync();}finally{await dir.close();}
 database.exec('BEGIN IMMEDIATE');
 try{
  if(columns===expected){
   database.exec("ALTER TABLE tasks ADD COLUMN retention TEXT CHECK (retention IS NULL OR (json_valid(retention) AND json_type(retention)='object')); UPDATE tasks SET retention='{\"mode\":\"keep-all\"}' WHERE type='backup';");
  }
  failpoint('after_column');
  for(const row of database.prepare('SELECT type,retention FROM tasks').all()){
   if(row.type==='backup'){if(row.retention===null)unavailable();normalizeRetention(JSON.parse(row.retention));}
   else if(row.retention!==null)unavailable();
  }
  checkIntegrity(database);failpoint('before_version');database.exec('PRAGMA user_version=3; COMMIT');
 }catch(error){database.exec('ROLLBACK');throw error;}
}
