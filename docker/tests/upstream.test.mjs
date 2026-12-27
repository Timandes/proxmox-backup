import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {verifyUpstream} from '../verify-upstream.mjs';

const sha256=text=>createHash('sha256').update(text).digest('hex');
async function fixture(t){
  const root=await realpath(await mkdtemp('/tmp/pb-upstream-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await writeFile(root+'/README.md','upstream documentation');
  await writeFile(root+'/app.mjs','original application');
  const manifest={files:[
    {path:'README.md',mode:'100644',sha256:sha256('upstream documentation')},
    {path:'app.mjs',mode:'100644',sha256:sha256('original application')}
  ]};
  return {root,manifest};
}

test('original manifests still require every upstream file to match',async t=>{
  const {root,manifest}=await fixture(t);
  assert.equal((await verifyUpstream(root,manifest)).count,2);
  await writeFile(root+'/app.mjs','changed application');
  await assert.rejects(()=>verifyUpstream(root,manifest),/Upstream mismatch: app.mjs/);
});

test('explicit project README exception preserves the original baseline hash',async t=>{
  const {root,manifest}=await fixture(t),original=manifest.files[0].sha256;
  await writeFile(root+'/README.md','Docker project documentation');
  manifest.readmeOverride={path:'README.md',sha256:sha256('Docker project documentation'),reason:'User-approved project README'};
  const result=await verifyUpstream(root,manifest);
  assert.equal(result.unchanged,1);
  assert.equal(result.readmeOverride,true);
  assert.equal(manifest.files[0].sha256,original);
  await writeFile(root+'/app.mjs','changed application');
  await assert.rejects(()=>verifyUpstream(root,manifest),/Upstream mismatch: app.mjs/);
});

test('README exception rejects arbitrary source paths and invalid hashes',async t=>{
  const {root,manifest}=await fixture(t);
  for(const readmeOverride of [
    {path:'app.mjs',sha256:sha256('original application')},
    {path:'../README.md',sha256:sha256('upstream documentation')},
    {path:'README.md',sha256:'invalid'},
    null
  ]){
    manifest.readmeOverride=readmeOverride;
    await assert.rejects(()=>verifyUpstream(root,manifest),/Invalid project README override/);
  }
});

test('README edits must match the approved project documentation hash',async t=>{
  const {root,manifest}=await fixture(t);
  manifest.readmeOverride={path:'README.md',sha256:sha256('approved README'),reason:'User-approved project README'};
  await writeFile(root+'/README.md','unrecorded README edit');
  await assert.rejects(()=>verifyUpstream(root,manifest),/Upstream mismatch: README.md/);
});
