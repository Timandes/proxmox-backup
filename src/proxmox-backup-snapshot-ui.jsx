import React from 'react';
import {Time,ErrorNotice} from './proxmox-backup-ui.jsx';

export function SnapshotTable({items,shares=[],shareError='',disabled=false,onRestore,onDelete,onRefreshShares}){
 const writable=shares.some(share=>share.writable);
 const sharedReason=shareError?'暂时无法核实可写的恢复目录，请刷新共享列表。':!writable?'当前没有可写的恢复目录。请挂载或授权一个可写目录，然后刷新共享列表。':'';
 return <><section className="card"><table className="table" aria-label="任务快照">
  <thead><tr><th>快照时间（浏览器本地）</th><th>归档</th><th>操作</th></tr></thead>
  <tbody>{items.map((item,index)=>{
   const reason=sharedReason||(!item.archives.length?'此快照没有支持恢复的归档。':disabled?'页面暂不可操作，请等待当前操作完成并检查目标凭据。':'');
   const reasonId='snapshot-restore-reason-'+index;
   return <tr key={item.snapshot}><td><b><Time value={item.snapshot.split('/').at(-1)}/></b>
    <details><summary>快照标识（UTC）</summary><code>{item.snapshot}</code></details></td>
    <td>{item.archives.length} 个归档{item.protected&&<p>已保护</p>}</td><td>
     <div className="actions"><button data-snapshot={item.snapshot} disabled={disabled||!!reason} aria-describedby={reason?reasonId:undefined} onClick={()=>onRestore(item)}>恢复到新目录</button>
     <button className="danger" disabled={disabled||item.protected} onClick={()=>onDelete(item)}>删除快照</button></div>
     {reason&&<p id={reasonId} className="caption">{reason}</p>}
     {item.protected&&<p className="caption">此快照已保护，不能删除。</p>}
    </td></tr>;
  })}</tbody></table></section>
  {sharedReason&&<button className="quiet" disabled={disabled} onClick={onRefreshShares}>刷新共享列表</button>}
  <p className="caption">仅恢复到新目录，不覆盖已有文件。删除快照后，未引用的数据块由 PBS 后续垃圾回收处理。</p></>;
}

export function SnapshotDeletePanel({task,target,snapshot,last=false,disabled=false,onConfirm,onCancel}){
 return <form aria-label="删除远端快照" onSubmit={event=>{event.preventDefault();onConfirm();}}><fieldset disabled={disabled}>
  <div className="summary"><dl className="kv">
   <dt>任务</dt><dd>{task.name}</dd><dt>服务器</dt><dd>{target.host}:{target.port}</dd>
   <dt>Datastore</dt><dd>{target.datastore}</dd><dt>命名空间</dt><dd>{target.namespace||'Root'}</dd>
   <dt>快照时间（浏览器本地）</dt><dd><Time value={snapshot.snapshot.split('/').at(-1)}/></dd>
   <dt>快照标识（UTC）</dt><dd><code>{snapshot.snapshot}</code></dd>
  </dl></div>
  <p className="note warning">将删除 PBS 上的这一个快照，删除后无法通过该快照恢复；本地源文件不会删除。</p>
  {last&&<p className="note warning">这是此任务当前最后一个快照。</p>}
  <div className="panel-footer"><button type="button" onClick={onCancel}>取消</button><button type="submit" className="danger">确认删除远端快照</button></div>
 </fieldset></form>;
}

export function SnapshotDeleteError({code,onRefresh,onClose}){
 const uncertain=['snapshot_delete_uncertain','transport_failed','cli_timeout','operation_interrupted'].includes(code);
 return <>{uncertain?<p className="note warning" role="alert">删除结果待核对，请刷新快照列表；不会自动重试删除。</p>:<ErrorNotice code={code}/>}
  <div className="panel-footer"><button onClick={onClose}>关闭</button><button className="primary" onClick={onRefresh}>刷新快照列表</button></div></>;
}
