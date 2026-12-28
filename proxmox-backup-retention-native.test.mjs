import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fixture,connection,secret,linux,completed} from './test-fixtures/workflow.mjs';
test('two supervised native stages settle one business run and source-free preview stays read-only',linux,async t=>{
 const f=await fixture(t),w=f.workflow;await writeFile(join(f.root,'synthetic'),'content');const target=await w.createTarget(1000,{...connection,secret});
 const task=await w.create(1000,{name:'Retention',type:'backup',targetId:target.id,config:{shareId:f.shareId,source:''},retention:{mode:'rules',keepLast:2}});
 const run=await completed(w,await w.run(1000,task.id,{expectedRevision:task.expectedRevision}));assert.equal(run.state,'succeeded');assert.equal(run.backup.state,'succeeded');assert.equal(run.retention.state,'succeeded');assert.deepEqual(run.retention.summary,{kept:1,removed:0,protected:0});assert.equal((await w.runs(task.id)).length,1);
 f.revoke();const preview=await w.previewRetention(1000,task.id,{expectedRevision:task.expectedRevision,retention:{mode:'rules',keepLast:1}});assert.equal(preview.rows.length,1);
 assert.equal(await readFile(join(f.store,'prune-called'),'utf8'),'yes');
});
test('native prune permission denial and response loss preserve verified backup and sanitized warnings',linux,async t=>{
 for(const [message,state,detail] of [['permission check failed','failed','cli_permission_denied'],['connection reset by peer','uncertain','prune_uncertain']]){
 const f=await fixture(t),w=f.workflow;await writeFile(join(f.root,'synthetic'),'content');await writeFile(join(f.store,'prune-error'),message+' private token');const target=await w.createTarget(1000,{...connection,secret});const task=await w.create(1000,{name:'Retention',type:'backup',targetId:target.id,config:{shareId:f.shareId,source:''},retention:{mode:'rules',keepLast:2}});
 const run=await completed(w,await w.run(1000,task.id,{expectedRevision:task.expectedRevision}));assert.equal(run.state,'succeeded');assert.equal(run.retention.state,state);assert.equal(run.retention.detail,detail);assert(!JSON.stringify(run).includes('private token'));assert.equal((await w.snapshots(1000,task.id,{})).length,1);
 }
});
