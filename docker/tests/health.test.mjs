import test from 'node:test';
import assert from 'node:assert/strict';
import {isWorkflowReady} from '../runtime.mjs';

test('only a running original scheduler is healthy, and failures are closed',async()=>{
  for(const state of ['starting','restarting','stopped','failed'])assert.equal(await isWorkflowReady({scheduling:async()=>({available:true,state})}),false);
  assert.equal(await isWorkflowReady({scheduling:async()=>({available:true,state:'running'})}),true);
  assert.equal(await isWorkflowReady({scheduling:async()=>{throw Error('private failure');}}),false);
});
