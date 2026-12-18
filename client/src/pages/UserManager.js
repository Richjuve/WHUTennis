import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import ManagementForm, { ManagementChoice } from '../components/ManagementForm';

const authConfig = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
const newAccount = () => ({ name: '', username: '', role: 'referee', password: '' });

export default function UserManager() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const admin = user?.role === 'admin';

  async function fetchUsers() {
    setLoading(true);
    try {
      const { data } = await axios.get('/api/auth/users', authConfig());
      setUsers(data);
    } catch (error) {
      setNotice({ text: error.response?.data?.error || '读取账号列表失败。', error: true });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (admin) fetchUsers();
  }, [admin]);

  function updateField(event) {
    const { name, value } = event.target;
    setDraft(current => ({ ...current, [name]: value }));
  }

  async function createUser(event) {
    event.preventDefault();
    const name = draft.name.trim();
    const username = draft.username.trim();
    if (!name || !username) {
      setFormError('请填写姓名和账号。');
      return;
    }

    setSaving(true);
    setFormError('');
    try {
      if (draft.id) {
        await axios.put(`/api/auth/users/${draft.id}`, {
          name, username, password: draft.password || undefined
        }, authConfig());
      } else {
        await axios.post('/api/auth/users', { ...draft, name, username }, authConfig());
      }
      setDraft(null);
      setNotice({ text: draft.id ? '账号已保存。' : '账号已创建。' });
      await fetchUsers();
    } catch (error) {
      setFormError(error.response?.data?.error || '创建账号失败。');
    } finally {
      setSaving(false);
    }
  }

  async function deleteUser(account) {
    if (!window.confirm(`确定删除「${account.name}」的账号？`)) return;
    setDeleting(account.id);
    try {
      await axios.delete(`/api/auth/users/${account.id}`, authConfig());
      setNotice({ text: '账号已删除。' });
      await fetchUsers();
    } catch (error) {
      setNotice({ text: error.response?.data?.error || '删除账号失败。', error: true });
    } finally {
      setDeleting(null);
    }
  }

  if (!admin) return <div className="alert alert-danger">无权限访问</div>;

  return (
    <div className="tournament-builder management-page">
      <header className="tb-hero management-hero">
        <div>
          <h1>工作人员账号</h1>
          <p>创建工作人员或管理员账号，查看现有账号的角色。</p>
        </div>
        <button type="button" className="tb-button tb-button-light" onClick={() => {
          setFormError('');
          setDraft(newAccount());
        }}>创建账号</button>
      </header>

      {notice && <div className={`alert alert-${notice.error ? 'danger' : 'success'} alert-dismissible mb-0`}
        role={notice.error ? 'alert' : 'status'}>
        {notice.text}
        <button type="button" className="btn-close" aria-label="关闭提示" onClick={() => setNotice(null)} />
      </div>}

      {loading ? <p className="management-empty" role="status">正在加载账号…</p> :
        [['admin', '管理员'], ['staff', '工作人员']].map(([group, label]) => {
          const accounts = users.filter(account => (account.role === 'admin') === (group === 'admin'));
          return <section key={group} className="tb-workspace management-panel" aria-labelledby={`accounts-${group}`}>
            <header className="management-panel-heading">
              <h2 id={`accounts-${group}`}>{label}</h2>
              <span className="tb-count-chip">{accounts.length} 个账号</span>
            </header>
            {accounts.length ? <ul className="management-list">
              {accounts.map(account => <li key={account.id} className="management-row">
                <div className="management-row-content">
                  <h3>{account.name}</h3>
                  <div className="management-meta">账号 {account.username}</div>
                </div>
                <div className="management-actions">
                  <button type="button" className="tb-button management-secondary" onClick={() => {
                    setFormError('');
                    setDraft({ ...account, password: '' });
                  }}>编辑</button>
                  <button type="button" className="tb-button management-delete"
                    disabled={deleting !== null} aria-label={`删除${account.name}的账号`} onClick={() => deleteUser(account)}>
                    {deleting === account.id ? '正在删除…' : '删除'}
                  </button>
                </div>
              </li>)}
            </ul> : <p className="management-empty">暂无{label}账号。</p>}
          </section>;
        })}

      {draft && <ManagementForm title={draft.id ? '编辑账号' : '创建账号'} submitLabel={draft.id ? '保存修改' : '创建账号'} busy={saving} error={formError}
        onClose={() => setDraft(null)} onSubmit={createUser}>
        <div className="management-fields">
          <div className="tb-field">
            <label htmlFor="account-name">姓名</label>
            <input id="account-name" name="name" value={draft.name} onChange={updateField} required autoFocus />
          </div>
          <div className="tb-field">
            <label htmlFor="account-username">账号</label>
            <input id="account-username" name="username" value={draft.username} onChange={updateField} required />
          </div>
          {!draft.id && <div className="management-field-wide management-account-role">
            <ManagementChoice label="角色" name="role" options={[['referee', '工作人员'], ['admin', '管理员']]}
              draft={draft} onChange={updateField} />
            <p className="management-hint">
              {draft.role === 'admin' ? '可管理赛事和账号，并确认晋级。' : '可录入比赛比分，确认晋级后仅可查看。'}
            </p>
          </div>}
          <div className="tb-field management-field-wide">
            <label htmlFor="account-password">{draft.id ? '新密码' : '密码'}</label>
            <input id="account-password" name="password" type="password" autoComplete="new-password" required={!draft.id} placeholder={draft.id ? '留空则保留当前密码' : '设置登录密码'}
              value={draft.password} onChange={updateField} />
          </div>
        </div>
      </ManagementForm>}
    </div>
  );
}
