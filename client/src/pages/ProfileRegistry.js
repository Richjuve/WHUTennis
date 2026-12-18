import React,{useCallback,useEffect,useState} from 'react';
import axios from 'axios';
import {Modal} from 'react-bootstrap';
import ManagementForm from '../components/ManagementForm';
import ProfileFields from '../components/ProfileFields';
import {CareerOverview} from '../components/TennisStatistics';

const auth=()=>({headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
const fresh=()=>({name:'',student_id:'',gender:'',college:'',phone:''});
const actions={create:'创建档案',update:'修改档案',register:'登记赛事',registration_update:'修改本届资料',active:'恢复使用',inactive:'停用档案',withdrawn:'退出赛事',merge:'合并档案',remove_registration:'移除本届报名'};
const fieldNames={name:'姓名',gender:'性别',student_id:'学号',college:'学院',phone:'电话'};
const time=value=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'})
  .format(new Date(value.replace(' ','T')+'Z'));
function logChanges(log) {
  try {
    const before=JSON.parse(log.before_data || '{}'),after=JSON.parse(log.after_data || '{}');
    if(before.source && after.target) return `P${before.source} → P${after.target}`;
    return Object.entries(fieldNames).filter(([key])=>(before[key] || '')!==(after[key] || ''))
      .map(([key,label])=>`${label}　${before[key] || '未填写'} → ${after[key] || '未填写'}`).join(' · ');
  } catch {return '';}
}

export default function ProfileRegistry({tournamentId,onChanged,embedded=false}) {
  const [query,setQuery]=useState('');
  const [state,setState]=useState('');
  const [page,setPage]=useState(1);
  const [filters,setFilters]=useState({gender:'',college:'',year:'',event_tournament:'',history:''});
  const [options,setOptions]=useState({colleges:[],years:[],tournaments:[]});
  const changeFilter=(key,value)=>{setFilters(current=>({...current,[key]:value}));setPage(1);};
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [editor,setEditor]=useState(null);
  const [formError,setFormError]=useState('');
  const [busy,setBusy]=useState(false);
  const [detail,setDetail]=useState(null);
  const [refresh,setRefresh]=useState(0);
  const reload=useCallback(()=>setRefresh(count=>count+1),[]);

  useEffect(()=>{
    const controller=new AbortController();
    axios.get('/api/profiles/filters',{...auth(),signal:controller.signal}).then(({data})=>setOptions(data))
      .catch(err=>{if(!axios.isCancel(err))setError('筛选条件读取失败，请刷新重试。');});
    return ()=>controller.abort();
  },[refresh]);

  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);
    const timer=setTimeout(()=>{
      axios.get('/api/profiles',{...auth(),signal:controller.signal,params:{
        q:query,status:state,page,tournament_id:tournamentId,...filters
      }}).then(({data})=>{setResult(data);setError('');})
        .catch(err=>{if(!axios.isCancel(err))setError(err.response?.data?.error || '档案读取失败。');})
        .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    },180);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[query,state,page,tournamentId,refresh,filters]);

  async function inspect(id,edit=false) {
    setBusy(true);setError('');
    try {
      const {data}=await axios.get(`/api/profiles/${id}`,auth());
      if(edit){setFormError('');setEditor(data);}else setDetail(data);
    } catch(err){setError(err.response?.data?.error || '读取档案失败。');}
    finally{setBusy(false);}
  }
  async function save(event) {
    event.preventDefault();setBusy(true);setFormError('');
    try {
      if(editor.id) await axios.put(`/api/profiles/${editor.id}`,{...editor,previous:editor.revision},auth());
      else await axios.post('/api/profiles',editor,auth());
      setEditor(null);reload();await onChanged?.();
    } catch(err){setFormError(err.response?.data?.error || '保存失败。');}
    finally{setBusy(false);}
  }
  async function register(profile) {
    setBusy(true);setError('');
    try {
      await axios.post(`/api/profiles/${profile.id}/register`,{tournament_id:tournamentId},auth());
      reload();await onChanged?.();
    } catch(err){setError(err.response?.data?.error || '登记失败。');}
    finally{setBusy(false);}
  }
  async function deleteProfile() {
    if (!window.confirm(`删除「${detail.name}」的选手档案？此操作无法撤销。`)) return;
    setBusy(true);setError('');
    try {
      await axios.delete(`/api/profiles/${detail.id}`,{...auth(),data:{previous:detail.revision}});
      setDetail(null);reload();await onChanged?.();
    } catch(err){setError(err.response?.data?.error || '删除档案失败。');}
    finally{setBusy(false);}
  }
  async function changeStatus() {
    setBusy(true);setError('');
    try {
      await axios.post(`/api/profiles/${detail.id}/status`,{
        previous:detail.revision,status:detail.status==='active'?'inactive':'active'
      },auth());
      setDetail(null);reload();
    } catch(err){setError(err.response?.data?.error || '更新状态失败。');}
    finally{setBusy(false);}
  }
  async function merge(target) {
    if(!window.confirm(`将 P${detail.id}「${detail.name}」合并到 P${target.id}「${target.name}」？请确认是同一个人。各届报名快照和比赛记录会保留。`))return;
    setBusy(true);setError('');
    try {
      const {data}=await axios.get(`/api/profiles/${target.id}`,auth());
      await axios.post(`/api/profiles/${detail.id}/merge`,{
        previous:detail.revision,target:data.id,target_previous:data.revision
      },auth());
      setDetail(null);reload();await onChanged?.();
    } catch(err){setError(err.response?.data?.error || '合并失败。');}
    finally{setBusy(false);}
  }

  return <div className="tournament-builder management-page">
    {!embedded && <header className="tb-hero management-hero">
      <div><h1>选手档案</h1><p>维护跨赛事身份资料，查询历届参赛记录。</p></div>
    </header>}
    <section className={embedded?'profile-registry':'tb-workspace profile-registry'}>
      <div className="management-panel-heading">
        <div><h2>跨赛事选手档案</h2><p className="management-hint">修改档案用于今后的报名，历届赛事保留各自的资料快照。</p></div>
        <button type="button" className="tb-button tb-button-primary" disabled={busy} onClick={()=>{setFormError('');setEditor(fresh());}}>新建档案</button>
      </div>
      <div className="profile-toolbar">
        <input type="search" className="form-control" placeholder="搜索姓名、学号、学院或 P 编号" aria-label="搜索跨赛事档案"
          value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} />
        <button type="button" className="tb-button management-secondary" disabled={!query && !state && !Object.values(filters).some(Boolean)}
          onClick={()=>{setQuery('');setState('');setFilters({gender:'',college:'',year:'',event_tournament:'',history:''});setPage(1);}}>清除筛选</button>
      </div>
      <div className="profile-filter-grid" aria-label="档案筛选">
        <label>性别<select className="whu-compact-select" value={filters.gender} onChange={e=>changeFilter('gender',e.target.value)}>
          <option value="">全部性别</option><option value="男">男</option><option value="女">女</option>
        </select></label>
        <label>档案学院<select className="whu-compact-select" value={filters.college} onChange={e=>changeFilter('college',e.target.value)}>
          <option value="">全部学院</option>{options.colleges.map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label>参赛年份<select className="whu-compact-select" value={filters.year} onChange={e=>{changeFilter('year',e.target.value);changeFilter('event_tournament','');}}>
          <option value="">全部年份</option>{options.years.map(value=><option key={value}>{value}</option>)}
        </select></label>
        <label>参赛赛事<select className="whu-compact-select" value={filters.event_tournament} onChange={e=>changeFilter('event_tournament',e.target.value)}>
          <option value="">全部赛事</option>{options.tournaments.filter(t=>!filters.year || String(t.season_year)===filters.year).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>
        <label>参赛记录<select className="whu-compact-select" value={filters.history} onChange={e=>changeFilter('history',e.target.value)}>
          <option value="">全部记录</option><option value="yes">有参赛记录</option><option value="no">无参赛记录</option>
        </select></label>
        <label>档案状态<select className="whu-compact-select" value={state} onChange={e=>{setState(e.target.value);setPage(1);}}>
          <option value="">全部状态</option><option value="active">在用档案</option><option value="inactive">已停用</option>
        </select></label>
      </div>
      <p className="management-hint" aria-live="polite">{loading?'正在筛选…':`符合条件 ${result?.total ?? 0} 人`} · 年份与赛事按历届报名筛选，已删除赛事不计入记录。</p>
      {error && !detail && <p className="alert alert-warning mt-2" role="alert">{error}</p>}
      {loading ? <p className="management-empty" role="status">正在读取档案…</p> :
        result?.rows.length ? <ul className="management-list">
          {result.rows.map(profile=><li className="management-row profile-registry-row" key={profile.id}>
            <div className="management-row-content">
              <h3 className="profile-row-title">
                <button type="button" className="profile-open-link" disabled={busy}
                  aria-label={`查看${profile.name}的档案与历史`} onClick={()=>inspect(profile.id)}>{profile.name}</button>
                <span className="profile-code">P{profile.id}</span>
              </h3>
              <div className="profile-row-facts">
                {profile.gender && <span>{profile.gender}</span>}
                {profile.college && <span className="profile-row-college">{profile.college}</span>}
                {profile.student_id && <span>学号 {profile.student_id}</span>}
                {!profile.gender && !profile.college && !profile.student_id && <span>基础资料待补充</span>}
              </div>
              <div className="management-meta"><span>{profile.registration_count} 届参赛记录</span>
                {profile.identity_conflict===1 && <span className="profile-warning">同学号档案待核对</span>}
                {profile.status==='inactive' && <span className="management-pill is-neutral">已停用</span>}
              </div>
            </div>
            <div className="management-actions profile-row-actions">
              {tournamentId && profile.local_registration_id && <span className="management-pill is-neutral">已登记本届</span>}
              {tournamentId && !profile.local_registration_id && <button type="button" className="tb-button management-secondary"
                disabled={busy || profile.status!=='active'} onClick={()=>register(profile)}>
                登记到本届
              </button>}
              <button type="button" className="tb-button management-secondary" disabled={busy} onClick={()=>inspect(profile.id,true)}>编辑</button>
            </div>
          </li>)}
        </ul> : <p className="management-empty">暂无符合条件的档案。</p>}
      {result && <div className="profile-pagination">
        <span className="small text-muted">共 {result.total} 人 · 第 {page} 页</span>
        <button type="button" className="tb-button management-secondary" disabled={page<=1 || loading} onClick={()=>setPage(p=>p-1)}>上一页</button>
        <button type="button" className="tb-button management-secondary" disabled={page*30>=result.total || loading} onClick={()=>setPage(p=>p+1)}>下一页</button>
      </div>}
    </section>

    {editor && <ManagementForm title={editor.id?`编辑档案 · P${editor.id}`:'新建选手档案'} submitLabel="保存档案"
      busy={busy} error={formError} onClose={()=>setEditor(null)} onSubmit={save}>
      <ProfileFields value={editor} onChange={e=>setEditor({...editor,[e.target.name]:e.target.value})} />
    </ManagementForm>}

    {detail && <Modal show centered scrollable onHide={busy?undefined:()=>{setDetail(null);setError('');}}
      dialogClassName="tournament-builder management-dialog profile-detail-dialog" size="xl">
      <Modal.Header closeButton={!busy}><Modal.Title as="h2">{detail.name} · P{detail.id}</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <p className="alert alert-warning" role="alert">{error}</p>}
        <dl className="profile-info">{fieldsForDetail(detail)}</dl>
        <CareerOverview key={detail.id} profile={detail} />
        <h3 className="h6">历届报名与成绩</h3>
        {detail.registrations.map(registration=><details key={registration.id} className="profile-history">
          <summary><strong>{registration.tournament}</strong>
            <span className="small text-muted"> · {registration.registration_status==='withdrawn'?'已退出':'已登记'}</span>
          </summary>
          <p className="management-hint">当届资料 · {[registration.name,registration.gender,registration.college,registration.student_id].filter(Boolean).join(' · ')}</p>
          {registration.achievements?.length>0 && <div className="profile-achievements">
            {registration.achievements.map(achievement=><div key={achievement.event_id} className="profile-achievement">
              <span>{achievement.event}{achievement.team?'（队伍成绩）':''}</span>
              <strong>{achievement.label}</strong>
              {achievement.group && <span className="small text-muted">{achievement.group}</span>}
              {achievement.final && <span className="small text-muted">{achievement.confirmed?'最终成绩已确认':'成绩尚未锁定'}</span>}
            </div>)}
          </div>}
          <ul className="profile-projects">{registration.projects.map((project,index)=><li key={index}>
            {project.event} · {project.display_name}{project.seed?` [${project.seed}]`:''} · {['withdrawn','inactive'].includes(project.status)?'已退出':'有效报名'}
          </li>)}</ul>
          {registration.results.length>0 && <details>
            <summary>查看 {registration.results.length} 场比赛</summary>
            <ul className="profile-projects">{registration.results.map(match=><li key={match.id}>
              #{match.match_number} · {match.event} · {match.stage} · {match.round_name}{match.match_type==='team'?'（队伍赛果）':''} · {match.status==='bye'?'轮空':match.status==='finished'?(match.won?'胜':'负'):'待赛'}
            </li>)}</ul>
          </details>}
        </details>)}
        {!detail.registrations.length && <p className="management-hint">暂无赛事报名。</p>}
        {detail.duplicates.length>0 && <section className="profile-duplicates">
          <h3 className="h6">同学号档案核对</h3>
          <p className="management-hint">核实为同一人后，可以将当前档案的参赛历史合并到下方档案。</p>
          {detail.duplicates.map(target=><div className="event-final-row" key={target.id}>
            <span>P{target.id} · {target.name} · {target.college}</span>
            <button type="button" className="tb-button management-secondary ms-auto" disabled={busy} onClick={()=>merge(target)}>合并到此档案</button>
          </div>)}
        </section>}
        <details className="mt-3">
          <summary className="fw-semibold">资料修改记录</summary>
          {detail.logs.map(log=><div key={log.id} className="profile-log">
            <div>{time(log.created_at)} · {log.operator_name || '系统'} · {actions[log.action] || '修改本届资料'}</div>
            {log.tournament && <div>{log.tournament}</div>}
            {logChanges(log) && <details><summary>修改内容</summary><p className="mb-0 text-break">{logChanges(log)}</p></details>}
          </div>)}
        </details>
      </Modal.Body>
      <Modal.Footer>
        <span className="small text-muted me-auto">有参赛记录可停用；无参赛记录可删除。</span>
        <button type="button" className="tb-button management-delete" disabled={busy || detail.registrations.length>0}
          title={detail.registrations.length>0?'仍有赛事报名或成绩，请使用停用档案':undefined} onClick={deleteProfile}>删除档案</button>
        <button type="button" className="tb-button management-secondary" disabled={busy} onClick={changeStatus}>
          {detail.status==='active'?'停用档案':'恢复档案'}
        </button>
        <button type="button" className="tb-button management-secondary" disabled={busy} onClick={()=>{setDetail(null);setError('');}}>关闭</button>
      </Modal.Footer>
    </Modal>}
  </div>;
}

function fieldsForDetail(profile) {
  return Object.entries(fieldNames).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{profile[key] || '未填写'}</dd></div>);
}
