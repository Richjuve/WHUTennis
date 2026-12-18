import RefreshButton from './RefreshButton';
import React,{useEffect,useState} from 'react';
import axios from 'axios';
import {Link} from 'react-router-dom';
import {matchScore,matchScorePoint} from './MatchPresentation';
import './TennisStatistics.css';
import SelectableMenu from './SelectableMenu';

function Score({record}) {
  const {sets}=matchScore(record);
  return <span className="tennis-stat-score">{sets.map((set,i)=><span className="whu-set-score" key={i}>{matchScorePoint(set[0])}–{matchScorePoint(set[1])}</span>)}</span>;
}
function Cards({items}) {return <div className="tennis-stat-cards">{items.map(([label,value,action])=><div className="tennis-stat-card" key={label}>
  <span>{label}</span>{action?<button type="button" onClick={action}>{value}</button>:<strong>{value}</strong>}
</div>)}</div>;}
function useStats(url,revision) {
  const [request,setRequest]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();setRequest(null);
    const token=localStorage.getItem('token');
    axios.get(url,{signal:controller.signal,headers:token?{Authorization:`Bearer ${token}`}:{}})
      .then(({data})=>setRequest({url,data})).catch(e=>{if(!axios.isCancel(e))setRequest({url,error:true});});
    return ()=>controller.abort();
  },[url,revision]);
  return [request?.url===url?request:null,async()=>{
    const token=localStorage.getItem('token');
    const {data}=await axios.get(url,{headers:token?{Authorization:`Bearer ${token}`}:{}});
    setRequest({url,data});
  }];
}
function Record({record}) {return <div className="tennis-stat-record">
  <div><strong>{record.a}{record.retired&&record.loser===record.a&&<span className="match-detail-mark"> RET.</span>} <span className="tennis-stat-muted">vs</span> {record.b}{record.retired&&record.loser===record.b&&<span className="match-detail-mark"> RET.</span>}</strong><Score record={record}/></div>
  <Link to={`/tournament/${record.tournament_id}`}>{[record.year,record.tournament,record.event,record.stage].filter(Boolean).join(' · ')}</Link>
  {record.winner&&<span className="tennis-stat-muted">{record.winner} 胜</span>}
  {record.confirmed===false && <span className="tennis-stat-muted">成绩暂定</span>}
</div>;}

export function CareerOverview({profile}) {
  const [discipline,setDiscipline]=useState('singles'),[year,setYear]=useState(''),[selected,setSelected]=useState(null),[showTitles,setShowTitles]=useState(false);
  const records=(profile.career||[]).filter(m=>m.discipline===discipline&&(!year||String(m.year)===year));
  const registrations=profile.registrations.filter(r=>!year||String(r.season_year)===year);
  const titles=registrations.flatMap(r=>(r.achievements||[]).filter(a=>a.discipline===discipline&&a.final&&a.label==='冠军').map(a=>({...a,tournament:r.tournament,tournament_id:r.tournament_id})));
  const wins=records.filter(m=>m.won).length;
  const years=[...new Set(profile.registrations.map(r=>r.season_year).filter(Boolean))].sort((a,b)=>b-a);
  const entered=registrations.filter(r=>r.projects.some(p=>p.event_type=== (discipline==='singles'?'mens_singles':'open_doubles') || discipline==='singles' && p.event_type==='womens_singles') || (r.achievements||[]).some(a=>a.discipline===discipline) || records.some(m=>m.tournament_id===r.tournament_id)).length;
  return <section className="tennis-stat-career" aria-label="选手生涯概览">
    <div className="tennis-stat-heading"><div><span className="tennis-stat-eyebrow">PLAYER CAREER</span><h3>生涯概览</h3></div>
      <div className="tennis-stat-controls"><div className="tennis-stat-segments" aria-label="比赛类型">{[['singles','单打'],['doubles','双打']].map(([value,label])=><button type="button" key={value} aria-pressed={discipline===value} onClick={()=>{setDiscipline(value);setSelected(null);setShowTitles(false);}}>{label}</button>)}</div>
        <SelectableMenu label="生涯年份" value={year} options={[{value:'',label:'全部年份'},...years.map(y=>({value:String(y),label:String(y)}))]}
          onChange={value=>{setYear(value);setSelected(null);setShowTitles(false);}} />
      </div>
    </div>
    <Cards items={[["参赛届数",entered],["胜／负",`${wins} / ${records.length-wins}`],["胜率",records.length?`${Math.round(wins/records.length*100)}%`:'—'],["冠军次数",titles.length,()=>setShowTitles(v=>!v)]]}/>
    <div className="tennis-stat-form"><span>最近五场</span>{records.slice(0,5).map(m=><button type="button" key={m.id} className={`tennis-form-badge ${m.won?'is-win':'is-loss'}`} aria-label={`${m.won?'胜':'负'}：${m.a} 对 ${m.b}`} aria-pressed={selected?.id===m.id} onClick={()=>setSelected(selected?.id===m.id?null:m)}>{m.won?'W':'L'}</button>)}{!records.length&&<span className="tennis-stat-muted">暂无实际完赛记录</span>}</div>
    {selected&&<Record record={selected}/>}
    {showTitles&&<div className="tennis-stat-titles">{titles.length?titles.map((t,i)=><div key={i}><Link to={`/tournament/${t.tournament_id}`}>{t.tournament} · {t.event}</Link><span>{t.confirmed?'冠军':'冠军 · 成绩暂定'}</span></div>):<p>暂无冠军记录。</p>}</div>}
    <p className="tennis-stat-footnote">胜负按实际完赛统计，含 RET，不含轮空和 W/O。最近战绩由新到旧排列；各届名次见下方历史记录，未锁定成绩仍可能调整。</p>
  </section>;
}

export function HeadToHead({matchId,revision}) {
  const [request,reload]=useStats(`/api/statistics/matches/${matchId}/h2h`,revision);
  if(!request)return <p className="tennis-stat-footnote" role="status">正在读取历史交手…</p>;
  if(request.error)return <button type="button" className="tennis-stat-retry" onClick={()=>reload().catch(()=>{})}>历史交手读取失败，重试</button>;
  const data=request.data;if(!data.available)return null;
  return <section className="tennis-h2h" aria-label="历史交手">
    <div className="tennis-h2h-board"><div><span>{data.a}</span><strong>{data.wins[0]}<small> 胜</small></strong></div><div><h3>历史交手</h3><span>{data.total?`共 ${data.total} 次`:'双方首次交手'}</span></div><div><span>{data.b}</span><strong>{data.wins[1]}<small> 胜</small></strong></div></div>
    {data.matches[0]&&<><Record record={data.matches[0]}/>{data.total>1&&<details><summary>查看其余 {data.total-1} 次交手</summary>{data.matches.slice(1).map(m=><Record key={m.id} record={m}/>)}</details>}</>}
    <p className="tennis-stat-footnote">不含本场、轮空及 W/O；双打按完整组合统计。</p>
  </section>;
}

export function TournamentStatistics({tournamentId}) {
  const [event,setEvent]=useState(''),[expanded,setExpanded]=useState(false);
  const [request,reload]=useStats(`/api/statistics/tournaments/${tournamentId}${event?`?event_id=${event}`:''}`);
  if(!request)return <p role="status" className="tennis-stat-empty">正在汇总赛事数据…</p>;
  if(request.error)return <button type="button" className="tennis-stat-retry" onClick={()=>reload().catch(()=>{})}>赛事统计读取失败，重试</button>;
  const data=request.data,s=data.summary,max=Math.max(1,...data.colleges.map(c=>c.count));
  return <section className="tennis-tournament-stats">
    <div className="tennis-stat-heading"><div><span className="tennis-stat-eyebrow">TOURNAMENT INSIGHTS</span><h2>{data.tournament.status==='finished'?'赛事回顾':'赛事数据'}</h2>{data.provisional&&<span className="tennis-stat-muted">成绩暂定 · 尚有项目未锁定</span>}</div>
      <div className="tennis-stat-controls"><SelectableMenu label="统计项目" value={event} options={[{value:'',label:'全部项目'},...data.events.map(e=>({value:String(e.id),label:e.name}))]}
          onChange={value=>{setEvent(value);setExpanded(false);}} /><RefreshButton label="更新数据" onRefresh={reload} /></div>
    </div>
    <Cards items={[["报名人数",s.players],["覆盖学院",s.colleges],["已完成场次",s.completed],["完成进度",s.total?`${Math.round(s.completed/s.total*100)}%`:'—']]}/>
    <section className="tennis-stat-panel"><h3>项目成绩</h3>{data.placings.length?data.placings.map((p,i)=><div className="tennis-medals" key={i}><strong>{p.event} · {p.stage}</strong><div>{[['冠军',p.champion],['亚军',p.runnerUp],['季军',p.third]].map(([label,name])=><div key={label}><span>{label}</span><strong>{name||'待产生'}</strong></div>)}</div></div>):<p className="tennis-stat-muted">项目名次尚未产生。</p>}</section>
    <div className="tennis-stat-detail-grid"><section className="tennis-stat-panel"><h3>学院参赛分布</h3><p className="tennis-stat-muted">按当届报名资料统计，不作学院成绩排名</p>
      {(expanded?data.colleges:data.colleges.slice(0,6)).map(c=><div className="tennis-college-row" key={c.name}><div><span>{c.name}</span><strong>{c.count} 人</strong></div><div className="tennis-college-track"><span style={{width:`${c.count/max*100}%`}}/></div></div>)}
      {!data.colleges.length&&<p>暂无报名数据。</p>}{data.colleges.length>6&&<button className="tennis-stat-retry" type="button" onClick={()=>setExpanded(v=>!v)}>{expanded?'收起':'查看全部学院'}</button>}
    </section><section className="tennis-stat-panel"><h3>赛事特点</h3><dl className="tennis-stat-facts">{[['已编排场次（不含轮空）',s.total],['独立抢七完赛',s.tiebreak7],['独立抢十完赛',s.tiebreak10],['含盘末 Tie-Break 的场次',s.setTiebreaks],['打满决胜盘',s.decidingSets],['弃权 W/O',s.walkovers],['退赛 RET',s.retirements]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="tennis-stat-footnote">独立 Tie-Break 与盘末抢七分开；决胜盘仅统计多盘制正常完赛。比分更正后可更新数据。</p></section></div>
  </section>;
}
