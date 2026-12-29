import {parseConnection} from './proxmox-backup-connection.mjs';
import {runCli} from './proxmox-backup-cli.mjs';
import {normalizeRetention,retentionArguments} from './proxmox-backup-retention-policy.mjs';
import {assertTaskSnapshot} from './proxmox-backup-snapshots.mjs';
import {fail} from './proxmox-backup-model.mjs';

// All decisions come from PBS. Never approximate its calendar/protection rules.
function resultOf(rows,backupId,namespace){
 const seen=new Set(),summary={kept:0,removed:0,protected:0};
 const result=rows.map(row=>{
  if(!row||row.ns!==undefined&&row.ns!==namespace||row['backup-type']!=='host'||row['backup-id']!==backupId||!Number.isSafeInteger(row['backup-time'])||row['backup-time']<=0||typeof row.keep!=='boolean'||row.protected!==undefined&&typeof row.protected!=='boolean'||row.protected===true&&!row.keep)fail('cli_failed',502);
  const date=new Date(row['backup-time']*1000);if(!Number.isFinite(date.getTime()))fail('cli_failed',502);
  const snapshot=assertTaskSnapshot(`host/${backupId}/${date.toISOString().replace('.000Z','Z')}`,backupId);
  if(seen.has(snapshot))fail('cli_failed',502);seen.add(snapshot);
  summary[row.keep?'kept':'removed']++;if(row.protected===true)summary.protected++;
  return {snapshot,keep:row.keep,...(row.protected!==undefined?{protected:row.protected}:{})};
 });
 if(rows.some(row=>row.protected===undefined))delete summary.protected;
 return {rows:result,summary};
}
async function execute(plan,options,dryRun){
 const policy=normalizeRetention(plan.policy);
 if(policy.mode==='keep-all')return {skipped:true,reason:'keep_all'};
 if(!/^gui-[a-f0-9-]{36}$/.test(plan.backupId??''))fail('invalid_task');
 const c=parseConnection({...plan.connection,secret:plan.credential});if(!c)fail('credential_missing',409);
 // CLI 4.0.11 forwards max-depth to the single-group endpoint, where it
 // is rejected. This endpoint is intrinsically non-recursive.
 const args=['prune','host/'+plan.backupId,'--repository',c.repository,...(c.namespace?['--ns',c.namespace]:[]),...retentionArguments(policy),...(dryRun?['--dry-run','true']:[]),'--output-format','json'];
 if(dryRun){
  // PBS prune returns ENOENT for a group that has never been backed up (or
  // no longer exists). An authoritative empty listing is a valid empty
  // preview; never infer emptiness from an error or skip a mutating prune.
  const rows=await runCli(plan.runtime.cliPath,['snapshot','list','host/'+plan.backupId,'--repository',c.repository,...(c.namespace?['--ns',c.namespace]:[]),'--output-format','json'],c,{...options,credential:c.secret,json:true,tempDir:plan.runtime.workRoot});
  const current=resultOf(rows.map(row=>({...row,keep:true})),plan.backupId,c.namespace??'');
  if(current.rows.length===0)return current;
 }
 let acknowledged=false;
 try{
  const rows=await runCli(plan.runtime.cliPath,args,c,{...options,credential:c.secret,json:true,tempDir:plan.runtime.workRoot});
  acknowledged=true;
  const result=resultOf(rows,plan.backupId,c.namespace??'');
  if(dryRun)return result;
  // PBS can log an individual deletion failure yet return a successful JSON
  // decision list. Reconcile that list without inventing a retention algorithm.
  const after=await runCli(plan.runtime.cliPath,['snapshot','list','host/'+plan.backupId,'--repository',c.repository,...(c.namespace?['--ns',c.namespace]:[]),'--output-format','json'],c,{...options,credential:c.secret,json:true,tempDir:plan.runtime.workRoot});
  const current=resultOf(after.map(row=>({...row,keep:true})),plan.backupId,c.namespace??'');
  const present=new Set(current.rows.map(row=>row.snapshot));
  if(result.rows.some(row=>present.has(row.snapshot)!==row.keep))fail('prune_uncertain',502);
  return {summary:result.summary};
 }catch(error){
  if(dryRun||!acknowledged&&['cli_permission_denied','cli_auth_failed','cli_lock_failed','snapshot_protected','snapshot_not_found'].includes(error.code))throw error;
  fail('prune_uncertain',502);
 }
}
export const previewRetention=(plan,options)=>execute(plan,options,true);
export const pruneBackupGroup=(plan,options)=>execute(plan,options,false);
