import {seededName} from './playerLabel';
import React, {useState} from 'react';
import './MatchPresentation.css';

export function useGroupView(stageId, groups) {
  const [chosen,setChosen]=useState(()=>sessionStorage.getItem(`whu.group.${stageId}`));
  const [view,setCurrentView]=useState(()=>sessionStorage.getItem(`whu.group-view.${stageId}`)==='ranking'?'ranking':'matches');
  function setView(value) {
    setCurrentView(value);
    sessionStorage.setItem(`whu.group-view.${stageId}`,value);
  }
  return {
    group:groups.find(group=>String(group.id)===chosen) || groups[0],
    view,setView,
    selectGroup:id=>{
      const value=String(id);
      setChosen(value);
      sessionStorage.setItem(`whu.group.${stageId}`,value);
    }
  };
}

export function GroupNavigation({groups,group,view,setView,selectGroup,action}) {
  if (!group) return null;
  return <div className="whu-group-nav">
    <nav className="whu-group-links" aria-label="选择小组">
      {groups.map(item=><button key={item.id} type="button" aria-pressed={item.id===group.id}
        onClick={()=>selectGroup(item.id)}>{item.name}</button>)}
    </nav>
    <hr className="whu-group-divider" />
    <div className="d-flex align-items-center justify-content-between gap-2">
    <div className="whu-group-views" role="group" aria-label={`${group.name}视图`}>
      <button type="button" aria-pressed={view==='matches'} onClick={()=>setView('matches')}>对阵</button>
      <button type="button" aria-pressed={view==='ranking'} onClick={()=>setView('ranking')}>排名</button>
    </div>
    {action}
    </div>
  </div>;
}

function details(match) {
  try { return JSON.parse(match.score_detail) || {}; } catch { return {}; }
}

function scores(data) {
  return Array.isArray(data.score) ? [data.score] : Array.isArray(data.sets) ? data.sets : [];
}

export function matchScore(match) {
  const data=details(match);
  return {data,sets:scores(data)};
}

export function resultMark(data,winner,player) {
  if (!data.walkover || winner==null || player==null) return '';
  const won=Number(winner)===Number(player);
  return data.walkoverType==='ret' ? (won?'':'RET.') : (won?'W/O':'');
}

export function matchScorePoint(value) {
  const point=String(value ?? '—');
  const annotated=point.match(/^(\d+)\((\d+)\)$/);
  return annotated ? <>{annotated[1]}<sup>{annotated[2]}</sup></> : point;
}

export function matchStatus(match) {
  if (match.status==='bye') return '轮空';
  if (match.status==='finished' || match.winner_id || match.winner_entry_id) return '已完赛';
  return match.status==='in_progress' ? '进行中' : '待赛';
}

export function matchTableSize(names,columns,{matrix=false}={}) {
  // CJK characters typically occupy more space than Latin letters.
  const longest=Math.max(0,...names.map(name=>Array.from(String(name || '')).reduce(
    (width,char)=>width+(/[^\u0000-\u024f]/.test(char)?1:.62),0)));
  const width=Math.max(8.5,Math.min(15,Math.ceil(longest*.9375)+1.5));
  const lines=Math.max(1,Math.ceil(longest*.9375/(width-1.5)));
  return {
    '--whu-table-min':`${width*columns}rem`,
    '--whu-row-height':`${Math.max(matrix?3.8:3,1.5+Math.min(lines,3)*1.4)}rem`
  };
}

export function GroupMatrix({members,matches,onSelect}) {
  const key=(a,b)=>[Number(a),Number(b)].sort((x,y)=>x-y).join(':');
  const pairings=new Map(matches.map(match=>[key(match.player1_entry_id ?? match.player1_id,match.player2_entry_id ?? match.player2_id),match]));
  if (!members.length) return <p className="text-muted">本组暂无参赛名单。</p>;
  return <div className="whu-matrix-scroll" tabIndex={0} role="region" aria-label="小组对阵矩阵，可横向滚动">
    <table className="whu-match-matrix" style={matchTableSize(members.map(member=>member.name),members.length+1,{matrix:true})}>
      <thead><tr><th scope="col">选手</th>{members.map(member=><th scope="col" key={member.id}><span className="whu-cell-name" title={seededName(member.name,member.seed)}>{seededName(member.name,member.seed)}</span></th>)}</tr></thead>
      <tbody>{members.map(row=><tr key={row.id}>
        <th scope="row"><span className="whu-cell-name" title={seededName(row.name,row.seed)}>{seededName(row.name,row.seed)}</span></th>
        {members.map(col=>{
          if (row.id===col.id) return <td className="whu-matrix-diagonal" key={col.id}>—</td>;
          const match=pairings.get(key(row.id,col.id));
          if (!match) return <td key={col.id}>未编排</td>;
          const data=details(match);
          const side=Number(match.player1_entry_id ?? match.player1_id)===Number(row.id) ? 0 : 1;
          const winner=match.winner_entry_id ?? match.winner_id;
          const result=winner ? (Number(winner)===Number(row.id) ? '胜' : '负') : '';
          const score=scores(data).map(set=>`${set[side]}–${set[1-side]}`).join('  ');
          const status=matchStatus(match);
          const mark=resultMark(data,winner,row.id);
          return <td key={col.id}><button type="button" className={result==='胜'?'is-win':''}
            aria-label={`${seededName(row.name,row.seed)} 对 ${seededName(col.name,col.seed)}， ${result || status}${mark ? ' '+mark : ''}${score ? ' '+score : ''}`}
            onClick={()=>onSelect(match)}>
            {match.match_number && <span className="whu-match-number">#{match.match_number}</span>}
            <span>{result || status}{mark ? ' · '+mark : ''}</span>
            {score && <span className="whu-set-score">{score}</span>}
          </button></td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

export function MatchResult({match,onSelect,children}) {
  const data=details(match), sets=scores(data);
  const winner=match.winner_entry_id ?? match.winner_id;
  const names=[match.a || match.player1_name,match.b || match.player2_name];
  const seeds=[match.player1_seed,match.player2_seed];
  const ids=[match.player1_entry_id ?? match.player1_id,match.player2_entry_id ?? match.player2_id];
  const status=matchStatus(match);
  return <article className="whu-result-card">
    <button type="button" className="whu-result-open" onClick={()=>onSelect(match)}
      aria-label={`查看比赛详情：${names[0] || '待定'} 对 ${names[1] || '待定'}`}>
      <span className="whu-result-meta"><span>{[match.match_number && `#${match.match_number}`,status,match.qualification_pairing].filter(Boolean).join(' · ')}</span>{match.court && <span>{match.court}</span>}</span>
      {names.map((name,i)=>{
        const won=winner!=null && Number(winner)===Number(ids[i]);
        const mark=resultMark(data,winner,ids[i]);
        return <span className={`whu-result-row${won?' is-win':''}`} key={i}>
          <span className="whu-result-name">{won && <span aria-label="获胜">✓ </span>}
            {seededName(name || (status==='轮空'?'轮空':'待定'),seeds[i],i===0?match.player1_original_seed:match.player2_original_seed)}
            {mark && <span className="match-detail-mark">{mark}</span>}</span>
          {sets.map((set,j)=><span className="whu-set-score" key={j}>{matchScorePoint(set[i])}</span>)}
        </span>;
      })}
    </button>
    {children && <div className="whu-result-actions">{children}</div>}
  </article>;
}
