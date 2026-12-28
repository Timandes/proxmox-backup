import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeRetention,retentionArguments} from './proxmox-backup-retention-policy.mjs';

test('retention defaults to keep-all and normalizes all six rules in a fixed order',()=>{
 assert.deepEqual(normalizeRetention(),{mode:'keep-all'});
 assert.deepEqual(normalizeRetention({mode:'keep-all'}),{mode:'keep-all'});
 const value={keepYearly:3,keepMonthly:12,keepWeekly:8,keepDaily:14,keepHourly:24,keepLast:7,mode:'rules'};
 const normalized=normalizeRetention(value);
 assert.deepEqual(Object.keys(normalized),['mode','keepLast','keepHourly','keepDaily','keepWeekly','keepMonthly','keepYearly']);
 assert.deepEqual(retentionArguments(value),['--keep-last','7','--keep-hourly','24','--keep-daily','14','--keep-weekly','8','--keep-monthly','12','--keep-yearly','3']);
 assert.deepEqual(retentionArguments({mode:'keep-all'}),[]);
 assert.notEqual(normalized,value);
});
test('retention rejects empty, ambiguous and untrusted rules instead of guessing',()=>{
 for(const value of [null,[],true,'all',{}, {mode:'rules'},{mode:'all'},{mode:'keep-all',keepLast:7},{mode:'rules',other:7},{mode:'rules',keepLast:undefined},
  ...[0,-1,1.1,'7',null,NaN,Infinity,2147483648].map(keepLast=>({mode:'rules',keepLast}))]){
  assert.throws(()=>normalizeRetention(value),{code:'invalid_retention'},JSON.stringify(value));
 }
 assert.deepEqual(normalizeRetention({mode:'rules',keepLast:2147483647}),{mode:'rules',keepLast:2147483647});
});
