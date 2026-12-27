import {parseConnection} from './proxmox-backup-connection.mjs';
import {runCli} from './proxmox-backup-cli.mjs';
import {validSnapshot} from './proxmox-backup-history.mjs';
import {fail} from './proxmox-backup-model.mjs';

export const snapshotGroupResource=(target,backupId)=>JSON.stringify([
  new URL('http://'+(target.host.includes(':')?'['+target.host+']':target.host)+'/').hostname.toLowerCase(),target.port,target.datastore,target.namespace??'','host',backupId,
]);

export function assertTaskSnapshot(snapshot,backupId){
  if(!validSnapshot(snapshot)||snapshot.split('/')[1]!==backupId||
    snapshot!==`host/${backupId}/${new Date(Date.parse(snapshot.split('/')[2])).toISOString().replace('.000Z','Z')}`)fail('snapshot_not_allowed');
  return snapshot;
}

function client(plan,options){
  const c=parseConnection({...plan.connection,secret:plan.credential});
  if(!c)fail('credential_missing',409);
  const args=['--repository',c.repository,...(c.namespace?['--ns',c.namespace]:[])];
  const call=(command,json=false)=>runCli(plan.runtime.cliPath,[...command,...args,...(json?['--output-format','json']:[])],c,
    {...options,credential:c.secret,json,tempDir:plan.runtime.workRoot});
  return call;
}
const snapshotOf=row=>typeof row?.['backup-id']==='string'&&Number.isSafeInteger(row['backup-time'])&&row['backup-time']>0&&Number.isFinite(new Date(row['backup-time']*1000).getTime())
  ?`${row['backup-type']}/${row['backup-id']}/${new Date(row['backup-time']*1000).toISOString().replace('.000Z','Z')}`:null;

export async function readSnapshots(plan,options){
  const call=client(plan,options),rows=await call(['snapshot','list','host/'+plan.backupId],true),result=[];
  for(const row of rows){
    const snapshot=snapshotOf(row);
    if(row['backup-type']!=='host'||row['backup-id']!==plan.backupId||!validSnapshot(snapshot))continue;
    const files=await call(['snapshot','files',snapshot],true);
    const archives=files.some(file=>file.filename==='data.pxar.didx')?['data.pxar']:[];
    result.push({snapshot,archives,protected:row.protected===true});
    if(result.length>=1000)break;
  }
  return result;
}

export async function forgetSnapshot(plan,options){
  assertTaskSnapshot(plan.snapshot,plan.backupId);
  const call=client(plan,options),rows=await call(['snapshot','list','host/'+plan.backupId],true);
  const row=rows.find(row=>snapshotOf(row)===plan.snapshot);
  if(!row)fail('snapshot_not_found',404);
  if(row.protected===true)fail('snapshot_protected',409);
  try{await call(['snapshot','forget',plan.snapshot]);}
  catch(error){
    // Only explicit server rejection proves this attempt did not delete. A
    // reset/TLS failure may arrive after the server committed the mutation.
    if(['snapshot_protected','snapshot_not_found','cli_permission_denied','cli_auth_failed'].includes(error.code))throw error;
    fail('snapshot_delete_uncertain',502);
  }
  return {deleted:true,snapshot:plan.snapshot};
}
