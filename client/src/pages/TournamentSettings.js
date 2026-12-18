import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import ManagementForm from '../components/ManagementForm';

const authConfig = () => ({
  headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
});

const tournamentTypes = { freshman: '迎新赛', championship: '校赛', custom: '其他赛事' };
const tournamentStatuses = { upcoming: '即将开始', ongoing: '进行中', finished: '已结束' };
const newForm = () => ({
  name: '', season_year: new Date().getFullYear(), tournament_type: 'freshman',
  status: 'upcoming', is_hidden: 0
});

export default function TournamentSettings() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [tournaments, setTournaments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [backingUp, setBackingUp] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [editor, setEditor] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const fetchTournaments = async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/tournaments', authConfig());
      setTournaments(Array.isArray(res.data) ? res.data : []);
    } catch (error) {
      setNotice({ text: error.response?.data?.error || '获取赛事列表失败', error: true });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchTournaments(); }, []);

  function openEditor(tournament) {
    setFormError('');
    setEditor(tournament ? {
      id: tournament.id,
      name: tournament.name || '',
      season_year: tournament.season_year || new Date().getFullYear(),
      tournament_type: tournament.tournament_type || 'custom',
      status: tournament.status || 'upcoming',
      is_hidden: Number(tournament.is_hidden) ? 1 : 0
    } : newForm());
  }

  function updateField(event) {
    const { name, value } = event.target;
    setEditor(current => ({ ...current, [name]: value }));
  }

  async function saveTournament(event) {
    event.preventDefault();
    const name = editor.name.trim();
    if (!name) {
      setFormError('请输入赛事名称。');
      return;
    }
    const details = { name, season_year: Number(editor.season_year), tournament_type: editor.tournament_type };
    setSaving(true);
    setFormError('');
    try {
      if (editor.id) {
        await axios.put(`/api/tournaments/${editor.id}`, {
          ...details, status: editor.status, is_hidden: Number(editor.is_hidden)
        }, authConfig());
      } else {
        await axios.post('/api/tournaments', details, authConfig());
      }
      setEditor(null);
      setNotice({ text: editor.id ? '赛事信息已保存。' : '赛事已创建，可进入工作台添加比赛项目。' });
      await fetchTournaments();
    } catch (error) {
      setFormError(error.response?.data?.error || (editor.id ? '保存赛事信息失败。' : '创建赛事失败。'));
    } finally {
      setSaving(false);
    }
  }

  async function deleteTournament(tournament) {
    if (!window.confirm(`确定删除「${tournament.name}」及其比赛、比分和相关数据？`)) return;
    setDeleting(tournament.id);
    try {
      await axios.delete(`/api/tournaments/${tournament.id}`, authConfig());
      setNotice({ text: '赛事已删除。' });
      await fetchTournaments();
    } catch (error) {
      setNotice({ text: error.response?.data?.error || '删除赛事失败。', error: true });
    } finally {
      setDeleting(null);
    }
  }

  async function downloadBackup(tournament) {
    setBackingUp(tournament.id);
    setNotice(null);
    try {
      const { data, headers } = await axios.get(`/api/tournaments/${tournament.id}/backup`, {
        ...authConfig(),
        responseType: 'blob'
      });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      const filename = headers['content-disposition']?.match(/filename="([^"]+)"/)?.[1];
      link.href = url;
      link.download = filename || `tournament-${tournament.id}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      const status = error.response?.status;
      setNotice({
        text: status === 401 || status === 403 ? '登录已失效或权限不足，无法下载备份。' : '备份下载失败，请刷新后重试。',
        error: true
      });
    } finally {
      setBackingUp(null);
    }
  }

  const admin = user?.role === 'admin';

  return (
    <div className="tournament-builder management-page">
      <header className="tb-hero management-hero">
        <div>
          <h1>赛事设置</h1>
          <p>管理各项赛事的基本信息、公开状态和独立备份。</p>
        </div>
        {admin && <button type="button" className="tb-button tb-button-light" onClick={() => openEditor()}>创建赛事</button>}
      </header>

      {notice && <div className={`alert alert-${notice.error ? 'danger' : 'success'} alert-dismissible mb-0`}
        role={notice.error ? 'alert' : 'status'}>
        {notice.text}
        <button type="button" className="btn-close" aria-label="关闭提示" onClick={() => setNotice(null)} />
      </div>}

      <section className="tb-workspace management-panel" aria-labelledby="tournament-list-title">
        <header className="management-panel-heading">
          <h2 id="tournament-list-title">赛事列表</h2>
          {!loading && <span className="tb-count-chip">{tournaments.length} 项赛事</span>}
        </header>
        {loading ? <p className="management-empty" role="status">正在加载赛事…</p> : tournaments.length ? (
          <ul className="management-list">
            {tournaments.map(tournament => (
              <li key={tournament.id} className="management-row">
                <div className="management-row-content">
                  <h3>{tournament.name}</h3>
                  <div className="management-meta">
                    <span>{[tournament.season_year, tournamentTypes[tournament.tournament_type]].filter(Boolean).join(' · ')}</span>
                    <span className={`management-pill ${tournament.status === 'ongoing' ? 'is-ongoing' : ''}`}>
                      {tournamentStatuses[tournament.status] || tournament.status}
                    </span>
                    <span className="management-pill is-neutral">{Number(tournament.is_hidden) ? '隐藏' : '公开'}</span>
                  </div>
                </div>
                <div className="management-actions">
                  <button type="button" className="tb-button tb-button-primary" onClick={() => navigate(`/admin/workbench/${tournament.id}`)}>进入工作台</button>
                  {admin && <>
                    <button type="button" className="tb-button management-secondary" onClick={() => openEditor(tournament)}>编辑</button>
                    <button type="button" className="tb-button management-secondary" disabled={backingUp !== null}
                      onClick={() => downloadBackup(tournament)} aria-label={`备份${tournament.name}`}>
                      {backingUp === tournament.id ? '正在备份…' : '备份赛事'}
                    </button>
                    <button type="button" className="tb-button management-delete" disabled={deleting !== null}
                      aria-label={`删除${tournament.name}`} onClick={() => deleteTournament(tournament)}>
                      {deleting === tournament.id ? '正在删除…' : '删除'}
                    </button>
                  </>}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="management-empty">{notice?.error ? '暂无可显示的赛事。' : '暂无赛事。创建赛事后即可添加比赛项目。'}</p>}
      </section>

      {editor && <ManagementForm title={editor.id ? '编辑赛事信息' : '创建赛事'}
        submitLabel={editor.id ? '保存修改' : '创建赛事'} busy={saving} error={formError}
        onClose={() => setEditor(null)} onSubmit={saveTournament}>
        <div className="management-fields">
          <div className="tb-field management-field-wide">
            <label htmlFor="tournament-name">赛事名称</label>
            <input id="tournament-name" name="name" value={editor.name} onChange={updateField}
              placeholder="例如：武汉大学网球迎新赛" required autoFocus />
          </div>
          <div className="tb-field">
            <label htmlFor="tournament-year">年份</label>
            <input id="tournament-year" name="season_year" type="number" min="2000" max="2100"
              value={editor.season_year} onChange={updateField} required />
          </div>
          <div className="tb-field">
            <label htmlFor="tournament-type">赛事性质</label>
            <select id="tournament-type" name="tournament_type" value={editor.tournament_type} onChange={updateField}>
              {Object.entries(tournamentTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {editor.id && <>
            <div className="tb-field">
              <label htmlFor="tournament-status">赛事状态</label>
              <select id="tournament-status" name="status" value={editor.status} onChange={updateField}>
                {Object.entries(tournamentStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="tb-field">
              <label htmlFor="tournament-visibility">公开范围</label>
              <select id="tournament-visibility" name="is_hidden" value={editor.is_hidden} onChange={updateField}>
                <option value="0">公开</option>
                <option value="1">隐藏</option>
              </select>
            </div>
          </>}
        </div>
      </ManagementForm>}
    </div>
  );
}
