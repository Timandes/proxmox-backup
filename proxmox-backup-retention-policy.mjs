import {RUN_DETAILS} from './proxmox-backup-errors.mjs';
// Shared by browser and backend. This module deliberately has no Node imports.
export const RETENTION_RULES=Object.freeze(['keepLast','keepHourly','keepDaily','keepWeekly','keepMonthly','keepYearly']);
const flagNames=['--keep-last','--keep-hourly','--keep-daily','--keep-weekly','--keep-monthly','--keep-yearly'];
const invalid=()=>{throw Object.assign(new Error('invalid_retention'),{code:'invalid_retention',status:400});};
export function normalizeRetention(value){
 if(value===undefined)return {mode:'keep-all'};
 if(!value||typeof value!=='object'||Array.isArray(value)||Reflect.ownKeys(value).some(k=>!['mode',...RETENTION_RULES].includes(k)))invalid();
 if(value.mode==='keep-all'){
  if(Reflect.ownKeys(value).length!==1)invalid();
  return {mode:'keep-all'};
 }
 if(value.mode!=='rules')invalid();
 const result={mode:'rules'};
 for(const key of RETENTION_RULES)if(Object.hasOwn(value,key)){
  if(!Number.isSafeInteger(value[key])||value[key]<1||value[key]>2147483647)invalid();
  result[key]=value[key];
 }
 if(Object.keys(result).length===1)invalid();
 return result;
}
export function retentionArguments(value){
 const policy=normalizeRetention(value);
 return RETENTION_RULES.flatMap((key,i)=>policy[key]===undefined?[]:[flagNames[i],String(policy[key])]);
}
const object=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Reflect.ownKeys(v).every(k=>keys.includes(k));
const instant=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().replace('.000Z','Z')===v.replace('.000Z','Z');
const badRun=()=>{throw Object.assign(new Error('invalid_run'),{code:'invalid_run',status:400});};
export function validateRunRetention(run){
 const b=run.backup,r=run.retention;
 if(b===undefined&&r===undefined)return;
 if(run.kind!=='backup')badRun();
 if(b!==undefined){
  if(!object(b,['state','snapshot','archive','finishedAt'])||b.state!=='succeeded'||b.archive!=='data.pxar'||b.snapshot!==run.snapshot||run.archive!=='data.pxar'||!instant(b.finishedAt)||
    typeof b.snapshot!=='string'||!b.snapshot.startsWith('host/gui-'+run.taskId+'/')||!instant(b.snapshot.split('/')[2])||!instant(run.startedAt)||Date.parse(b.finishedAt)<Date.parse(run.startedAt)||
    !['running','stopping','succeeded'].includes(run.state)||r===undefined)badRun();
 }
 if(!object(r,['policy','state','startedAt','finishedAt','detail','reason','summary'])||!['pending','running','succeeded','failed','uncertain','skipped'].includes(r.state))badRun();
 try{normalizeRetention(r.policy);}catch{badRun();}
 if(r.policy===undefined||r.startedAt!==undefined&&!instant(r.startedAt)||r.finishedAt!==undefined&&!instant(r.finishedAt)||r.detail!==undefined&&!RUN_DETAILS.has(r.detail)||
  r.reason!==undefined&&!['keep_all','backup_failed','budget_exhausted','operation_interrupted'].includes(r.reason))badRun();
 if(r.policy.mode==='keep-all'&&!['pending','skipped'].includes(r.state)||r.state==='running'&&(!b||!instant(r.startedAt)||r.finishedAt!==undefined)||
  ['succeeded','failed','uncertain'].includes(r.state)&&!b||['pending','running'].includes(r.state)&&!['queued','running','stopping'].includes(run.state))badRun();
 if(b&&r.startedAt!==undefined&&Date.parse(r.startedAt)<Date.parse(b.finishedAt)||r.finishedAt!==undefined&&r.startedAt!==undefined&&Date.parse(r.finishedAt)<Date.parse(r.startedAt)||
  run.finishedAt!=null&&(b&&Date.parse(run.finishedAt)<Date.parse(b.finishedAt)||r.finishedAt!==undefined&&Date.parse(run.finishedAt)<Date.parse(r.finishedAt)))badRun();
 if(r.summary!==undefined){
  if(r.state!=='succeeded'||!object(r.summary,['kept','removed','protected'])||!Object.keys(r.summary).length||Object.values(r.summary).some(n=>!Number.isSafeInteger(n)||n<0)||
   r.summary.kept!==undefined&&r.summary.protected!==undefined&&r.summary.protected>r.summary.kept)badRun();
 }
}
export function terminalRetention(run,finishedAt,{interrupted=false}={}){
 const r=run.retention;if(!r||!['pending','running'].includes(r.state))return r;
 if(r.state==='running')return {...r,state:'uncertain',detail:'operation_interrupted',finishedAt};
 return {...r,state:'skipped',...(interrupted?{detail:'operation_interrupted'}:{}),reason:run.backup?(r.policy.mode==='keep-all'?'keep_all':'operation_interrupted'):'backup_failed',finishedAt};
}
