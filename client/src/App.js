import React, {useEffect, useState} from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useNavigate, useLocation } from 'react-router-dom';
import Home from './pages/Home';
import Login from './pages/Login';
import TournamentDetail from './pages/TournamentDetail';
import AdminDashboard from './pages/AdminDashboard';
import AuthProvider, { useAuth } from './context/AuthContext';
import {Navbar, Dropdown} from 'react-bootstrap';
import './App.css';

export function NavBar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [expanded,setExpanded] = useState(false);
  const [accountOpen,setAccountOpen] = useState(false);
  useEffect(()=>{setExpanded(false);setAccountOpen(false);},[location.pathname,location.search]);
  const canManage = ['admin','referee','venue_manager'].includes(user?.role);
  const roleName = {admin:'管理员',referee:'工作人员 · 裁判',venue_manager:'工作人员 · 场地管理'}[user?.role] || '工作人员';
  const inEvents = location.pathname === '/' || location.pathname.startsWith('/tournament/');
  const inWorkspace = location.pathname.startsWith('/admin');

  const handleLogout = () => {
    setAccountOpen(false);setExpanded(false);
    logout();
    navigate('/');
  };

  return (
    <Navbar expand="md" expanded={expanded} onToggle={setExpanded} className="navbar-custom"
      aria-label="主导航" onKeyDown={event=>{if(event.key==='Escape'){setExpanded(false);setAccountOpen(false);}}}>
      <div className="container whu-nav-layout">
        <Link className="navbar-brand" to="/" style={{ color: '#D6B25E', fontFamily: 'Futura'}}>WHU Tennis</Link>
        <div className="whu-nav-account">
          {user ? <Dropdown align="end" show={accountOpen} onToggle={setAccountOpen}>
            <Dropdown.Toggle id="nav-account" className="whu-account-toggle" variant="link">
              <span className="whu-account-name">{user.name}</span>
            </Dropdown.Toggle>
            <Dropdown.Menu className="whu-account-menu">
              <Dropdown.Header>{roleName}</Dropdown.Header>
              <Dropdown.Divider />
              <Dropdown.Item as="button" onClick={handleLogout}>退出登录</Dropdown.Item>
            </Dropdown.Menu>
          </Dropdown> : <Link className="whu-staff-login" to="/login" aria-current={location.pathname==='/login'?'page':undefined}>工作人员登录</Link>}
        </div>
        <Navbar.Toggle aria-controls="main-navigation" aria-expanded={expanded} label={expanded?'收起导航菜单':'展开导航菜单'} />
        <Navbar.Collapse id="main-navigation" className="whu-nav-collapse">
          <div className="navbar-nav whu-nav-links">
            <Link className={`nav-link ${inEvents?'active':''}`} aria-current={inEvents?'page':undefined} onClick={()=>setExpanded(false)} to="/">赛事</Link>
            {canManage && <Link className={`nav-link ${inWorkspace?'active':''}`} aria-current={inWorkspace?'page':undefined} onClick={()=>setExpanded(false)} to="/admin">工作台</Link>}
          </div>
        </Navbar.Collapse>
      </div>
    </Navbar>
  );
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <NavBar />
        <div className="container mt-4" style={{ paddingBottom: 60 }}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/login" element={<Login />} />
            <Route path="/tournament/:id" element={<TournamentDetail />} />
            <Route path="/admin/*" element={<AdminDashboard />} />
          </Routes>
        </div>
      </Router>
    </AuthProvider>
  );
}

export default App;