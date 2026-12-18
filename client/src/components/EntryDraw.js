import RefreshButton from './RefreshButton';
import GroupQualification from './GroupQualification';
import {GroupMatrix, GroupNavigation, MatchResult, useGroupView} from './MatchPresentation';
import {playerMeta,playerLabel,seededName} from './playerLabel';
import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import ScoreModal from './ScoreModal';

const headers = () => ({headers:{Authorization:`Bearer ${localStorage.getItem('token') || ''}`}});
const rate = ([a,b]) => a+b ? `${(100*a/(a+b)).toFixed(1)}%` : '—';
function roundName(m,matches) {
  if(m.round==='third_place') return '季军赛';
  const last=Math.max(...matches.map(x=>Number(x.round)||0));
  return Number(m.round)===last ? '决赛' : Number(m.round)===last-1 ? '半决赛' : `第 ${m.round} 轮`;
}

export default function EntryDraw({stage, stages, user, manage:requestedManage=false}) {
  const [data,setData]=useState(null), [entries,setEntries]=useState([]);
  const [ids,setIds]=useState([]), [name,setName]=useState('');
  const [message,setMessage]=useState(''), [busy,setBusy]=useState(false);
  const [third,setThird]=useState(false);
  const [selected,setSelected]=useState(null), [tieOrders,setTieOrders]=useState({});
  const [groupEdit,setGroupEdit]=useState(null);
  const [redrawing,setRedrawing]=useState(false);
  const manage=requestedManage && !data?.resultsLocked;
  const base=`/api/draws/${stage.id}`;
  const reload=useCallback(async()=>{
    const res=await axios.get(base,headers());
    setData(res.data);
    if(manage) setEntries((await axios.get(base+'/entries',headers())).data);
  },[base,manage]);
  useEffect(()=>{reload().catch(()=>setMessage('读取签表失败，请刷新重试'));},[reload]);
  const post=(action,body)=>axios.post(base+'/'+action,body,headers());
  async function apply(action,body) {
    setBusy(true); setMessage('');
    try { const response=await post(action,body);
      if (!response.data?.success) throw new Error('未收到保存确认');
      await reload(); setIds([]); setName(''); setTieOrders({}); setGroupEdit(null); setRedrawing(false); }
    catch(e) {setMessage(e.response?.data?.error || '操作未确认，请检查后端是否已更新后重试');}
    finally {setBusy(false);}
  }
  const groupViewState=useGroupView(stage.id,data?.groups || []);
  if(!data) return <p>{message || '正在读取签表…'}</p>;
  const {matches,groups,locked}=data;
  const isGroup=stage.type==='group';
  const used=new Set(matches.flatMap(m=>[m.player1_entry_id,m.player2_entry_id]));
  const targets=stages.filter(s=>s.type==='knockout' && s.draw_version && s.order_index>stage.order_index);
  function card(m) {
    return <MatchResult key={m.id} match={m} onSelect={setSelected} />;
  }
  function toggle(id) {setIds(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);}
  function moveGroup(index,offset) {
    const previous=groups.map(g=>g.id);
    const order=previous.slice();
    [order[index],order[index+offset]]=[order[index+offset],order[index]];
    apply('reorder-groups',{ids:order,previous});
  }
  function groupView(g,index) {
    const order=tieOrders[g.id] || g.rows.map(r=>r.id);
    const rows=order.map(id=>g.rows.find(r=>r.id===id));
    function move(i) {
      const change=order.slice(); [change[i],change[i-1]]=[change[i-1],change[i]];
      setTieOrders(prev=>({...prev,[g.id]:change}));
    }
    return <section key={g.id} className="mb-4">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <h5 className="mb-0">{g.name} · {g.complete?'已完赛':g.editable?'未开赛':'进行中'}</h5>
        {manage && !locked && <div className="d-flex flex-wrap gap-1">
          {<button type="button" className="btn btn-sm btn-outline-primary" disabled={busy || !g.editable} title={g.editable?'':'本组已开赛，成员已锁定'} onClick={()=>setGroupEdit({id:g.id,ids:g.rows.map(r=>r.id),revision:g.revision})}>编辑成员</button>}
          <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={`上移 ${g.name}`} disabled={busy || !!groupEdit || index===0} onClick={()=>moveGroup(index,-1)}>上移组</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={`下移 ${g.name}`} disabled={busy || !!groupEdit || index===groups.length-1} onClick={()=>moveGroup(index,1)}>下移组</button>
        </div>}
      </div>
      {manage && groupEdit?.id===g.id && <fieldset className="border rounded p-3 mb-3" disabled={busy}>
        <legend className="fs-6">编辑 {g.name} 成员</legend>
        <div className="d-flex flex-wrap gap-3 mb-2">
          {entries.filter(e=>!used.has(e.id) || g.rows.some(r=>r.id===e.id)).map(e=><label key={e.id}>
            <input type="checkbox" checked={groupEdit.ids.includes(e.id)} onChange={()=>setGroupEdit(prev=>({...prev,
              ids:prev.ids.includes(e.id)?prev.ids.filter(id=>id!==e.id):[...prev.ids,e.id]}))} /> {seededName(e.name,e.seed)}
            {!!e.members?.length && <small className="d-block text-muted">{e.members.length===1 ? playerMeta({...e.members[0],seed:e.seed}) : e.members.map(member=>playerLabel({...member,seed:e.seed})).join(' / ')}</small>}
          </label>)}
        </div>
        <button type="button" className="btn btn-sm btn-primary me-2" disabled={groupEdit.ids.length<2}
          onClick={()=>apply('edit-group',{group:g.id,ids:groupEdit.ids,previous:groupEdit.revision})}>保存成员</button>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={()=>setGroupEdit(null)}>取消</button>
      </fieldset>}
      {groupViewState.view==='matches' ? <GroupMatrix
        members={g.rows} matches={matches.filter(m=>m.group_id===g.id)} onSelect={setSelected}
      /> : <>
      <div className="table-responsive whu-ranking-scroll" tabIndex={0} role="region" aria-label="小组排名"><table className="whu-ranking-table"><thead><tr>
        {['名次','参赛单位','胜／赛','胜盘率','胜局率'].map(x=><th key={x}>{x}</th>)}
      </tr></thead><tbody>{rows.map((r,i)=><tr key={r.id}><td>{i+1}{r.tied && !g.decided?'（待裁定）':''}</td><td><span className="whu-cell-name" title={seededName(r.name,r.seed)}>{seededName(r.name,r.seed)}</span>
        {manage && g.complete && !locked && i>0 && r.tieGroup && r.tieGroup===rows[i-1].tieGroup && <button className="btn btn-link btn-sm" onClick={()=>move(i)}>上移</button>}</td>
        <td>{r.wins}／{r.played}</td><td>{rate(r.sets)}</td><td>{rate(r.games)}</td></tr>)}</tbody></table></div>
      {manage && !locked && g.complete && rows.some(r=>r.tied) && <button disabled={busy} className="btn btn-outline-secondary mb-2" onClick={()=>apply('tie',{group:g.id,ids:order,previous:g.revision})}>确认同分次序</button>}
      </>}
      {manage && !locked && rows.every(r=>!r.played) && <button disabled={busy} className="btn btn-link text-danger" onClick={()=>window.confirm('移除此组及其未开赛对阵？') && apply('remove-group',{group:g.id})}>撤销此组</button>}
    </section>;
  }
  const refreshButton = <RefreshButton disabled={busy} label="刷新赛果" onRefresh={async()=>{
    try {await reload();setMessage('');}catch(error){setMessage('刷新失败，请重试');throw error;}
  }} />;
  return <div>
    {isGroup && groupViewState.group
      ? <GroupNavigation groups={groups} {...groupViewState} action={refreshButton} />
      : <div className="d-flex justify-content-end mb-2">{refreshButton}</div>}
    {message && <div role="alert" className="alert alert-warning">{message}</div>}
    {manage && !locked && (isGroup || !matches.length || redrawing) && <fieldset disabled={busy} className="border rounded p-3 mb-3">
      <legend className="fs-6">{isGroup?'建立小组':redrawing?'重新选择签位':'直接编排淘汰签表'}</legend>
      {isGroup && <label>组名 <input value={name} onChange={e=>setName(e.target.value)} placeholder="例如 A 组" /></label>}
      <div className="d-flex flex-wrap gap-3 my-2">{entries.filter(e=>redrawing || !used.has(e.id)).map(e=><label key={e.id}>
        <input type="checkbox" checked={ids.includes(e.id)} onChange={()=>toggle(e.id)} /> {seededName(e.name,e.seed)}
        {e.team_id ? <small className="d-block text-muted">{e.college} · {e.member_count} 人</small> :
          !!e.members?.length && <small className="d-block text-muted">{e.members.length===1 ? playerMeta({...e.members[0],seed:e.seed}) : e.members.map(member=>playerLabel({...member,seed:e.seed})).join(' / ')}</small>}
      </label>)}</div>
      {!isGroup && <p>签位按勾选顺序分配，空位轮空。当前顺序：{ids.map(id=>(()=>{const e=entries.find(e=>e.id===id);return seededName(e?.name,e?.seed);})()).join('、') || '尚未选择'}</p>}
      {!isGroup && ids.length>=4 && <label className="me-3"><input type="checkbox" checked={third} onChange={e=>setThird(e.target.checked)} /> 季军赛</label>}
      <button className="btn btn-primary btn-sm" disabled={ids.length<2 || (isGroup && !name.trim())} onClick={()=>{
        if (!redrawing || window.confirm('按当前选择替换原淘汰签表？'))
          apply(isGroup?'group':'draw',{ids,name,third:third && ids.length>=4,redraw:redrawing ? data.redraw.revision : undefined});
      }}>{isGroup?'生成组内循环对阵':redrawing?'确认重新生成':'生成淘汰签表'}</button>
      {redrawing && <button type="button" className="btn btn-sm btn-outline-secondary ms-2" onClick={()=>setRedrawing(false)}>取消重排</button>}
    </fieldset>}
    {isGroup && groupViewState.view==='ranking' && <p className="small text-muted">按胜场排序。两方同胜场先比相互战绩，其余依次比胜盘率、胜局率，仍相同由管理员裁定。独立抢七、弃权和退赛仅计胜负。决胜抢十计一盘，不计局数。团体赛以子场胜率代替胜局率。</p>}
    {isGroup ? groupViewState.group && groupView(groupViewState.group,groups.indexOf(groupViewState.group)) : [...new Set(matches.map(m=>m.round))].sort((a,b)=>(Number(a)||999)-(Number(b)||999)).map(round=><section key={round} className="mb-3"><h5>{roundName({round},matches)}</h5><div className="whu-result-grid">{matches.filter(m=>m.round===round).map(card)}</div></section>)}
    {!matches.length && <p className="text-muted">尚未编排对阵。</p>}
    {manage && isGroup && !!groups.length && (!locked || (data.qualification && !data.qualification.blocked)) && <GroupQualification qualification={data.qualification} groups={groups} targets={targets} busy={busy}
      onConfirm={settings=>window.confirm(settings.redraw?'按预览替换原淘汰签表？':'确认出线名单、锁定小组成绩并生成淘汰签表？') && apply('qualify',settings)} />}
    {manage && !isGroup && matches.length>0 && !!data.redraw && !redrawing && <div className="mb-3">
      {data.redraw?.blocked ? <p className="small text-muted">{data.redraw.blocked}</p> :
        data.qualifiedFrom ? null :
        <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={()=>{
          setIds(matches.filter(m=>m.round==='1').flatMap(m=>[m.player1_entry_id,m.player2_entry_id]).filter(Boolean));
          setThird(matches.some(m=>m.round==='third_place'));
          setRedrawing(true);
        }}>重新生成淘汰签表</button>}
      {data.redraw && !data.redraw.blocked && <button type="button" className="btn btn-sm whu-draw-withdraw ms-1" disabled={busy}
        onClick={()=>window.confirm(data.qualifiedFrom
          ? '撤销当前淘汰赛签表？此操作会清空本阶段对阵。小组赛比分和排名会保留，你可以回到「小组出线」重新生成签表。'
          : '撤销当前淘汰赛签表？此操作会清空本阶段对阵，你可以随后重新编排。') && apply('reset',{})}>撤销签表</button>}
    </div>}
    {data.resultsLocked && <p className="tb-count-chip d-inline-block">最终成绩已确认</p>}
    {locked && <p className="small text-muted">{(manage && data.qualification?.blocked) || '出线名单已确认。'}</p>}
    {selected && <ScoreModal show readOnly internal={manage} match={{...selected,player1_name:selected.a,player2_name:selected.b,player1_id:selected.player1_entry_id,player2_id:selected.player2_entry_id,winner_id:selected.winner_entry_id}}
      user={user} onHide={()=>setSelected(null)} />}
  </div>;
}
