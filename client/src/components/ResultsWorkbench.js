import RefreshButton from './RefreshButton';
import React, {useCallback,useEffect,useState} from 'react';
import axios from 'axios';
import {GroupMatrix,MatchResult} from './MatchPresentation';
import EventFinalResults from './EventFinalResults';
import ScoreModal from './ScoreModal';
import {seededName} from './playerLabel';

const auth = () => ({headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
const needsConfirmation = m => m.draw_version && m.stage_type==='knockout' && m.winner_entry_id && !m.advance_confirmed;
const ready = m => !!(m.player1_name && m.player2_name);
function finalRound(match,matches) {
  return match.stage_type==='knockout' && match.round!=='third_place' &&
    !matches.some(other=>other.stage_id===match.stage_id && Number(other.round)>Number(match.round));
}

function placingName(match,winner=true) {
  const firstWon=match.winner_id===match.player1_id;
  return firstWon===winner ? seededName(match.side_a,match.seed_a,match.original_seed_a)
    : seededName(match.side_b,match.seed_b,match.original_seed_b);
}

function FinalPlacings({matches}) {
  const finals=matches.filter(match=>match.winner_id && (!match.draw_version || match.advance_confirmed) && finalRound(match,matches));
  if (!finals.length) return null;
  return <section className="mb-3" aria-label="最终名次">
    <h3 className="h5">最终名次</h3>
    <div className="whu-result-grid">
      {finals.map(final=>{
        const bronze=matches.find(match=>match.stage_id===final.stage_id && match.round==='third_place' &&
          match.winner_id && (!match.draw_version || match.advance_confirmed));
        return <div key={final.id} className="border rounded-3 p-3">
          <h4 className="h6">{[final.event,final.stage].filter(Boolean).join(' · ')}</h4>
          <dl className="row mb-0">
            <dt className="col-3">冠军</dt><dd className="col-9">{placingName(final)}</dd>
            <dt className="col-3">亚军</dt><dd className="col-9">{placingName(final,false)}</dd>
            {bronze && <><dt className="col-3">季军</dt><dd className="col-9">{placingName(bronze)}</dd></>}
          </dl>
        </div>;
      })}
    </div>
  </section>;
}

function DrawChoices({label,options,current,onSelect}) {
  return <div className="d-flex flex-wrap align-items-center gap-2 mb-3" role="group" aria-label={label}>
    <span className="small fw-semibold text-muted">{label}</span>
    {options.map(([id,name])=><button key={id} type="button" aria-pressed={current===id}
      className={`btn btn-sm ${current===id?'btn-primary':'btn-outline-secondary'}`}
      onClick={()=>onSelect(id)}>{name}</button>)}
  </div>;
}

function DrawResults({matches,renderCard,openMatch}) {
  const [project,setProject]=useState(null);
  const [stage,setStage]=useState(null);
  const [section,setSection]=useState(null);
  const projects=[...new Map(matches.map(match=>[match.event_id ?? 'legacy',match.event || '历史项目']))];
  const currentProject=projects.some(([id])=>id===project) ? project : projects[0]?.[0];
  const projectMatches=matches.filter(match=>(match.event_id ?? 'legacy')===currentProject)
    .sort((a,b)=>a.stage_order-b.stage_order || a.stage_id-b.stage_id);
  const stages=[...new Map(projectMatches.map(match=>[match.stage_id,match.stage]))];
  const currentStage=stages.some(([id])=>id===stage) ? stage : stages[0]?.[0];
  const stageMatches=projectMatches.filter(match=>match.stage_id===currentStage);
  const isGroup=stageMatches[0]?.stage_type==='group';
  const sorted=stageMatches.sort((a,b)=>isGroup ? a.group_order-b.group_order :
    (Number(a.round) || Infinity)-(Number(b.round) || Infinity) || a.position-b.position || a.id-b.id);
  const maxRound=Math.max(0,...sorted.map(match=>Number(match.round) || 0));
  const roundNames=['决赛','半决赛','四分之一决赛','八分之一决赛'];
  const sections=[...new Map(sorted.map(match=>isGroup
    ? [match.group_id ?? 'ungrouped',match.group_name || '其他场次']
    : [match.round,match.round==='third_place' ? '季军赛' : roundNames[maxRound-Number(match.round)] || `第 ${match.round} 轮`]))];
  const currentSection=sections.some(([id])=>id===section) ? section : sections[0]?.[0];
  const visible=sorted.filter(match=>(isGroup ? match.group_id ?? 'ungrouped' : match.round)===currentSection);
  const members=new Map();
  const matrixMatches=new Map();
  const extraMatches=[];
  if (isGroup) {
    for (const match of visible) {
      const {player1_id:a,player2_id:b}=match;
      const pair=[a,b].sort().join(':');
      if (!ready(match) || !a || !b || matrixMatches.has(pair)) {
        extraMatches.push(match);
        continue;
      }
      matrixMatches.set(pair,match);
      members.set(a,{id:a,name:match.player1_name,seed:match.player1_seed});
      members.set(b,{id:b,name:match.player2_name,seed:match.player2_seed});
    }
  }

  if (!matches.length) return <p className="text-muted mb-0">该赛事暂无对阵。</p>;
  return <>
    <DrawChoices label="项目" options={projects} current={currentProject} onSelect={id=>{setProject(id);setStage(null);setSection(null);}} />
    <DrawChoices label="阶段" options={stages} current={currentStage} onSelect={id=>{setStage(id);setSection(null);}} />
    <DrawChoices label={isGroup?'小组':'轮次'} options={sections} current={currentSection} onSelect={setSection} />
    {isGroup && members.size>0 && <GroupMatrix members={[...members.values()]} matches={[...matrixMatches.values()]} onSelect={openMatch} />}
    <div className="whu-result-grid">{(isGroup ? extraMatches : visible).map(renderCard)}</div>
  </>;
}

export default function ResultsWorkbench({tournamentId,user,tournamentStatus}) {
  const admin=user.role==='admin';
  const [events,setEvents]=useState([]);
  const [matches,setMatches]=useState(null);
  const [scope,setScope]=useState(null);
  const [query,setQuery]=useState('');
  const [selected,setSelected]=useState(null);
  const [startEditing,setStartEditing]=useState(false);
  const [error,setError]=useState('');
  const [confirming,setConfirming]=useState(false);
  const load=useCallback(async(reportFailure=false)=>{
    setError('');
    try {
      const [{data},eventResponse]=await Promise.all([
        axios.get(`/api/schedule/${tournamentId}/results`,auth()),
        axios.get(`/api/events/by-tournament/${tournamentId}`,auth())
      ]);
      setEvents(eventResponse.data);
      setMatches(data.map(row=>({
        ...row,
        player1_name:row.side_a,player2_name:row.side_b,
        player1_seed:row.seed_a,player2_seed:row.seed_b,
        player1_original_seed:row.original_seed_a,player2_original_seed:row.original_seed_b,
        player1_entry_id:row.entry_a,player2_entry_id:row.entry_b,
        winner_id:row.winner_entry_id ?? row.winner_id,
        player1_id:row.entry_a ?? row.player1_id,
        player2_id:row.entry_b ?? row.player2_id,
      })));
    } catch (err) {
      setError(err.response?.data?.error || '场次读取失败，请重试。');
      if(reportFailure)throw err;
    }
  },[tournamentId]);
  useEffect(()=>{load();},[load]);

  function canEdit(match) {
    const completedGroup=match.stage_type==='group' && (match.status==='finished' || !!match.score_detail);
    return ready(match) && !match.event_results_locked && (admin || (!match.qualification_locked && !match.advance_confirmed && !completedGroup));
  }
  function openMatch(match,edit=false) {
    if (edit && match.qualification_locked && !window.confirm('更正会重新计算小组排名。排名如有变化，尚未使用的淘汰签表将撤回，需重新确认出线。是否继续？')) return;
    setStartEditing(edit);
    setSelected({...match,court:match.prior_court || match.court,referee_name:match.referee_name || match.referee});
  }
  function submitDraw(match,action,payload={}) {
    return axios.post(`/api/draws/${match.stage_id}/${action}`,{
      ...payload,match:match.id,previous:match.score_detail
    },auth());
  }
  async function confirm(match) {
    const winner=match.winner_entry_id===match.entry_a ? match.side_a : match.side_b;
    if (!window.confirm(`确认 ${winner} 获胜？确认后仅管理员可修改比分。`)) return;
    setConfirming(true);
    try {
      await submitDraw(match,'confirm');
      await load();
    } catch (err) {
      setError(err.response?.data?.error || '晋级确认失败，请重试。');
    } finally {
      setConfirming(false);
    }
  }

  const search=query.trim().normalize('NFKC').toLowerCase();
  const currentScope=scope ?? (tournamentStatus==='finished' ? 'all' : 'draw');
  const visible=(matches || [])
    .filter(m=>[m.side_a,m.side_b,m.event,m.stage,m.venue,m.court,m.prior_court,`#${m.match_number}`].join(' ')
      .normalize('NFKC').toLowerCase().includes(search))
    .sort((a,b)=>a.match_number-b.match_number);
  const completed=(matches || []).filter(m=>m.status==='finished').length;
  const pending=(matches || []).filter(needsConfirmation).length;

  function fixtureLabel(match) {
    const stageMatches=(matches || []).filter(row=>row.stage_id===match.stage_id);
    const group=match.group_name && (/组$/.test(match.group_name) ? match.group_name : match.group_name+'组');
    const maxRound=Math.max(0,...stageMatches.map(row=>Number(row.round) || 0));
    const round=match.round==='third_place' ? '季军赛' :
      ['决赛','半决赛','四分之一决赛','八分之一决赛'][maxRound-Number(match.round)] || `第 ${match.round} 轮`;
    const peers=stageMatches.filter(row=>match.stage_type==='group' ? row.group_id===match.group_id : row.round===match.round)
      .sort((a,b)=>a.position-b.position || a.id-b.id);
    return [match.event,match.stage,match.stage_type==='group' ? group : round,`第 ${peers.findIndex(row=>row.id===match.id)+1} 场`]
      .filter(Boolean).join(' · ');
  }

  const renderCard=match=><MatchResult key={match.id} match={{...match,court:match.court || match.prior_court}} onSelect={()=>openMatch(match)}>
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <small className="text-muted">{[`#${match.match_number}`,fixtureLabel(match),
            match.starts_at?.replace('T',' '),match.venue].filter(Boolean).join(' · ')}</small>
          {canEdit(match) && <button type="button" className="btn btn-outline-primary btn-sm ms-auto"
            onClick={()=>openMatch(match,true)}>{match.score_detail?'改比分':'录比分'}</button>}
          {admin && !match.event_results_locked && needsConfirmation(match) && <button className="btn btn-primary btn-sm" disabled={confirming}
            onClick={()=>confirm(match)}>{match.round==='third_place' || finalRound(match,matches)?'确认名次':'确认晋级'}</button>}
        </div>
      </MatchResult>;

  return <section className="tb-panel results-workbench">
    <header className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <h2 className="h4 mb-1">{tournamentStatus==='finished' ? '成绩汇总' : '比分与晋级'}</h2>
        {matches && <div className="small text-muted">已完赛 {completed} / {matches.length} 场{admin && pending>0 && ` · 待确认 ${pending} 场`}</div>}
      </div>
      <RefreshButton label="刷新场次" disabled={confirming} onRefresh={()=>load(true)} />
    </header>
    <EventFinalResults events={events} admin={admin} onChanged={async()=>{setSelected(null);await load();}} />
    {tournamentStatus==='finished' && matches && <FinalPlacings matches={matches} />}
    <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
      <div className="btn-group" role="group" aria-label="场次范围">
        {[['draw','按签表'],['all','全部场次']].map(([value,label])=>
          <button key={value} type="button" aria-pressed={!search && currentScope===value}
            className={`btn btn-sm ${!search && currentScope===value?'btn-primary':'btn-outline-secondary'}`}
            onClick={()=>{setScope(value);setQuery('');}}>{label}</button>)}
      </div>
      {currentScope!=='draw' && <input type="search" className="form-control results-search" aria-label="搜索全部场次"
        placeholder="搜索选手、场地或场次编号" value={query} onChange={e=>setQuery(e.target.value)} />}
    </div>
    {error && <p role="alert" className="alert alert-warning">{error}</p>}
    {!matches && !error && <p role="status">正在读取场次…</p>}
    {matches && currentScope!=='draw' && !visible.length && <p className="text-muted mb-0">{search?'没有匹配的场次。':
      '该赛事暂无对阵。'}</p>}
    {matches && currentScope==='draw' ?
      <DrawResults matches={matches} renderCard={renderCard} openMatch={match=>openMatch(match,canEdit(match))} /> :
      <div className="whu-result-grid">{visible.map(renderCard)}</div>}
    {selected && <ScoreModal show internal user={user} match={selected} startEditing={startEditing}
      readOnly={!canEdit(selected)}
      allowClear={!selected.advance_confirmed && !selected.qualification_locked}
      saveResult={selected.draw_version ? payload=>submitDraw(selected,'score',payload) : undefined}
      onHide={()=>setSelected(null)} onSaved={()=>{setSelected(null);load();}} />}
  </section>;
}
