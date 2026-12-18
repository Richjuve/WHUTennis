import React, {useEffect,useState} from 'react';
import axios from 'axios';
import {matchScore, matchScorePoint, resultMark, matchStatus} from './MatchPresentation';
import {HeadToHead} from './TennisStatistics';
import {seededName} from './playerLabel';

function scoringSummary(match,config) {
  if (config.format==='match_tiebreak') return `独立抢${Number(config.target)===10?'十':'七'} · 净胜 ${config.winBy || 2} 分`;
  if (match.match_type==='team') return '团体赛 · 子场胜负';
  const series={1:'一盘制',3:'三盘两胜',5:'五盘三胜'}[config.bestOfSets];
  const tiebreak=config.setTiebreak;
  return [
    series,
    config.gamesPerSet && `每盘 ${config.gamesPerSet} 局`,
    tiebreak?.enabled===false ? '盘末不设抢七／抢十' : tiebreak?.target && `盘末抢${Number(tiebreak.target)===10?'十':'七'}`,
    Number(config.bestOfSets)>1 && config.decidingSet?.mode==='super_tiebreak' && '决胜盘抢十'
  ].filter(Boolean).join(' · ');
}

function scheduleTime(startsAt) {
  return startsAt?.slice(0,16).replace('T',' ');
}

export default function MatchDetails({match,matchId,onNavigate,scoringConfig,internal=false,notes}) {
  const [request,setRequest]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    const token=localStorage.getItem('token');
    axios.get(`/api/matches/${matchId}/detail`,{
      params:internal ? {internal:1} : undefined,
      headers:token ? {Authorization:`Bearer ${token}`} : undefined,
      signal:controller.signal
    }).then(({data})=>setRequest({id:matchId,data})).catch(error=>{
      if (!axios.isCancel(error)) setRequest({id:matchId,error:true});
    });
    return ()=>controller.abort();
  },[matchId,internal]);

  const current=request?.id===matchId ? request : null;
  const original=match.id===matchId;
  const detail=current?.data || (original ? match : null);
  if (!detail) return <div className="match-detail">
    <button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>onNavigate(match.id)}>返回本场</button>
    <p className="mb-0 mt-3" role="status">{current?.error?'无法读取下一场详情。':'正在读取下一场…'}</p>
  </div>;

  const {data,sets}=matchScore(detail);
  const winner=detail.winner_entry_id ?? detail.winner_id;
  const players=['player1','player2'].map(side=>({
    id:detail[side+'_entry_id'] ?? detail[side+'_id'],
    name:seededName(detail[side+'_name'] || '待定',detail[side+'_seed'],detail[side+'_original_seed'])
  }));
  const context=[detail.match_number && `#${detail.match_number}`,detail.event, detail.group_name || detail.round_name || detail.stage].filter(Boolean);
  const next=detail.next_match;
  const winnerName=players.find(player=>winner!=null && Number(player.id)===Number(winner))?.name;
  const canOpenNext=next?.starts_at && next.player1_name && next.player2_name;
  const rules=scoringSummary(detail,detail.effective_scoring_config || scoringConfig);
  const time=scheduleTime(detail.starts_at);
  const scheduleVisible=!!current?.data || internal;
  const location=scheduleVisible && [detail.venue,detail.court].filter(Boolean).join(' · ');
  const metadata=[
    ['开赛时间',time && `${time}（北京时间）`],
    ['场地',location],
    ['裁判',scheduleVisible && detail.referee_name],
    ['赛制',rules],
    ['内部备注',internal && original && notes]
  ].filter(([,value])=>value);

  return <div className="match-detail">
    <div className="match-detail-heading">
      {original ? <span>{context.join(' · ')}</span> :
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>onNavigate(match.id)}>返回本场</button>}
      <span className="match-detail-status">{matchStatus(detail)}</span>
    </div>
    {!original && <p className="small text-muted mb-2">{context.join(' · ')}</p>}
    <div className="table-responsive match-detail-board">
      <table aria-label="本场比分">
        <thead><tr>
          <th scope="col">参赛单位</th>
          {sets.map((_,index)=><th key={index} scope="col">
            {detail.match_type==='team'?'胜场':data.format==='match_tiebreak'?'抢七／抢十':`第 ${index+1} 盘`}
          </th>)}
        </tr></thead>
        <tbody>{players.map((player,index)=>{
          const won=winner!=null && Number(player.id)===Number(winner);
          const mark=resultMark(data,winner,player.id);
          return <tr key={index} className={won?'is-winner':''}>
            <th scope="row">{player.name}{mark && <span className="match-detail-mark">{mark}</span>}</th>
            {sets.map((set,number)=><td key={number} className="whu-set-score">{matchScorePoint(set[index])}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <HeadToHead matchId={matchId} revision={detail.score_detail} />
    {metadata.length>0 && <dl className="match-detail-metadata">
      {metadata.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
    {next && winnerName && <div className="match-detail-advance">
      <strong>{winnerName} 晋级{next.round_name}</strong>
      {canOpenNext && <button type="button" className="btn btn-sm btn-outline-primary" onClick={()=>onNavigate(next.id)}>查看下一场</button>}
    </div>}
    {current?.error && <p className="small text-muted mb-0" role="status">赛制或赛程补充信息暂不可用。</p>}
  </div>;
}
