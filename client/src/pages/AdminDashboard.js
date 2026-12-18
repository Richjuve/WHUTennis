import React, {useEffect,useState} from 'react';
import axios from 'axios';
import {Dropdown} from 'react-bootstrap';
import {Link,Navigate,Route,Routes,useLocation,useMatch,useNavigate,useParams} from 'react-router-dom';
import {useAuth} from '../context/AuthContext';
import TournamentSettings from './TournamentSettings';
import ProfileRegistry from './ProfileRegistry';
import UserManager from './UserManager';
import TournamentBuilder from './TournamentBuilder';
import ResultsWorkbench from '../components/ResultsWorkbench';
import TournamentSwitcher from '../components/TournamentSwitcher';
import {readWorkspaceTournament,rememberWorkspaceTournament,preferredWorkspaceTournament} from '../hooks/workspaceTournament';

function LegacyWorkspace({stages=false}) {
  const {tournamentId}=useParams();
  const {search}=useLocation();
  const params=new URLSearchParams(search);
  if (stages) params.set('view','stages');
  return <Navigate replace to={`/admin/workbench/${tournamentId}?${params}`} />;
}

function TournamentWorkspace({tournaments,user}) {
  const {tournamentId}=useParams();
  const tournament=tournaments.find(row=>String(row.id)===tournamentId);
  if (user.role==='admin') return <TournamentBuilder key={tournamentId} />;
  if (!tournament) return <p>赛事不存在或无法读取。</p>;
  return <>
    <h1 className="h3 my-3">{tournament.name}</h1>
    <ResultsWorkbench key={tournamentId} tournamentId={tournamentId} user={user} tournamentStatus={tournament.status} />
  </>;
}

export default function AdminDashboard() {
  const {user}=useAuth();
  const location=useLocation();
  const navigate=useNavigate();
  const currentId=useMatch('/admin/workbench/:tournamentId')?.params.tournamentId;
  const [tournaments,setTournaments]=useState(null);
  const [error,setError]=useState('');
  const userId=user?.id;

  useEffect(()=>{
    if (!userId) return;
    const controller=new AbortController();
    axios.get('/api/tournaments',{
      signal:controller.signal,headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}
    }).then(({data})=>{setTournaments(data);setError('');})
      .catch(err=>{if (!axios.isCancel(err)) setError('赛事列表读取失败，请刷新重试。');});
    return ()=>controller.abort();
  },[userId,location.pathname]);
  useEffect(()=>{
    if (currentId) rememberWorkspaceTournament(userId,currentId,tournaments);
  },[userId,currentId,tournaments]);

  if (!user) return <div className="text-center mt-5">
    <h4>请先登录</h4><Link to="/login" className="btn btn-primary">去登录</Link>
  </div>;

  const admin=user.role==='admin';
  const savedId=readWorkspaceTournament(userId);
  const preferred=preferredWorkspaceTournament(tournaments,savedId);

  const workspaceId=currentId || tournaments?.find(t=>String(t.id)===savedId)?.id;
  const sections=[
    {label:'办赛工作台',to:workspaceId ? `/admin/workbench/${workspaceId}` : '/admin',active:!!currentId || location.pathname==='/admin'},
    {label:'选手档案',to:'/admin/profiles',active:location.pathname==='/admin/profiles'},
    {label:'赛事设置',to:'/admin/settings',active:location.pathname==='/admin/settings'},
    {label:'工作人员账号',to:'/admin/users',active:location.pathname==='/admin/users'}
  ];
  const activeSection=sections.find(section=>section.active);

  return <>
    <div className="workbench-header d-flex flex-wrap align-items-center gap-2 mb-3">
      {admin ? <Dropdown key={location.pathname} className="workbench-section-switcher">
        <Dropdown.Toggle id="workbench-section" variant="outline-primary" size="sm">
          {activeSection?.label || '办赛工作台'}
        </Dropdown.Toggle>
        <Dropdown.Menu aria-labelledby="workbench-section">
          {sections.map(section=><Dropdown.Item key={section.label} as={Link} to={section.to}
            active={section.active} aria-current={section.active?'page':undefined}>{section.label}</Dropdown.Item>)}
        </Dropdown.Menu>
      </Dropdown> : <span className="fw-semibold">办赛工作台</span>}
      {currentId && tournaments && <TournamentSwitcher tournaments={tournaments} currentId={currentId}
        onSelect={id=>navigate(`/admin/workbench/${id}`)} />}
    </div>
    {error && <p role="alert" className="alert alert-warning">{error}</p>}
    <Routes>
      <Route path="/" element={preferred ? <Navigate replace to={`/admin/workbench/${preferred.id}`} /> :
        tournaments ? (admin ? <Navigate replace to="/admin/settings" /> : <p>暂无可用赛事。</p>) : !error && <p>正在读取赛事…</p>} />
      <Route path="/workbench/:tournamentId" element={admin || tournaments ? <TournamentWorkspace tournaments={tournaments || []} user={user} /> : !error && <p>正在读取赛事…</p>} />
      <Route path="/profiles" element={admin ? <ProfileRegistry /> : <Navigate replace to="/admin" />} />
      <Route path="/settings" element={admin ? <TournamentSettings /> : <Navigate replace to="/admin" />} />
      <Route path="/users" element={admin ? <UserManager /> : <Navigate replace to="/admin" />} />
      <Route path="/players" element={tournaments ? <Navigate replace to={preferred ? `/admin/workbench/${preferred.id}?view=entries` : '/admin'} /> : !error && <p>正在读取赛事…</p>} />
      <Route path="/stages/:tournamentId" element={<LegacyWorkspace stages />} />
      <Route path="/builder/:tournamentId" element={<LegacyWorkspace />} />
      <Route path="*" element={<Navigate replace to="/admin" />} />
    </Routes>
  </>;
}
