import {ManagementChoice} from '../components/ManagementForm';
import RosterImport from '../components/RosterImport';
import {playerMeta,playerLabel} from '../components/playerLabel';
import ScheduleBoard from '../components/ScheduleBoard';
import useWorkspaceTab from '../hooks/useWorkspaceTab';
import {Modal,Offcanvas} from 'react-bootstrap';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import StageEditor from './StageEditor';
import PlayerManager from './PlayerManager';
import ResultsWorkbench from '../components/ResultsWorkbench';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import './TournamentBuilder.css';

const tokenConfig = () => ({
  headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
});

const eventTypes = [
  { value: 'mens_singles', label: '男子单打', kind: 'individual' },
  { value: 'womens_singles', label: '女子单打', kind: 'individual' },
  { value: 'open_doubles', label: '双打', kind: 'pair' },
  { value: 'team', label: '院系团体赛', kind: 'team' },
  { value: 'custom', label: '自定义项目', kind: 'individual' }
];

const typeLabel = value => eventTypes.find(x => x.value === value)?.label || '自定义项目';

export default function TournamentBuilder() {
  const { tournamentId } = useParams();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const [hasLegacyStages,setHasLegacyStages] = useState(false);
  const [tournament, setTournament] = useState(null);
  const [events, setEvents] = useState([]);
  const [players, setPlayers] = useState([]);
  const [activeEventId, setActiveEventId] = useState(()=>searchParams.get('event_id') || sessionStorage.getItem(`whu.event.${tournamentId}`) || '');
  const [activeTab, setActiveTab] = useWorkspaceTab(user?.id,tournamentId,searchParams.get('view'));
  const [entries, setEntries] = useState([]);
  const [teams, setTeams] = useState([]);
  const [stages, setStages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState({ type: '', text: '' });

  const [rosterAction,setRosterAction]=useState(null);
  const [importBusy,setImportBusy]=useState(false);
  const [showEventForm, setShowEventForm] = useState(false);
  const [eventForm, setEventForm] = useState({ name: '', event_type: 'mens_singles' });
  const [entryForm, setEntryForm] = useState({ player1: '', player2: '', seed: '' });
  const [entrySearch, setEntrySearch] = useState('');
  const [entrySortField, setEntrySortField] = useState('seed');
  const [entrySortOrder, setEntrySortOrder] = useState('asc');
  const [playerSearch, setPlayerSearch] = useState('');
  const [collegeFilter, setCollegeFilter] = useState('');
  const [genderFilter, setGenderFilter] = useState('');
  const [playerSortField, setPlayerSortField] = useState('name');
  const [playerSortOrder, setPlayerSortOrder] = useState('asc');
  const [selectedPlayerIds, setSelectedPlayerIds] = useState([]);
  const [editingEntry, setEditingEntry] = useState(null);
  const [entryStatusFilter, setEntryStatusFilter] = useState('active');
  const [teamForm, setTeamForm] = useState({ college: '', name: '' });
  const [teamMemberChoice, setTeamMemberChoice] = useState({});
  const [tieForm, setTieForm] = useState({ stage_id: '', team1_id: '', team2_id: '', play_all_matches: false });

  const activeEvent = events.find(e => String(e.id) === String(activeEventId));
  const activeType = activeEvent?.event_type || '';
  const isTeamEvent = activeType === 'team';
  const isDoubles = activeType === 'open_doubles';

  const currentProject = useRef(activeEventId);
  currentProject.current = activeEventId;
  const [loadedEventId,setLoadedEventId] = useState('');

  const loadBase = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const [tRes, eRes, pRes, allStagesRes] = await Promise.all([
        axios.get(`/api/tournaments/${tournamentId}`, tokenConfig()),
        axios.get(`/api/events/by-tournament/${tournamentId}`),
        axios.get(`/api/players/by-tournament/${tournamentId}`, tokenConfig()),
        axios.get(`/api/stages/by-tournament/${tournamentId}`)
      ]);
      const historical=allStagesRes.data.some(stage=>!stage.event_id);
      setHasLegacyStages(historical);
      setTournament(tRes.data);
      setEvents(Array.isArray(eRes.data) ? eRes.data : []);
      setPlayers(Array.isArray(pRes.data) ? pRes.data : []);
      setActiveEventId(current => {
        if (historical && current==='legacy') return current;
        if (current && eRes.data.some(e => String(e.id) === String(current))) return current;
        return eRes.data[0] ? String(eRes.data[0].id) : historical ? 'legacy' : '';
      });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '赛事工作区加载失败，请检查登录状态和接口' });
    } finally {
      setLoading(false);
    }
  }, [tournamentId]);

  const loadEventData = useCallback(async (isCurrent = () => true) => {
    if (currentProject.current !== activeEventId) return;
    if (!activeEventId || activeEventId==='legacy') {
      setEntries([]);
      setStages([]);
      setTeams([]);
      return;
    }
    try {
      const [entryRes, stageRes, teamRes] = await Promise.all([
        axios.get(`/api/entries/by-event/${activeEventId}`, tokenConfig()),
        axios.get(`/api/stages/by-event/${activeEventId}`),
        isTeamEvent ? axios.get(`/api/teams/by-event/${activeEventId}`, tokenConfig()) : null
      ]);
      if (!isCurrent() || currentProject.current !== activeEventId) return;
      setLoadedEventId(activeEventId);
      setTeams(teamRes?.data || []);
      setEntries(Array.isArray(entryRes.data) ? entryRes.data : []);
      setStages(Array.isArray(stageRes.data) ? stageRes.data : []);
      setTieForm(current => ({
        ...current,
        stage_id: stageRes.data?.find(s => !s.draw_version)?.id || ''
      }));
    } catch (error) {
      if (isCurrent() && currentProject.current===activeEventId) setNotice({ type: 'danger', text: error.response?.data?.error || '项目数据加载失败，请刷新后重试。' });
    }
  }, [activeEventId,isTeamEvent]);

  useEffect(() => { loadBase(); }, [loadBase]);
  useEffect(() => {
    if (activeEventId) sessionStorage.setItem(`whu.event.${tournamentId}`,activeEventId);
    setRosterAction(null);
    setImportBusy(false);
    setEntrySearch('');
    setEntryForm({player1:'',player2:'',seed:''});
    setTeamForm({college:'',name:''});
    setSelectedPlayerIds([]);
    setPlayerSearch('');
    setCollegeFilter('');
    setGenderFilter('');
    setPlayerSortField('name');
    setPlayerSortOrder('asc');
    setEditingEntry(null);
    setEntryStatusFilter('active');
    setEntrySortField('seed');
    setEntrySortOrder('asc');
  }, [activeEventId,tournamentId]);
  useEffect(() => {
    let current = true;
    setEntries([]); setTeams([]); setStages([]);
    loadEventData(()=>current);
    return ()=>{current=false;};
  }, [loadEventData]);

  const eligiblePlayers = useMemo(() => {
    let list = players.filter(player=>player.registration_status!=='withdrawn');
    if (activeType === 'mens_singles') list = list.filter(p => ['男', 'male', 'm'].includes(String(p.gender || '').toLowerCase()));
    if (activeType === 'womens_singles') list = list.filter(p => ['女', 'female', 'f'].includes(String(p.gender || '').toLowerCase()));
    return list;
  }, [players, activeType]);

  const registeredPlayerIds = useMemo(() => {
    const ids = new Set();
    entries.filter(entry => entry.status !== 'withdrawn').forEach(entry => (entry.members || []).forEach(member => ids.add(Number(member.id))));
    if (activeType === 'team') {
      teams.forEach(team => (team.members || []).forEach(member => ids.add(Number(member.id))));
    }
    return ids;
  }, [entries, teams, activeType]);

  const availablePlayers = eligiblePlayers.filter(p => !registeredPlayerIds.has(Number(p.id)));
  const colleges = [...new Set(availablePlayers.map(p => p.college).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const filteredPlayers = availablePlayers.filter(p => {
    const q = playerSearch.trim().toLowerCase();
    const matchesSearch = !q || `${p.name} ${p.student_id || ''} ${p.college || ''}`.toLowerCase().includes(q);
    const matchesCollege = !collegeFilter || p.college === collegeFilter;
    const genderValue = String(p.gender || '').toLowerCase();
    const matchesGender = !genderFilter || (genderFilter === '男'
      ? ['男', 'male', 'm'].includes(genderValue)
      : ['女', 'female', 'f'].includes(genderValue));
    return matchesSearch && matchesCollege && matchesGender;
  });
  const sortedFilteredPlayers = [...filteredPlayers].sort((a, b) => {
    let comparison = 0;
    if (playerSortField === 'college') {
      comparison = String(a.college || '').localeCompare(String(b.college || ''), 'zh-CN');
    } else if (playerSortField === 'student_id') {
      comparison = String(a.student_id || '').localeCompare(String(b.student_id || ''), 'zh-CN');
    } else if (playerSortField === 'seed') {
      const aSeed = a.seed == null ? Number.POSITIVE_INFINITY : Number(a.seed);
      const bSeed = b.seed == null ? Number.POSITIVE_INFINITY : Number(b.seed);
      comparison = aSeed - bSeed;
    } else {
      comparison = String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    }
    return playerSortOrder === 'desc' ? -comparison : comparison;
  });
  const filteredTeams=teams.filter(team=>[team.name,team.college,...(team.members || []).map(member=>member.name)].join(' ').toLowerCase().includes(entrySearch.trim().toLowerCase()));
  const activeEntries = entries.filter(entry => entry.status !== 'withdrawn');
  const filteredEntries = entries.filter(e =>
    (entryStatusFilter === 'all' || e.status === entryStatusFilter) &&
    `${e.display_name} ${(e.members || []).map(m => m.name).join(' ')}`.toLowerCase().includes(entrySearch.toLowerCase())
  );
  const sortedFilteredEntries = [...filteredEntries].sort((a,b)=>{
    const direction=entrySortOrder==='desc' ? -1 : 1;
    const names=String(a.display_name || '').localeCompare(String(b.display_name || ''),'zh-CN-u-co-pinyin');
    if (entrySortField==='seed') {
      const first=Number(a.seed),second=Number(b.seed);
      const firstSeeded=Number.isSafeInteger(first) && first>0;
      const secondSeeded=Number.isSafeInteger(second) && second>0;
      if (firstSeeded!==secondSeeded) return firstSeeded ? -1 : 1;
      if (firstSeeded && first!==second) return direction*(first-second);
      return names || a.id-b.id;
    }
    if (entrySortField==='college') {
      const colleges=String(a.members?.[0]?.college || '').localeCompare(String(b.members?.[0]?.college || ''),'zh-CN-u-co-pinyin');
      return direction*colleges || names || a.id-b.id;
    }
    return direction*names || a.id-b.id;
  });

  const refreshEvents = async (selectId) => {
    const res = await axios.get(`/api/events/by-tournament/${tournamentId}`);
    setEvents(res.data || []);
    if (selectId) setActiveEventId(String(selectId));
  };

  const deleteEvent = async event => {
    const confirmed = window.confirm(
      `确定删除「${event.name}」项目？\n\n这会同时删除该项目的报名名单、阶段、小组、对阵、比分和团体对抗记录。本届报名资料会保留。此操作不可恢复。`
    );
    if (!confirmed) return;
    setBusy(true);
    try {
      await axios.delete(`/api/events/${event.id}`, tokenConfig());
      setNotice({ type: 'success', text: `项目「${event.name}」及其项目内数据已删除，本届报名资料保留。` });
      await loadBase();
      setActiveTab('entries');
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '删除项目失败' });
    } finally {
      setBusy(false);
    }
  };

  const createEvent = async e => {
    e.preventDefault();
    if (!eventForm.name.trim()) return;
    setBusy(true);
    try {
      const res = await axios.post('/api/events', {
        tournament_id: Number(tournamentId),
        name: eventForm.name.trim(),
        event_type: eventForm.event_type
      }, tokenConfig());
      await refreshEvents(res.data.id);
      setEventForm({ name: '', event_type: 'mens_singles' });
      setShowEventForm(false);
      setNotice({ type: 'success', text: '赛事项目已创建。接下来可以登记报名单位并编排阶段。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '创建项目失败' });
    } finally {
      setBusy(false);
    }
  };

  const createEntry = async e => {
    e.preventDefault();
    const ids = [entryForm.player1, entryForm.player2].filter(Boolean);
    if (ids.length !== 2 || ids[0] === ids[1]) {
      setNotice({ type: 'warning', text: '双打组合必须选择两名不同的成员。' });
      return;
    }
    setBusy(true);
    try {
      await axios.post('/api/entries', {
        event_id: Number(activeEventId),
        entry_type: 'pair',
        player_ids: ids.map(Number),
        seed: entryForm.seed ? Number(entryForm.seed) : null
      }, tokenConfig());
      setEntryForm({ player1: '', player2: '', seed: '' });
      await loadEventData();
      setEntryStatusFilter('active');setEntrySearch('');setRosterAction(null);
      setNotice({ type: 'success', text: '双打组合报名成功。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '报名失败，未新增任何记录。' });
    } finally {
      setBusy(false);
    }
  };

  const togglePlayerSelection = id => {
    setSelectedPlayerIds(current => current.includes(Number(id))
      ? current.filter(x => x !== Number(id))
      : [...current, Number(id)]);
  };

  const toggleFilteredPlayers = () => {
    const visibleIds = filteredPlayers.map(p => Number(p.id));
    const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedPlayerIds.includes(id));
    setSelectedPlayerIds(current => allSelected
      ? current.filter(id => !visibleIds.includes(id))
      : [...new Set([...current, ...visibleIds])]);
  };

  const toggleAllAvailablePlayers = () => {
    const allIds = availablePlayers.map(p => Number(p.id));
    const allSelected = allIds.length > 0 && allIds.every(id => selectedPlayerIds.includes(id));
    setSelectedPlayerIds(current => allSelected
      ? current.filter(id => !allIds.includes(id))
      : [...new Set([...current, ...allIds])]);
  };

  const deleteSelectedPlayers = async () => {
    if (!selectedPlayerIds.length) return;
    const count = selectedPlayerIds.length;
    if (!window.confirm(`确定从本届报名中移除选中的 ${count} 人？已报名、已分组或已有比赛记录的选手会自动跳过，跨赛事选手档案会保留。`)) return;
    setBusy(true);
    try {
      const res = await axios.post('/api/players/bulk-delete', {
        tournament_id: Number(tournamentId),
        player_ids: selectedPlayerIds
      }, tokenConfig());
      setSelectedPlayerIds([]);
      await loadBase(false);
      const skippedText = res.data.skipped?.length
        ? `；未删除：${res.data.skipped.slice(0, 5).map(item => `${item.name}（${item.reason}）`).join('、')}`
        : '';
      setNotice({
        type: res.data.deletedCount ? 'success' : 'warning',
        text: `本届报名移除完成：删除 ${res.data.deletedCount} 人，跳过 ${res.data.skippedCount} 人${skippedText}`
      });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '删除选手失败' });
    } finally {
      setBusy(false);
    }
  };

  const createBulkEntries = async () => {
    if (!selectedPlayerIds.length) {
      setNotice({ type: 'warning', text: '请先勾选需要报名的选手。' });
      return;
    }
    const payload = selectedPlayerIds.map(id => {
      const player = players.find(p => Number(p.id) === Number(id));
      return {
        entry_type: 'individual',
        player_ids: [Number(id)],
        display_name: player?.name || ''
      };
    });
    setBusy(true);
    try {
      const res = await axios.post('/api/entries/bulk', {
        event_id: Number(activeEventId),
        entries: payload
      }, tokenConfig());
      setSelectedPlayerIds([]);
      await loadEventData();
      setEntryStatusFilter('active');setEntrySearch('');setRosterAction(null);
      setNotice({ type: 'success', text: `批量报名完成：新增 ${res.data.createdCount} 人，跳过 ${res.data.skippedCount} 人。` });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '批量报名失败，未新增任何记录。' });
    } finally {
      setBusy(false);
    }
  };

  const beginEditEntry = entry => {
    setEditingEntry({
      id: entry.id,
      profiles: Object.fromEntries((entry.members || []).map(member=>[member.id,member])),
      seed: entry.seed || '',
      error: ''
    });
  };

  const saveEntryEdit = async event => {
    event.preventDefault();
    if (!editingEntry) return;
    const original = entries.find(e => Number(e.id) === Number(editingEntry.id));
    const ids = original?.members.map(member=>member.id);
    if (!ids?.length) return;
    setBusy(true);
    setEditingEntry(prev=>({...prev,error:''}));
    try {
      await axios.put(`/api/entries/${editingEntry.id}`, {
        profiles: ids.map(id=>editingEntry.profiles[id]).filter(profile=>{
          const previous=original?.members.find(member=>member.id===profile?.id);
          return previous && ['name','gender','college','student_id','phone'].some(field=>profile[field]!==previous[field]);
        }),
        seed: editingEntry.seed ? Number(editingEntry.seed) : null,
        player_ids: ids.map(Number),
        reason: '管理员在赛事编排工作区修改报名信息'
      }, tokenConfig());
      setEditingEntry(null);
      await loadEventData();
      await loadBase();
      setNotice({ type: 'success', text: '报名和选手资料已更新。' });
    } catch (error) {
      setEditingEntry(prev=>prev && ({...prev,error:error.response?.data?.error || '保存失败，请重试。'}));
    } finally {
      setBusy(false);
    }
  };

  const withdrawEntry = async entry => {
    if (!window.confirm(`确定撤销「${entry.display_name}」的本项目报名？历史记录会保留。`)) return;
    setBusy(true);
    try {
      await axios.post(`/api/entries/${entry.id}/withdraw`, {}, tokenConfig());
      await loadEventData();
      setEntryStatusFilter('active');
      setNotice({ type: 'success', text: '已撤销报名；记录保留在“已撤销”筛选中。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '撤销报名失败。' });
    } finally {
      setBusy(false);
    }
  };

  const restoreEntry = async entry => {
    if (!window.confirm(`恢复「${entry.display_name}」的报名？`)) return;
    setBusy(true);
    try {
      await axios.post(`/api/entries/${entry.id}/restore`, {}, tokenConfig());
      await loadEventData();
      setEntryStatusFilter('active');
      setNotice({ type: 'success', text: '报名已恢复。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '恢复报名失败。' });
    } finally {
      setBusy(false);
    }
  };

  const createTeam = async e => {
    e.preventDefault();
    if (!teamForm.college.trim()) return;
    setBusy(true);
    try {
      await axios.post('/api/teams', {
        event_id: Number(activeEventId),
        college: teamForm.college.trim(),
        name: teamForm.name.trim() || `${teamForm.college.trim()}代表队`
      }, tokenConfig());
      const res = await axios.get(`/api/teams/by-event/${activeEventId}`, tokenConfig());
      setTeams(res.data || []);
      setTeamForm({ college: '', name: '' });
      setRosterAction(null);
      setNotice({ type: 'success', text: '院系队伍已创建。可继续添加队员；每场阵容在团体对抗中单独选择。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '创建队伍失败' });
    } finally {
      setBusy(false);
    }
  };

  const addTeamMember = async teamId => {
    const playerId = teamMemberChoice[teamId];
    if (!playerId) return;
    setBusy(true);
    try {
      await axios.post(`/api/teams/${teamId}/members`, { player_id: Number(playerId) }, tokenConfig());
      const res = await axios.get(`/api/teams/by-event/${activeEventId}`, tokenConfig());
      setTeams(res.data || []);
      setTeamMemberChoice(current => ({ ...current, [teamId]: '' }));
      setNotice({ type: 'success', text: '队员已加入院系队伍。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '添加队员失败' });
    } finally {
      setBusy(false);
    }
  };

  const createTie = async e => {
    e.preventDefault();
    if (!tieForm.stage_id || !tieForm.team1_id || !tieForm.team2_id || tieForm.team1_id === tieForm.team2_id) {
      setNotice({ type: 'warning', text: '请选择阶段以及两支不同的院系队伍' });
      return;
    }
    setBusy(true);
    try {
      await axios.post('/api/team-ties', {
        stage_id: Number(tieForm.stage_id),
        team1_id: Number(tieForm.team1_id),
        team2_id: Number(tieForm.team2_id),
        play_all_matches: tieForm.play_all_matches
      }, tokenConfig());
      setNotice({ type: 'success', text: '团体对抗已创建，三场比赛已建立。阵容可在团体对抗管理中逐场指定。' });
    } catch (error) {
      setNotice({ type: 'danger', text: error.response?.data?.error || '创建团体对抗失败' });
    } finally {
      setBusy(false);
    }
  };

  function openRoster(action) {
    setNotice({type:'',text:''});
    setRosterAction(action);
  }
  const addLabel=isTeamEvent?'添加队伍':isDoubles?'添加组合':'添加选手';
  const rosterCount=isTeamEvent?teams.length:activeEntries.length;
  const rosterEmpty=isTeamEvent?!teams.length:!entries.length;
  function rosterButtons() {
    return <>
      <button type="button" className="tb-button management-secondary" disabled={busy || !!activeEvent?.results_locked}
        onClick={()=>openRoster('import')}>导入名单</button>
      <button type="button" className="tb-button tb-button-primary" disabled={busy || !!activeEvent?.results_locked}
        onClick={()=>openRoster('add')}>{addLabel}</button>
    </>;
  }

  const playerManagementPanel = canBulkRegister => (
    <div className="tb-bulk-register">
      <div className="tb-bulk-toolbar">
        <div>
          <strong>{canBulkRegister ? '批量选择报名选手' : (isTeamEvent ? '查看未分配队员' : '查看未报名人员')}</strong>
          <small>{canBulkRegister ? '可按姓名、学院、性别筛选并排序；勾选后批量报名。' : '可筛选、排序，或移除尚未参加项目的本届报名。'}</small>
        </div>
        <span className="tb-selected-count">已选 {selectedPlayerIds.length} 人</span>
      </div>
      <div className="tb-player-filters">
        <input value={playerSearch} onChange={e => setPlayerSearch(e.target.value)} placeholder="搜索姓名、学号或学院…" />
        <select value={collegeFilter} onChange={e => setCollegeFilter(e.target.value)}>
          <option value="">全部学院</option>
          {colleges.map(college => <option key={college} value={college}>{college}</option>)}
        </select>
        <select value={genderFilter} onChange={e => setGenderFilter(e.target.value)}>
          <option value="">全部性别</option>
          <option value="男">男</option>
          <option value="女">女</option>
        </select>
        <select value={playerSortField} onChange={e => setPlayerSortField(e.target.value)} aria-label="选手排序方式">
          <option value="name">按姓名排序</option>
          <option value="college">按学院排序</option>
          <option value="student_id">按学号排序</option>
          <option value="seed">按种子排序</option>
        </select>
        <button type="button" className="tb-button tb-button-small tb-sort-direction" onClick={() => setPlayerSortOrder(current => current === 'asc' ? 'desc' : 'asc')}>
          {playerSortOrder === 'asc' ? '升序 ↑' : '降序 ↓'}
        </button>
      </div>
      <div className="tb-player-selection-actions">
        <button type="button" className="tb-button tb-button-small" onClick={toggleFilteredPlayers} disabled={!filteredPlayers.length}>
          {filteredPlayers.length > 0 && filteredPlayers.every(p => selectedPlayerIds.includes(Number(p.id))) ? '取消当前筛选全选' : `全选当前筛选（${filteredPlayers.length}）`}
        </button>
        <button type="button" className="tb-button tb-button-small" onClick={toggleAllAvailablePlayers} disabled={!availablePlayers.length}>
          {availablePlayers.length > 0 && availablePlayers.every(p => selectedPlayerIds.includes(Number(p.id)))
            ? '取消全部选择'
            : `全选${isTeamEvent ? '所有未分配选手' : '所有未报名选手'}（${availablePlayers.length}）`}
        </button>
        {selectedPlayerIds.length > 0 && (
          <button type="button" className="tb-button tb-button-danger" onClick={deleteSelectedPlayers} disabled={busy}>
            移除选中报名（{selectedPlayerIds.length}）
          </button>
        )}
      </div>
      <div className="tb-player-pick-list">
        {sortedFilteredPlayers.map(player => (
          <label className="tb-player-pick" key={player.id}>
            <input type="checkbox" checked={selectedPlayerIds.includes(Number(player.id))} onChange={() => togglePlayerSelection(player.id)} />
            <span className="tb-player-pick-name">{player.name}</span>
            <span className="tb-player-pick-meta">{playerMeta(player)}</span>
          </label>
        ))}
        {!filteredPlayers.length && <div className="tb-empty-inline">{availablePlayers.length ? '没有符合搜索条件的选手。' : '当前没有可管理的选手。'}</div>}
      </div>
      <div className="tb-bulk-footer">
        <span>筛选结果 {sortedFilteredPlayers.length} 人 · 当前可管理 {availablePlayers.length} 人 · 已选 {selectedPlayerIds.length} 人</span>
        {canBulkRegister
          ? <button type="button" className="tb-button tb-button-primary" disabled={busy || !selectedPlayerIds.length} onClick={createBulkEntries}>批量报名 {selectedPlayerIds.length ? `（${selectedPlayerIds.length}）` : ''}</button>
          : <span className="tb-player-delete-hint">已有项目或比赛记录的本届报名会自动保留</span>}
      </div>
    </div>
  );

  if (!user) return <div className="alert alert-warning">请先登录后使用赛事编排工作区。</div>;
  if (user.role !== 'admin') return <div className="alert alert-danger">赛事编排工作区仅管理员可用。</div>;
  if (loading) return <div className="tb-loading">正在加载赛事工作区…</div>;
  if (!tournament) return <div className="alert alert-danger">{notice.text || '赛事不存在或无法加载。'}</div>;

  return (
    <div className="tournament-builder">
      <section className="tb-hero">
        <div><h1>{tournament.name}</h1></div>
      </section>

      <nav className="tb-tabs workbench-tabs mb-3" aria-label="办赛工作台">
        {[
          ['entries','报名名单'],['stages','对阵与签表'],['schedule','赛程与场地'],['results','比分与晋级']
        ].map(([value,label])=>{
          const active=activeTab===value || (activeTab==='ties' && value==='entries');
          return <button type="button" key={value} aria-pressed={active}
            className={active?'active':''} onClick={()=>setActiveTab(value)}>{label}</button>;
        })}
      </nav>
      {notice.text && (
        <div className={`alert alert-${notice.type || 'info'} alert-dismissible`}>
          {notice.text}
          <button className="btn-close" onClick={() => setNotice({ type: '', text: '' })} aria-label="关闭" />
        </div>
      )}

      {activeTab==='results' ? <ResultsWorkbench tournamentId={tournamentId} user={user} tournamentStatus={tournament.status} /> :
      <div className="tb-main-grid">
        <aside className="tb-event-rail">
          <div className="tb-rail-heading">
            <div><span className="tb-section-kicker">EVENTS</span><h3>赛事项目</h3></div>
            <button className="tb-icon-button" onClick={() => setShowEventForm(v => !v)} title="新增项目">＋</button>
          </div>
          {events.map(event => (
            <div className="tb-event-item-wrap" key={event.id}>
              <button
                type="button"
                className={`tb-event-item ${String(event.id) === String(activeEventId) ? 'active' : ''}`}
                onClick={() => { setActiveEventId(String(event.id)); if(activeTab==='ties') setActiveTab('entries'); setNotice({ type: '', text: '' }); }}
              >
                <span className="tb-event-symbol">{event.event_type === 'team' ? 'T' : event.event_type === 'open_doubles' ? '2' : 'S'}</span>
                <span className="tb-event-copy"><strong>{event.name}</strong><small>{typeLabel(event.event_type)}</small></span>
                
              </button>
              {user?.role === 'admin' && (
                <button
                  type="button"
                  className="tb-event-delete"
                  title={`删除${event.name}`}
                  aria-label={`删除${event.name}`}
                  disabled={busy}
                  onClick={() => deleteEvent(event)}
                >×</button>
              )}
            </div>
          ))}
          {hasLegacyStages && <button type="button" className={`tb-event-item ${activeEventId==='legacy'?'active':''}`}
            onClick={()=>{setActiveEventId('legacy');if(activeTab==='entries' || activeTab==='ties') setActiveTab('stages');}}>
            <span className="tb-event-copy"><strong>历史阶段</strong></span>
          </button>}
          {!events.length && !hasLegacyStages && <div className="tb-empty-small">还没有赛事项目。先创建男子单打、女子单打等项目。</div>}
          {showEventForm && (
            <form className="tb-inline-form" onSubmit={createEvent}>
              <label>项目名称</label>
              <input value={eventForm.name} onChange={e => setEventForm({ ...eventForm, name: e.target.value })} placeholder="例如：男子单打" required />
              <label>项目类型</label>
              <select value={eventForm.event_type} onChange={e => setEventForm({ ...eventForm, event_type: e.target.value })}>
                {eventTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
              <button className="tb-button tb-button-primary" disabled={busy}>创建项目</button>
            </form>
          )}
        </aside>

        <main className="tb-workspace">
          {activeTab==='schedule' ? <ScheduleBoard key={activeEventId} tournamentId={tournamentId} eventId={activeEventId} manage /> :
          activeTab==='stages' ? <StageEditor key={activeEventId || 'legacy'} eventId={activeEventId}
            onStagesChanged={loadEventData} /> :
          !activeEvent ? (
            <div className="tb-empty-state">
              <h2>先建立赛事项目</h2>
              <div className="tb-roster-actions justify-content-center">
                <button className="tb-button tb-button-primary" onClick={()=>setShowEventForm(true)}>创建第一个项目</button>
                {activeTab==='entries' && <button type="button" className="tb-button management-secondary"
                  onClick={()=>openRoster('registrations')}>本届报名与档案</button>}
              </div>
            </div>
          ) : (
            <>
              <div className="tb-workspace-heading tb-roster-heading">
                <div>
                  <h2>{activeEvent.name}{activeTab==='entries'?'报名名单':''}</h2>
                  {activeTab==='entries' && loadedEventId===activeEventId &&
                    <span className="small text-muted">{rosterCount} {isTeamEvent?'支队伍':isDoubles?'组有效报名':'名有效报名'}</span>}
                </div>
                <div className="tb-roster-actions">
                  {activeTab==='entries' && <>
                    {!rosterEmpty && loadedEventId===activeEventId && rosterButtons()}
                    <button type="button" className="tb-button management-secondary" onClick={()=>openRoster('registrations')}>本届报名与档案</button>
                  </>}
                  {isTeamEvent && (activeTab==='ties' || stages.some(stage=>!stage.draw_version)) &&
                    <button type="button" className="tb-button management-secondary"
                      onClick={()=>setActiveTab(activeTab==='ties'?'entries':'ties')}>{activeTab==='ties'?'返回报名名单':'团体对抗'}</button>}
                </div>
              </div>
              {activeTab === 'entries' && loadedEventId===activeEventId && stages.some(stage=>!stage.draw_version) && (
                <p className="alert alert-info py-2 small">此项目有旧版签表。历史签表上的选手资料与下方项目报名是两份记录，新阶段仅使用本项目有效报名。</p>
              )}
              {activeTab === 'entries' && loadedEventId!==activeEventId && <p>正在读取本项目名单…</p>}
              {activeTab==='entries' && loadedEventId===activeEventId && rosterEmpty &&
                <div className="tb-roster-empty">
                  <h3>{isTeamEvent?'尚未添加队伍':isDoubles?'尚未添加双打组合':'尚未添加参赛选手'}</h3>
                  <p>导入本项目 Excel 名单，或从本届报名人员中添加。</p>
                  <div className="tb-roster-actions">{rosterButtons()}</div>
                </div>}
              {activeTab === 'entries' && loadedEventId===activeEventId && !isTeamEvent && !rosterEmpty && (
                <section className="tb-panel">
                  <div className="tb-list-toolbar tb-roster-toolbar">
                    <span className="small text-muted">显示 {filteredEntries.length} 条报名</span>
                    <div className="tb-list-tools tb-roster-list-tools">
                      <select value={entryStatusFilter} onChange={e => setEntryStatusFilter(e.target.value)} aria-label="报名状态筛选">
                        <option value="active">有效报名</option>
                        <option value="withdrawn">已撤销</option>
                        <option value="all">全部记录</option>
                      </select>
                      <div className="tb-roster-sort">
                        <ManagementChoice label="报名名单排序" name="entrySortField"
                          options={[['seed','种子'],['name','姓名'],['college','学院']]}
                          draft={{entrySortField}} onChange={event=>setEntrySortField(event.target.value)} />
                        <button type="button" className="tb-button management-secondary tb-roster-direction"
                          aria-label={`当前${entrySortOrder==='asc'?'升序':'降序'}，点击切换为${entrySortOrder==='asc'?'降序':'升序'}`}
                          onClick={()=>setEntrySortOrder(current=>current==='asc'?'desc':'asc')}>
                          {entrySortOrder==='asc'?'升序 ↑':'降序 ↓'}
                        </button>
                      </div>
                      <input aria-label="搜索项目报名" value={entrySearch} onChange={e => setEntrySearch(e.target.value)} placeholder="搜索选手或组合…" />
                    </div>
                  </div>
                  <div className="tb-entry-list">
                    {sortedFilteredEntries.map((entry, index) => (
                      <div className={`tb-entry-row ${entry.status === 'withdrawn' ? 'is-withdrawn' : ''}`} key={entry.id}>
                        {editingEntry?.id === entry.id ? (
                          <form className="tb-entry-edit" onSubmit={saveEntryEdit} aria-label="编辑报名资料">
                            <header className="tb-entry-edit-header">
                              <strong>{entry.display_name}</strong>
                              <span>编辑报名资料</span>
                            </header>
                            <fieldset className="tb-entry-edit-grid" disabled={busy}>
                              {entry.members.map((member,index)=>{
                                const profile = editingEntry.profiles[member.id];
                                const gender = {m:'男',male:'男',f:'女',female:'女'}[String(profile.gender).toLowerCase()] || profile.gender || '';
                                return <React.Fragment key={member.id}>
                                  {entry.entry_type==='pair' && <div className="tb-entry-edit-member">队员 {index+1}</div>}
                                  {Object.entries({name:'姓名',gender:'性别',college:'学院',student_id:'学号',phone:'电话'}).map(([field,label])=>{
                                    const change = e => {
                                      const value = e.target.value;
                                      setEditingEntry(prev=>({...prev,profiles:{...prev.profiles,[member.id]:{...prev.profiles[member.id],[field]:value}}}));
                                    };
                                    return <label key={field} className="tb-entry-edit-field">
                                      <span>{label}</span>
                                      {field==='gender'
                                        ? <select value={gender} onChange={change}><option value="">请选择</option><option>男</option><option>女</option></select>
                                        : <input value={profile[field] || ''} onChange={change} type={field==='phone'?'tel':'text'} inputMode={field==='student_id'?'numeric':undefined} />}
                                    </label>;
                                  })}
                                </React.Fragment>;
                              })}
                              <label className="tb-entry-edit-field"><span>{entry.entry_type==='pair'?'组合种子序号':'种子序号'}</span>
                                <input type="number" min="1" step="1" placeholder="留空为非种子" value={editingEntry.seed}
                                  onChange={e=>setEditingEntry({...editingEntry,seed:e.target.value})} />
                              </label>
                            </fieldset>
                            {editingEntry.error && <p className="tb-entry-edit-error" role="alert">{editingEntry.error}</p>}
                            <footer className="tb-entry-edit-actions">
                              <button type="button" className="tb-button tb-button-small" disabled={busy} onClick={()=>setEditingEntry(null)}>取消</button>
                              <button type="submit" className="tb-button tb-button-primary" disabled={busy}>{busy?'保存中…':'保存修改'}</button>
                            </footer>
                          </form>
                        ) : (
                          <>
                            <span className="tb-entry-index">{String(index + 1).padStart(2, '0')}</span>
                            <div className="tb-entry-main">
                              <strong>{entry.display_name}</strong>
                              <small className="tb-entry-member-details">
                                {(entry.members || []).map(m => entry.entry_type === 'pair' ? playerLabel({...m,seed:entry.seed}) : playerMeta({...m,seed:entry.seed})).filter(Boolean).join(' / ')}
                              </small>
                            </div>
                            <span className="tb-seed">{entry.seed ? `SEED ${entry.seed}` : '未设种子'}</span>
                            <span className="tb-entry-type">{entry.entry_type === 'pair' ? '双打组合' : '单打选手'}</span>
                            {entry.status === 'withdrawn' ? (
                              <div className="tb-entry-actions">
                                <span className="tb-entry-withdrawn">已撤销</span>
                                <button type="button" onClick={() => restoreEntry(entry)} disabled={busy}>恢复报名</button>
                              </div>
                            ) : (
                              <div className="tb-entry-actions">
                                <button type="button" onClick={() => beginEditEntry(entry)} disabled={busy}>编辑</button>
                                <button type="button" onClick={() => withdrawEntry(entry)} disabled={busy}>撤销报名</button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                    {!filteredEntries.length && <div className="tb-empty-inline">{entries.length ? '没有匹配的报名单位。' : '暂无符合条件的报名。'}</div>}
                  </div>
                </section>
              )}

              {activeTab === 'entries' && loadedEventId===activeEventId && isTeamEvent && !rosterEmpty && (
                <section className="tb-panel">
                  <div className="tb-list-toolbar">
                    <span className="small text-muted">显示 {filteredTeams.length} 支队伍</span>
                    <input type="search" aria-label="搜索项目队伍" placeholder="搜索队伍、学院或队员…"
                      value={entrySearch} onChange={event=>setEntrySearch(event.target.value)} />
                  </div>
                  <div className="tb-team-grid">
                    {filteredTeams.map(team => {
                      const activeIds = new Set((team.members || []).map(m => Number(m.id)));
                      const candidates = players.filter(p => p.registration_status!=='withdrawn' && !activeIds.has(Number(p.id)) && !registeredPlayerIds.has(Number(p.id)));
                      return <article className="tb-team-card" key={team.id}>
                        <div className="tb-team-card-head"><div><span>{team.college}</span><h4>{team.name}</h4></div><b>{(team.members || []).length} 人</b></div>
                        <div className="tb-team-members">{(team.members || []).map(m => <span key={m.id} title={playerMeta(m)}>{m.name}</span>)}{!team.members?.length && <small>暂未添加队员</small>}</div>
                        <div className="tb-team-add"><select value={teamMemberChoice[team.id] || ''} onChange={e => setTeamMemberChoice(current => ({ ...current, [team.id]: e.target.value }))}><option value="">选择队员加入…</option>{candidates.map(p => <option key={p.id} value={p.id}>{playerLabel(p)}</option>)}</select><button className="tb-button tb-button-small" onClick={() => addTeamMember(team.id)} disabled={busy || !teamMemberChoice[team.id]}>添加</button></div>
                      </article>;
                    })}
                    {!filteredTeams.length && <div className="tb-empty-inline">暂无符合条件的队伍。</div>}
                  </div>
                </section>
              )}

              {activeTab === 'ties' && isTeamEvent && (
                <section className="tb-panel">
                  <div className="tb-panel-heading"><div><h3>创建院系团体对抗</h3><p>每场对抗包含男单、女单和混合双打三项；队员阵容在创建后逐项指定。</p></div></div>
                  <form className="tb-tie-form" onSubmit={createTie}>
                    <div className="tb-field"><label>所属阶段</label><select value={tieForm.stage_id} onChange={e => setTieForm({ ...tieForm, stage_id: e.target.value })}><option value="">选择团体赛阶段…</option>{stages.filter(s => !s.draw_version).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                    <div className="tb-field"><label>主队</label><select value={tieForm.team1_id} onChange={e => setTieForm({ ...tieForm, team1_id: e.target.value })}><option value="">选择队伍…</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                    <div className="tb-field"><label>客队</label><select value={tieForm.team2_id} onChange={e => setTieForm({ ...tieForm, team2_id: e.target.value })}><option value="">选择队伍…</option>{teams.filter(t => String(t.id) !== String(tieForm.team1_id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                    <label className="tb-check"><input type="checkbox" checked={tieForm.play_all_matches} onChange={e => setTieForm({ ...tieForm, play_all_matches: e.target.checked })} /> 无论胜负都打满三场</label>
                    <button className="tb-button tb-button-primary" disabled={busy}>创建团体对抗</button>
                  </form>
                  <div className="tb-guidance">团体对抗创建后，系统会建立男单、女单、混合双打三个子比赛。管理员可以在团体对抗管理中为每一场分别选择上场队员；同一队员参加多个项目是允许的。</div>
                </section>
              )}
            </>
          )}
        </main>
      </div>}
      {rosterAction==='import' && activeEvent && <Modal show centered scrollable onHide={importBusy?undefined:()=>setRosterAction(null)}
        keyboard={!importBusy} backdrop={importBusy?'static':true} dialogClassName="tournament-builder management-dialog" size="lg" aria-labelledby="roster-import-title">
        <Modal.Header closeButton={!importBusy}><Modal.Title as="h2" id="roster-import-title">导入名单 · {activeEvent.name}</Modal.Title></Modal.Header>
        <Modal.Body>
          <RosterImport key={activeEventId} event={activeEvent} config={tokenConfig} onBusyChange={setImportBusy}
            onImported={async summary=>{
              await loadEventData();await loadBase(false);
              setEntrySearch('');setEntryStatusFilter('active');setRosterAction(null);
              setNotice({type:'success',text:summary.message || '名单已导入。'});
            }} />
        </Modal.Body>
      </Modal>}

      {rosterAction==='add' && activeEvent && <Offcanvas show placement="end" backdrop="static" keyboard={!busy}
        onHide={busy?undefined:()=>setRosterAction(null)} className="tournament-builder tb-roster-drawer" aria-labelledby="roster-add-title">
        <Offcanvas.Header closeButton={!busy}><Offcanvas.Title as="h2" id="roster-add-title">{addLabel} · {activeEvent.name}</Offcanvas.Title></Offcanvas.Header>
        <Offcanvas.Body>
          {notice.text && <p className={`alert alert-${notice.type || 'info'}`} role="alert">{notice.text}</p>}
          <p className="management-hint mb-3">{isTeamEvent
            ? '先创建院系队伍，再在队伍名单中添加本届报名的队员。'
            : '从本届赛事报名人员中选择。需要补充人员时，可先打开「本届报名与档案」登记。'}</p>
          <fieldset disabled={busy}>
            {isTeamEvent ? (
                <form className="tb-team-create" onSubmit={createTeam}>
                    <div className="tb-field"><label>所属院系</label><input aria-label="队伍所属院系" value={teamForm.college} onChange={e => setTeamForm({ ...teamForm, college: e.target.value })} placeholder="例如：计算机学院" required /></div>
                    <div className="tb-field"><label>队伍名称（选填）</label><input aria-label="队伍名称" value={teamForm.name} onChange={e => setTeamForm({ ...teamForm, name: e.target.value })} placeholder="默认：院系代表队" /></div>
                    <button className="tb-button tb-button-primary" disabled={busy}>＋ 创建队伍</button>
                  </form>
            ) : isDoubles ? (
                <form className="tb-entry-form" onSubmit={createEntry}>
                      <div className="tb-field">
                        <label>组合成员 A</label>
                        <select aria-label="组合成员 A" value={entryForm.player1} onChange={e => setEntryForm({ ...entryForm, player1: e.target.value })} required>
                          <option value="">选择选手…</option>
                          {sortedFilteredPlayers.map(p => <option key={p.id} value={p.id}>{playerLabel(p)}</option>)}
                        </select>
                      </div>
                      <div className="tb-field">
                        <label>组合成员 B</label>
                        <select aria-label="组合成员 B" value={entryForm.player2} onChange={e => setEntryForm({ ...entryForm, player2: e.target.value })} required>
                          <option value="">选择第二名成员…</option>
                          {sortedFilteredPlayers.filter(p => String(p.id) !== String(entryForm.player1)).map(p => <option key={p.id} value={p.id}>{playerLabel(p)}</option>)}
                        </select>
                      </div>
                      <div className="tb-field tb-seed-field"><label>种子（选填）</label><input type="number" min="1" value={entryForm.seed} onChange={e => setEntryForm({ ...entryForm, seed: e.target.value })} placeholder="—" /></div>
                      <button className="tb-button tb-button-primary" disabled={busy}>＋ 登记双打组合</button>
                    </form>
            ) : playerManagementPanel(true)}
            {(isTeamEvent || isDoubles) && <details className="mt-3">
              <summary>查看未参加本项目的人员</summary>{playerManagementPanel(false)}
            </details>}
          </fieldset>
          <button type="button" className="tb-button management-secondary mt-3" disabled={busy}
            onClick={()=>openRoster('registrations')}>本届报名与档案</button>
        </Offcanvas.Body>
      </Offcanvas>}

      {rosterAction==='registrations' && <Offcanvas show placement="end" enforceFocus={false}
        onHide={()=>setRosterAction(null)} className="tournament-builder tb-roster-drawer tb-roster-registrations" aria-labelledby="roster-registrations-title">
        <Offcanvas.Header closeButton><Offcanvas.Title as="h2" id="roster-registrations-title">本届报名与档案 · {tournament.name}</Offcanvas.Title></Offcanvas.Header>
        <Offcanvas.Body>
          <PlayerManager key={tournamentId} tournamentId={tournamentId} onChanged={async()=>{await loadBase(false);await loadEventData();}} />
        </Offcanvas.Body>
      </Offcanvas>}

    </div>
  );
}
