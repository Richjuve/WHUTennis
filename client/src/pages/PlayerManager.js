import React,{useCallback,useEffect,useState} from 'react';
import axios from 'axios';
import {useAuth} from '../context/AuthContext';
import ManagementForm from '../components/ManagementForm';
import ProfileFields from '../components/ProfileFields';
import ProfileRegistry from './ProfileRegistry';

const auth=()=>({headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
const fresh=()=>({name:'',gender:'',student_id:'',college:'',phone:''});

export default function PlayerManager({tournamentId,onChanged}) {
  const {user}=useAuth();
  const [scope,setScope]=useState('local');
  const [players,setPlayers]=useState([]);
  const [query,setQuery]=useState('');
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [editor,setEditor]=useState(null);
  const [formError,setFormError]=useState('');
  const [busy,setBusy]=useState(false);
  const load=useCallback(async()=>{
    setLoading(true);
    try {
      const {data}=await axios.get(`/api/players/by-tournament/${tournamentId}`,auth());
      setPlayers(data);setError('');
    } catch(err){setError(err.response?.data?.error || '本届报名读取失败。');}
    finally{setLoading(false);}
  },[tournamentId]);
  useEffect(()=>{load();},[load]);
  async function changed(){await load();await onChanged?.();}
  async function save(event){
    event.preventDefault();setBusy(true);setFormError('');
    try {
      if(editor.id) await axios.put(`/api/players/${editor.id}`,{...editor,previous:editor.snapshot_revision},auth());
      else await axios.post('/api/players',{...editor,tournament_id:tournamentId},auth());
      setEditor(null);await changed();
    } catch(err){setFormError(err.response?.data?.error || '保存失败。');}
    finally{setBusy(false);}
  }
  async function status(player){
    setBusy(true);setError('');
    try {
      await axios.post(`/api/players/${player.id}/status`,{
        status:player.registration_status==='withdrawn'?'active':'withdrawn'
      },auth());
      await changed();
    } catch(err){setError(err.response?.data?.error || '更新报名状态失败。');}
    finally{setBusy(false);}
  }
  if(user?.role!=='admin')return null;
  const search=query.trim().toLowerCase();
  const visible=players.filter(player=>`${player.name} ${player.student_id || ''} ${player.college || ''} P${player.profile_id}`.toLowerCase().includes(search));
  return <div className="tournament-builder management-page profile-workspace">
    <nav className="tb-tabs" aria-label="档案管理层级">
      {[['local','本届赛事报名'],['global','跨赛事选手档案']].map(([value,label])=><button type="button" key={value}
        className={scope===value?'active':''} aria-pressed={scope===value} onClick={()=>setScope(value)}>{label}</button>)}
    </nav>
    {scope==='global' ? <ProfileRegistry tournamentId={tournamentId} onChanged={changed} embedded /> : <>
      <div className="management-panel-heading">
        <div><h2>本届赛事报名</h2><p className="management-hint">本届资料供各项目共用。种子和双打搭档在项目报名中设置。</p></div>
        <button type="button" className="tb-button tb-button-primary" disabled={busy}
          onClick={()=>{setFormError('');setEditor(fresh());}}>新增报名</button>
      </div>
      <div className="profile-toolbar">
        <input className="form-control" type="search" aria-label="搜索本届报名" placeholder="搜索姓名、学号或学院" value={query} onChange={e=>setQuery(e.target.value)} />
        <button type="button" className="tb-button management-secondary" onClick={()=>setScope('global')}>从选手档案登记</button>
      </div>
      {error && <p role="alert" className="alert alert-warning">{error}</p>}
      {loading ? <p role="status" className="management-empty">正在读取本届报名…</p> : visible.length ? <ul className="management-list">
        {visible.map(player=><li className="management-row" key={player.id}>
          <div className="management-row-content">
            <h3>{player.name} <span className="profile-code">P{player.profile_id}</span></h3>
            <div className="management-meta">{[player.gender,player.college,player.student_id].filter(Boolean).join(' · ')}</div>
            {player.registration_status==='withdrawn' && <span className="management-pill is-neutral">已退出本届</span>}
          </div>
          <div className="management-actions">
            <button type="button" className="tb-button management-secondary" disabled={busy} onClick={()=>{
              setFormError('');setEditor({...player});
            }}>编辑本届资料</button>
            <button type="button" className="tb-button management-secondary" disabled={busy} onClick={()=>status(player)}>
              {player.registration_status==='withdrawn'?'恢复本届报名':'退出本届'}
            </button>
          </div>
        </li>)}
      </ul> : <p className="management-empty">暂无符合条件的本届报名。可以导入项目 Excel，或从跨赛事档案登记。</p>}
    </>}
    {editor && <ManagementForm title={editor.id?'编辑本届资料':'新增本届报名'} submitLabel="保存报名资料" busy={busy}
      error={formError} onSubmit={save} onClose={()=>setEditor(null)}>
      <p className="management-hint mb-3">{editor.id?'修改将用于本届各项目，历届赛事和跨赛事档案分别保留各自资料。':'填写资料后会匹配或建立跨赛事档案，并登记到本届。参加哪个项目，可继续在项目报名中选择。'}</p>
      <ProfileFields value={editor} onChange={e=>setEditor({...editor,[e.target.name]:e.target.value})} />
    </ManagementForm>}
  </div>;
}
