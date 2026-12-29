import React,{useEffect,useRef,useState} from 'react';
import {normalizeRetention,RETENTION_RULES} from '../proxmox-backup-retention-policy.mjs';
import {Time,ErrorNotice} from './proxmox-backup-ui.jsx';
const labels={keepLast:'最近快照数',keepHourly:'每小时',keepDaily:'每日',keepWeekly:'每周',keepMonthly:'每月',keepYearly:'每年'};
export function retentionLabel(policy){
 if(!policy||policy.mode==='keep-all')return '保留全部备份';
 return RETENTION_RULES.filter(k=>policy[k]!==undefined).map(k=>k==='keepLast'?`最近 ${policy[k]} 份`:`${labels[k]}保留 ${policy[k]} 个周期`).join('；');
}
export function RetentionOutcome({run,compact=false}){
 if(run?.kind!=='backup')return null;
 const r=run.retention;
 if(!r)return compact?null:<p className="caption">未记录保留清理</p>;
 const warning=['failed','uncertain'].includes(r.state)||r.state==='skipped'&&run.backup&&r.reason!=='keep_all';
 const label=({pending:'等待备份完成',running:'备份成功，正在清理',succeeded:'备份成功，清理完成',failed:'备份成功，清理失败',uncertain:'备份成功，清理结果待核对',skipped:r.reason==='keep_all'?'保留全部，未执行清理':run.backup?'备份成功，未执行清理':'备份未成功，未执行清理'})[r.state]??'清理状态未知';
 if(compact&&!warning&&r.state!=='running')return null;
 return <div className={warning?'note warning':'caption'} role={warning?'alert':'status'}><b>{label}</b>{warning&&<p>请核对 PBS 快照和服务器权限；不会自动重试清理。</p>}{!compact&&<><p>本次策略：{retentionLabel(r.policy)}</p>{r.summary&&<p>保留 {r.summary.kept??'未记录'}，移除 {r.summary.removed??'未记录'}{r.summary.protected!==undefined?`；受保护 ${r.summary.protected}（已包含在保留数中）`:''}</p>}{r.startedAt&&<p>清理开始：<Time value={r.startedAt}/></p>}{r.finishedAt&&<p>清理结束：<Time value={r.finishedAt}/></p>}{r.detail&&<ErrorNotice code={r.detail}/>}</>}</div>;
}
export function RetentionForm({task,disabled=false,onDirty=()=>{},onSave,onPreview,onCancel}){
 const expected=useRef(task.expectedRevision),latest=useRef(task.expectedRevision);latest.current=task.expectedRevision;
 const [mode,setMode]=useState(task.retention?.mode??'keep-all');
 const [values,setValues]=useState(()=>Object.fromEntries(RETENTION_RULES.map(k=>[k,task.retention?.[k]===undefined?'':String(task.retention[k])])));
 const [preview,setPreview]=useState(null),[error,setError]=useState(''),[working,setWorking]=useState(false);
 let policy;try{policy=normalizeRetention(mode==='keep-all'?{mode}:{mode,...Object.fromEntries(RETENTION_RULES.filter(k=>values[k]!=='').map(k=>[k,/^[1-9][0-9]*$/.test(values[k])?Number(values[k]):NaN]))});}catch{}
 useEffect(()=>{if(task.expectedRevision!==expected.current){setPreview(null);setError('task_changed');}},[task.expectedRevision]);
 const dirty=()=>{setPreview(null);setError('');onDirty();};
 function changeMode(value){setMode(value);dirty();}
 async function showPreview(){
  if(!policy)return;setWorking(true);setError('');setPreview(null);
  try{const result=await onPreview(policy,expected.current);if(latest.current!==expected.current)throw {code:'task_changed'};setPreview(result);}
  catch(e){setError(e.code??'transport_failed');}finally{setWorking(false);}
 }
 const field=k=><label key={k}>{labels[k]}<input name={k} aria-label={labels[k]} type="number" min="1" max="2147483647" step="1" value={values[k]} placeholder={k==='keepLast'?'例如 7，不填则不使用此规则':'不设置'} onChange={e=>{setValues(v=>({...v,[k]:e.target.value}));dirty();}}/></label>;
 return <form aria-label="保留策略" onSubmit={e=>{e.preventDefault();if(policy)onSave(policy,expected.current);}}><fieldset disabled={disabled||working}>
 <label className="check"><input type="radio" name="mode" value="keep-all" checked={mode==='keep-all'} onChange={()=>changeMode('keep-all')}/>保留全部备份</label><p className="caption">默认设置，不自动清理旧快照。</p>
 <label className="check"><input type="radio" name="mode" value="rules" checked={mode==='rules'} onChange={()=>changeMode('rules')}/>按规则保留</label>
 {mode==='rules'&&<div className="retention-rules">{field('keepLast')}<p className="hint">保留最近 N 份；受保护快照额外保留。</p><details open={RETENTION_RULES.slice(1).some(k=>task.retention?.[k]!==undefined)||undefined}><summary>高级规则（可选）</summary><p className="caption">每个周期只选取一份代表快照，由 PBS 原生规则逐层计算。每日 7 表示保留 7 个有备份的日期；每周 4 再补充更早的 4 个周。不是每天备份 7 次，也不是固定保留 11 份。受保护快照不会清理。周期按 PBS 服务器时区计算。</p><div className="field-row">{RETENTION_RULES.slice(1).map(field)}</div></details>{!policy&&<p className="caption">至少填写一项正整数规则，最大 2147483647。</p>}</div>}
 <div className="note">保存不会立即删除快照；下一次成功备份后执行。已受理的执行继续使用当时的策略。这里只清理当前任务的备份组，不自动回收数据块。</div>
 <ErrorNotice code={error}/>{working&&<p role="status">正在向 PBS 请求只读预览…</p>}
 {preview&&latest.current===expected.current&&<section aria-label="清理预览" className="summary"><h4>只读预览</h4>{preview.skipped?<p>保留全部，不执行清理。</p>:<><p>预计保留 {preview.summary.kept}，预计移除 {preview.summary.removed}{preview.summary.protected!==undefined?`；受保护 ${preview.summary.protected}（包含在保留数中）`:''}</p><p className="caption">按浏览器本地时区显示；这是当前快照的预览，实际执行时由 PBS 重新计算。</p>{preview.rows.length===0&&<p>当前任务在此目标下暂无远端快照。</p>}<table className="table"><thead><tr><th>快照时间</th><th>处理</th></tr></thead><tbody>{preview.rows.slice(0,100).map(row=><tr key={row.snapshot}><td><Time value={row.snapshot.split('/')[2]}/></td><td>{row.protected?'保留（受保护）':row.keep?'保留':'移除'}</td></tr>)}</tbody></table>{preview.rows.length>100&&<p>仅展示前 100 行；汇总已包含全部 {preview.rows.length} 个快照。</p>}</>}</section>}
 <div className="panel-footer"><button type="button" onClick={onCancel}>取消</button><button type="button" disabled={!policy} onClick={showPreview}>预览清理</button><button className="primary" disabled={!policy}>保存策略</button></div>
 </fieldset></form>;
}
