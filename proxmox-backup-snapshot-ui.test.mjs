import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {mount} from './test-fixtures/dom.mjs';
const vite=await createServer({configFile:false,optimizeDeps:{noDiscovery:true,include:[]},server:{middlewareMode:true,ws:false},appType:'custom'});test.after(()=>vite.close());
const button=(dom,text)=>[...dom.container.querySelectorAll('button')].find(b=>b.textContent===text);
const id='12345678-1234-1234-1234-123456789abc';
const item={snapshot:'host/gui-'+id+'/2026-01-01T00:00:00Z',archives:['data.pxar'],protected:false};
const task={id,name:'Source',type:'backup',config:{shareId:'source',source:'',backupId:'gui-'+id},executionUid:null,targetId:'target',targetRevision:1,revision:1,expectedRevision:'a'.repeat(64),execution:{timeoutSeconds:1800,overlapPolicy:'skip'},schedule:null};
const target={id:'target',name:'PBS',host:'backup.example.test',port:8007,datastore:'main',namespace:'',credentialConfigured:true,revision:1};
async function api(t,{shares=[],failShares=false,lostResponse=false}={}){
 const state={items:[item],deletions:[],queries:0};
 t.mock.method(globalThis,'fetch',async(url,options={})=>{
  const path=url.replace('./api/','');const body=options.body?JSON.parse(options.body):{};
  if(path==='shares'&&failShares)throw Error('share service unavailable');
  if(path==='tasks/'+id+'/snapshots/delete'){
   state.deletions.push(body);state.items=[];if(lostResponse)throw Error('lost response');return {ok:true,json:async()=>({deleted:true,snapshot:item.snapshot})};
  }
  if(path==='tasks/'+id+'/snapshots'){state.queries++;return {ok:true,json:async()=>({snapshots:state.items})};}
  const values={status:{cli:{state:'ready'}},tasks:{tasks:[task]},targets:{targets:[target]},shares:{shares},scheduling:{available:true,errors:[]},settings:{scheduledConcurrency:2}};
  return {ok:true,headers:{get:()=>null},json:async()=>values[path]??{runs:[]}};
 });
 return state;
}
async function openList(dom){await dom.click(button(dom,'快照与恢复'));await dom.click(button(dom,'读取任务快照'));await dom.submit(dom.container.querySelector('form'));}
test('snapshot table explains read-only recovery and protected deletion with accessible reasons',async()=>{
 const {SnapshotTable}=await vite.ssrLoadModule('/src/proxmox-backup-snapshot-ui.jsx');
 const dom=await mount(SnapshotTable,{items:[item,{...item,snapshot:item.snapshot.replace('00:00:00','00:00:01'),protected:true}],shares:[{readable:true,writable:false}],onRefreshShares:()=>{}});
 try{
  const restore=button(dom,'恢复到新目录');assert.equal(restore.disabled,true);const reason=dom.container.querySelector('#'+restore.getAttribute('aria-describedby'));assert.match(reason.textContent,/没有可写的恢复目录/);
  const deletes=[...dom.container.querySelectorAll('button')].filter(b=>b.textContent==='删除快照');assert.equal(deletes[0].disabled,false);assert.equal(deletes[1].disabled,true);assert.match(dom.container.textContent,/已保护/);
 }finally{await dom.close();}
});
test('remote snapshots remain usable without source or shares service and restore enables after writable share refresh',async t=>{
 await api(t,{failShares:true});const {BackupApp}=await vite.ssrLoadModule('/src/proxmox-backup-app.jsx');const dom=await mount(BackupApp,{secure:true});
 try{await openList(dom);assert.equal(button(dom,'删除快照').disabled,false);assert.equal(button(dom,'恢复到新目录').disabled,true);assert.match(dom.container.textContent,/无法核实.*恢复目录/);}finally{await dom.close();}
 const {SnapshotTable}=await vite.ssrLoadModule('/src/proxmox-backup-snapshot-ui.jsx');const table=await mount(SnapshotTable,{items:[item],shares:[{writable:true}],onRefreshShares:()=>{}});try{assert.equal(button(table,'恢复到新目录').disabled,false);}finally{await table.close();}
});
test('single snapshot deletion requires confirmation, cancel changes nothing and success reloads PBS without removing task',async t=>{
 const state=await api(t);const {BackupApp}=await vite.ssrLoadModule('/src/proxmox-backup-app.jsx');const dom=await mount(BackupApp,{secure:true});
 try{
  await openList(dom);await dom.click(button(dom,'删除快照'));assert.equal(state.deletions.length,0);assert.match(dom.container.textContent,/最后一个快照/);assert.match(dom.container.textContent,/Root/);assert(dom.container.textContent.includes(item.snapshot));
  await dom.click(button(dom,'取消'));assert.equal(state.items.length,1);assert.equal(state.deletions.length,0);
  await dom.click(button(dom,'删除快照'));await dom.submit(dom.container.querySelector('form'));
  assert.deepEqual(state.deletions,[{snapshot:item.snapshot,expectedRevision:task.expectedRevision}]);assert.equal(state.queries,2);assert.match(dom.container.textContent,/远端快照已删除/);assert.match(dom.container.textContent,/此任务还没有快照/);
  await dom.click(button(dom,'备份任务'));assert.match(dom.container.textContent,/Source/);
 }finally{await dom.close();}
});
test('lost deletion reply never retries mutation and refresh resolves the real remote state',async t=>{
 const state=await api(t,{lostResponse:true});const {BackupApp}=await vite.ssrLoadModule('/src/proxmox-backup-app.jsx');const dom=await mount(BackupApp,{secure:true});
 try{
  await openList(dom);await dom.click(button(dom,'删除快照'));await dom.submit(dom.container.querySelector('form'));assert.match(dom.container.textContent,/结果待核对/);assert.equal(state.deletions.length,1);
  await dom.click(button(dom,'刷新快照列表'));assert.equal(state.deletions.length,1);assert.equal(state.queries,2);assert.match(dom.container.textContent,/此任务还没有快照/);
 }finally{await dom.close();}
});
