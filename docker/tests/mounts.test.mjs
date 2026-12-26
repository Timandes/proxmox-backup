import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,symlink,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseMountInfo,createMountAccess} from '../mounts.mjs';

const mount=(id,path,options='rw')=>`${id} 1 0:1 / ${path.replaceAll(' ','\\040')} ${options},relatime - ext4 /dev/test rw\n`;
test('physical data aliases and parent or child bind sources cannot be shared',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'pb-alias-')));t.after(()=>rm(root,{recursive:true,force:true}));await mkdir(join(root,'docs','nested'),{recursive:true});
  const record=(id,physical,at,device='0:1')=>`${id} 1 ${device} ${physical} ${at} rw - ext4 /dev/test rw\n`;
  const data=record(1,'/srv/private/data','/data');
  for(const physical of ['/','/srv','/srv/private/data','/srv/private/data/child']){
    const access=createMountAccess({root,privatePaths:['/data'],readMountInfo:async()=>data+record(2,physical,join(root,'docs'))});
    await assert.rejects(()=>access.list(),/overlap/);
  }
  const access=createMountAccess({root,privatePaths:['/data'],readMountInfo:async()=>data+record(2,'/srv/private/data-extra',join(root,'docs'))});
  assert.deepEqual(await access.list(),[join(root,'docs')]);
  const nested=createMountAccess({root,privatePaths:['/data'],readMountInfo:async()=>data+record(2,'/srv/source',join(root,'docs'))+record(3,'/srv/private/data',join(root,'docs','nested'))});
  await assert.rejects(()=>nested.list(),/overlap/);
});
test('parses mount path escapes and separates mount from superblock flags',()=>{
  const [record]=parseMountInfo('12 1 0:2 / /shares/my\\040files ro,nosuid shared:2 - ext4 /dev/disk rw\n');
  assert.equal(record.path,'/shares/my files');assert.equal(record.readonly,true);
  assert.throws(()=>parseMountInfo('malformed'),/mountinfo/);
});
test('only real direct mounted directories grant access, with current ro and nested restrictions',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'pb-mounts-')));t.after(()=>rm(root,{recursive:true,force:true}));
  for(const name of ['docs','docs/nested','restore','unmounted','docs-extra','outside'])await mkdir(join(root,name),{recursive:true});
  await writeFile(join(root,'docs','file'),'data');
  await symlink(join(root,'outside'),join(root,'docs','escape'));
  await symlink(join(root,'docs'),join(root,'alias'));
  let info=mount(10,join(root,'docs'),'ro')+mount(11,join(root,'restore'))+mount(12,join(root,'docs','nested'),'ro')+mount(13,join(root,'alias'));
  const access=createMountAccess({root,readMountInfo:async()=>info});
  assert.deepEqual(await access.list(),[join(root,'docs'),join(root,'restore')]);
  assert.deepEqual(await access.check(join(root,'docs','file')),{readable:true,writable:false,deletable:false});
  assert.equal((await access.check(join(root,'restore'))).writable,true);
  for(const path of [join(root,'docs-extra'),join(root,'unmounted'),join(root,'docs','escape'),root+'//docs',root+'/docs/../restore']){
    assert.deepEqual(await access.check(path),{readable:false,writable:false,deletable:false});
  }
  info=mount(10,join(root,'docs'))+mount(12,join(root,'docs','nested'),'ro');
  assert.equal((await access.check(join(root,'docs'))).writable,true);
  assert.equal((await access.check(join(root,'docs','nested'))).writable,false);
  assert.equal((await access.check(join(root,'restore'))).readable,false,'removed mount is revoked');
});
