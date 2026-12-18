import {playerLabel} from '../components/playerLabel';
import {Modal} from 'react-bootstrap';
import StageViewport from '../components/StageViewport';
import EntryDraw from '../components/EntryDraw';
import ManagementForm, {ManagementChoice} from '../components/ManagementForm';

import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import './StageEditor.css';

export default function StageEditor({eventId,onStagesChanged}) {
  const { tournamentId } = useParams();
  const [searchParams] = useSearchParams();
  const requestedEventId = eventId ?? searchParams.get('event_id');
  const embedded = eventId !== undefined;
  const requestedStageId = (searchParams.get('event_id') || 'legacy')===(requestedEventId || 'legacy') ? searchParams.get('stage_id') : null;
  const { user } = useAuth();

  const [stages, setStages] = useState([]);
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(requestedEventId==='legacy' ? '' : requestedEventId || '');
  const [stageDraft, setStageDraft] = useState(null);
  const [addingStage, setAddingStage] = useState(false);
  const [stageFormError, setStageFormError] = useState('');
  const [players, setPlayers] = useState([]);
  const [eventEntries, setEventEntries] = useState([]);
  const [loadingEventEntries, setLoadingEventEntries] = useState(false);
  const [tournamentName, setTournamentName] = useState('');
  const [draggedStageId, setDraggedStageId] = useState(null);
  const [showStageManager,setShowStageManager]=useState(false);
  const [deletingStageId,setDeletingStageId]=useState(null);
  const [savingOrder, setSavingOrder] = useState(false);
  const [selectedStageId, setSelectedStageId] = useState(requestedStageId || sessionStorage.getItem(`whu.stage.${tournamentId}.${requestedEventId || 'legacy'}`) || '');

  const token = localStorage.getItem('token');

  const authConfig = {
    headers: {
      Authorization: `Bearer ${token}`
    }
  };

  // 加载赛事、项目、阶段和选手
  const loadPageData = async (isCurrent=()=>true) => {
    if (!tournamentId) return;

    try {
      const [
        tournamentRes,
        stageRes,
        eventRes,
        playerRes
      ] = await Promise.all([
        axios.get(`/api/tournaments/${tournamentId}`, authConfig),
        axios.get(`/api/stages/by-tournament/${tournamentId}`),
        axios.get(`/api/events/by-tournament/${tournamentId}`).catch(() => ({ data: [] })),
        axios.get(`/api/players/by-tournament/${tournamentId}`,authConfig)
      ]);

      if (!isCurrent()) return;
      setTournamentName(tournamentRes.data.name || '');
      setStages(Array.isArray(stageRes.data) ? stageRes.data : []);
      setEvents(Array.isArray(eventRes.data) ? eventRes.data : []);
      setPlayers(Array.isArray(playerRes.data) ? playerRes.data : []);

      const eventRows = Array.isArray(eventRes.data) ? eventRes.data : [];

      setSelectedEventId(previous => {
        if (requestedEventId==='legacy' || (embedded && !requestedEventId)) return '';
        if (requestedEventId && eventRows.some(e => String(e.id) === String(requestedEventId))) {
          return String(requestedEventId);
        }
        if (previous && eventRows.some(e => String(e.id) === String(previous))) {
          return previous;
        }
        return eventRows.length > 0 ? String(eventRows[0].id) : '';
      });


    } catch (err) {
      if (!isCurrent()) return;
      console.error('加载阶段编排数据失败:', err);
      alert(err.response?.data?.error || '加载数据失败');
    }
  };

  useEffect(() => {
    let current=true;
    loadPageData(()=>current);
    return ()=>{current=false;};
  }, [tournamentId, requestedEventId, requestedStageId]);

  // 阶段编辑器只能使用当前项目的有效报名名单，不能使用总赛事的全量选手库。
  useEffect(() => {
    if (!selectedEventId) {
      setEventEntries([]);
      return undefined;
    }

    let cancelled = false;
    setLoadingEventEntries(true);
    setEventEntries([]);

    axios.get(`/api/entries/by-event/${selectedEventId}`,authConfig)
      .then(res => {
        if (cancelled) return;
        const rows = Array.isArray(res.data) ? res.data : [];
        setEventEntries(rows.filter(entry => !entry.status || entry.status === 'active'));
      })
      .catch(err => {
        if (cancelled) return;
        console.error('加载当前项目报名名单失败:', err);
        setEventEntries([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingEventEntries(false);
      });

    return () => { cancelled = true; };
  }, [selectedEventId]);

  // entry 是项目报名单位；阶段编辑器的旧分组/对阵模型仍使用 player_id，
  // 因此将当前项目有效 entry 的成员映射为选手对象，但绝不回退到全赛事名单。
  const stagePlayers = !selectedEventId || events.some(event=>String(event.id)===String(selectedEventId) && event.code==='legacy')
    ? players.filter(player=>player.registration_status!=='withdrawn')
    : Array.from(new Map(
        eventEntries.flatMap(entry =>
          (entry.members || []).map(member => [Number(member.id), {
            ...member,
            id: Number(member.id),
            seed: entry.seed || member.seed || null,
            entry_id: entry.id,
            entry_type: entry.entry_type
          }])
        )
      ).values());

  const resultsLocked=!!events.find(event=>String(event.id)===String(selectedEventId))?.results_locked;
  const isTeamEvent = events.some(e => String(e.id) === String(selectedEventId) && e.event_type === 'team');

  // 当前赛事项目的阶段列表
  const visibleStages = stages
    .filter(stage => {
      if (selectedEventId) {
        return String(stage.event_id) === String(selectedEventId);
      }

      return !stage.event_id;
    })
    .sort((a, b) =>
      Number(a.order_index || 0) - Number(b.order_index || 0) ||
      Number(a.id) - Number(b.id)
    );

  const stageStorageKey=`whu.stage.${tournamentId}.${selectedEventId || 'legacy'}`;
  const currentStage=visibleStages.find(stage=>String(stage.id)===String(selectedStageId)) || visibleStages[0];

  useEffect(()=>{
    if (requestedStageId) setSelectedStageId(requestedStageId);
  },[requestedStageId]);

  useEffect(()=>{
    if (!visibleStages.length) return;
    setSelectedStageId(current=>{
      if (visibleStages.some(stage=>String(stage.id)===String(current))) return current;
      const saved=sessionStorage.getItem(stageStorageKey);
      return visibleStages.some(stage=>String(stage.id)===saved) ? saved : String(visibleStages[0].id);
    });
  },[selectedEventId,stages,stageStorageKey]);

  useEffect(()=>{
    if (currentStage) sessionStorage.setItem(stageStorageKey,String(currentStage.id));
  },[currentStage,stageStorageKey]);

  function selectStage(id) {
    setSelectedStageId(String(id));
    sessionStorage.setItem(stageStorageKey,String(id));
  }

  function navigateStages(event,index) {
    const last=visibleStages.length-1;
    const next={ArrowRight:(index+1)%visibleStages.length,ArrowLeft:(index+last)%visibleStages.length,Home:0,End:last}[event.key];
    if (next===undefined) return;
    event.preventDefault();
    selectStage(visibleStages[next].id);
    document.getElementById(`stage-tab-${visibleStages[next].id}`)?.focus({preventScroll:true});
  }

  // 保存阶段顺序
  const saveStageOrder = async orderedStages => {
    if (savingOrder) return;

    const stageIds = orderedStages.map(stage => Number(stage.id));

    setSavingOrder(true);

    try {
      await axios.put(
        '/api/stages/reorder',
        {
          tournament_id: Number(tournamentId),
          event_id: selectedEventId
            ? Number(selectedEventId)
            : null,
          stage_ids: stageIds
        },
        authConfig
      );

      const orderMap = new Map(
        orderedStages.map((stage, index) => [
          Number(stage.id),
          index + 1
        ])
      );

      setStages(previous =>
        previous.map(stage => {
          const newOrder = orderMap.get(Number(stage.id));

          return newOrder === undefined
            ? stage
            : {
                ...stage,
                order_index: newOrder
              };
        })
      );

    } catch (err) {
      console.error('保存阶段顺序失败:', err);

      alert(
        err.response?.data?.error ||
        '保存阶段顺序失败，请检查服务器'
      );

      await loadPageData();

    } finally {
      setSavingOrder(false);
    }
  };

  // 上移或下移阶段
  const moveStage = async (index, direction) => {
    const next = [...visibleStages];
    const targetIndex = index + direction;

    if (
      targetIndex < 0 ||
      targetIndex >= next.length ||
      savingOrder
    ) {
      return;
    }

    [next[index], next[targetIndex]] = [
      next[targetIndex],
      next[index]
    ];

    await saveStageOrder(next);
  };

  // 拖动阶段
  const handleStageDrop = async targetId => {
    if (
      draggedStageId === null ||
      savingOrder
    ) {
      return;
    }

    const next = [...visibleStages];

    const fromIndex = next.findIndex(
      stage => Number(stage.id) === Number(draggedStageId)
    );

    const toIndex = next.findIndex(
      stage => Number(stage.id) === Number(targetId)
    );

    setDraggedStageId(null);

    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex === toIndex
    ) {
      return;
    }

    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);

    await saveStageOrder(next);
  };

  function openStageForm() {
    setStageFormError('');
    setStageDraft({
      name: '', type: 'knockout', format: 'sets', gamesPerSet: '6', bestOfSets: '3',
      tiebreakEnabled: 'yes', tiebreakTarget: '7', decidingSetMode: 'regular'
    });
  }

  function updateStageDraft(event) {
    const { name, value } = event.target;
    setStageDraft(current => ({ ...current, [name]: value }));
  }

  async function addStage(event) {
    event.preventDefault();
    const { name, type, format, gamesPerSet, bestOfSets, tiebreakEnabled, tiebreakTarget, decidingSetMode } = stageDraft;
    const standaloneTiebreak = format === 'match_tiebreak';
    setAddingStage(true);
    setStageFormError('');
    try {
      await axios.post('/api/stages', {
        tournament_id: tournamentId,
        event_id: selectedEventId || null,
        name: name.trim() || (type === 'group' ? '小组赛' : '淘汰赛'),
        type,
        stage_mode: type === 'group' ? 'round_robin' : 'knockout',
        games_per_set: standaloneTiebreak ? 6 : Number(gamesPerSet),
        scoring_config: standaloneTiebreak
          ? { format, target: Number(tiebreakTarget), winBy: 2 }
          : {
              format,
              bestOfSets: Number(bestOfSets),
              gamesPerSet: Number(gamesPerSet),
              setTiebreak: { enabled: tiebreakEnabled === 'yes', target: Number(tiebreakTarget), winBy: 2 },
              decidingSet: { mode: bestOfSets === '1' ? 'regular' : decidingSetMode, target: 10, winBy: 2 }
            }
      }, authConfig);
    } catch (error) {
      setStageFormError(error.response?.data?.error || '添加阶段失败，请重试。');
      return;
    } finally {
      setAddingStage(false);
    }

    setStageDraft(null);
    await loadPageData();
    onStagesChanged?.();
  }

  // 删除阶段
  const deleteStage = async id => {
    if (!window.confirm('确定删除该阶段？所有相关数据将被删除。')) {
      return;
    }

    setDeletingStageId(id);
    try {
      await axios.delete(`/api/stages/${id}`, authConfig);
      await loadPageData();
      onStagesChanged?.();
    } catch (err) {
      alert(err.response?.data?.error || '删除失败');
    } finally {setDeletingStageId(null);}
  };

  if (user?.role !== 'admin') {
    return (
      <div className="alert alert-danger">
        仅管理员可操作
      </div>
    );
  }

  return (
    <div className="stage-editor-page">
      {!embedded && <div className="stage-editor-page-heading">
        <span className="stage-editor-eyebrow">TOURNAMENT BUILDER / STAGE EDITOR</span>
        <h5>{tournamentName}</h5>
        <p>当前阶段只使用所选项目的有效报名选手，项目之间的报名名单相互独立。</p>
      </div>}

      {!embedded && events.length > 0 && <div className="mb-3">
        <label className="form-label" htmlFor="stage-event">赛事项目</label>
        <select id="stage-event" className="form-select" value={selectedEventId}
          onChange={event => setSelectedEventId(event.target.value)}>
          {events.map(event => <option key={event.id} value={event.id}>{event.name}</option>)}
        </select>
      </div>}

      {stageDraft && <ManagementForm title="添加阶段" submitLabel="创建阶段" busy={addingStage} error={stageFormError}
        onClose={() => setStageDraft(null)} onSubmit={addStage}>
        <div className="management-fields">
          <div className="tb-field management-field-wide">
            <label htmlFor="stage-name">阶段名称</label>
            <input id="stage-name" name="name" value={stageDraft.name} onChange={updateStageDraft}
              placeholder={stageDraft.type === 'group' ? '小组赛' : '淘汰赛'} autoFocus />
          </div>
          <ManagementChoice label="阶段类型" name="type" options={[['group','小组赛'],['knockout','淘汰赛']]}
            draft={stageDraft} onChange={updateStageDraft} wide />
        </div>
        <fieldset className="management-scoring stage-creation-scoring">
          <legend>赛制设置</legend>
          <div className="management-fields">
            <ManagementChoice label="计分形式" name="format" options={[['sets','普通盘制'],['match_tiebreak','Tie-Break']]}
              draft={stageDraft} onChange={updateStageDraft} stacked wide />
            {stageDraft.format === 'sets' && <>
              <ManagementChoice label="每盘局数" name="gamesPerSet" options={[['4','4 局制'],['6','6 局制']]}
                draft={stageDraft} onChange={updateStageDraft} wide />
              <ManagementChoice label="盘数" name="bestOfSets" options={[['1','一盘制'],['3','三盘两胜'],['5','五盘三胜']]}
                draft={stageDraft} onChange={updateStageDraft} wide />
              <ManagementChoice label="盘末 Tie-Break" name="tiebreakEnabled" options={[['yes','启用'],['no','不启用']]}
                draft={stageDraft} onChange={updateStageDraft} />
            </>}
            {(stageDraft.format === 'match_tiebreak' || stageDraft.tiebreakEnabled === 'yes') &&
              <ManagementChoice label={stageDraft.format === 'match_tiebreak' ? 'Tie-Break目标分' : '盘末 Tie-Break目标分'}
                name="tiebreakTarget" options={[['7','抢七'],['10','抢十']]}
                draft={stageDraft} onChange={updateStageDraft} wide={stageDraft.format === 'match_tiebreak'} />}
            {stageDraft.format === 'sets' && stageDraft.bestOfSets !== '1' &&
              <ManagementChoice label="决胜盘形式" name="decidingSetMode"
                options={[['regular','普通决胜盘'],['super_tiebreak','超级 Tie-Break（10 分）']]}
                draft={stageDraft} onChange={updateStageDraft} stacked wide />}
          </div>
        </fieldset>
      </ManagementForm>}

      <div className="stage-editor-roster-status">
        <div>
          <strong>{events.find(event => String(event.id) === String(selectedEventId))?.name || '当前项目'}</strong>
          <span>{isTeamEvent ? '按院系队伍编排' : loadingEventEntries ? '正在读取报名名单…' : `有效报名单位 ${eventEntries.length} 个`}</span>
        </div>
        {!isTeamEvent && !loadingEventEntries && selectedEventId && stagePlayers.length === 0 && (
          <small>该项目暂时没有有效报名名单。请先在赛事编排工作区导入或登记本项目选手；其他项目的选手不会显示在这里。</small>
        )}
      </div>

      <div className="stage-navigation">
        <div className="stage-navigation-heading">
          <h2>比赛阶段</h2>
          <div className="d-flex flex-wrap gap-2">
            {visibleStages.length>0 && <button type="button" className="tb-button management-secondary"
              onClick={()=>setShowStageManager(true)}>管理阶段</button>}
            <button type="button" className="tb-button tb-button-primary" disabled={resultsLocked} onClick={openStageForm}>添加阶段</button>
          </div>
        </div>
        {visibleStages.length>0 && <div className="stage-tabs" role="tablist" aria-label="选择比赛阶段">
          {visibleStages.map((stage,index)=><button type="button" key={stage.id} role="tab" id={`stage-tab-${stage.id}`}
            aria-selected={currentStage?.id===stage.id} aria-controls={`stage-panel-${stage.id}`}
            tabIndex={currentStage?.id===stage.id?0:-1}
            onKeyDown={event=>navigateStages(event,index)} onClick={()=>selectStage(stage.id)}>{stage.name}</button>)}
        </div>}
      </div>

      {currentStage ? <StageViewport key={currentStage.id} stageId={currentStage.id} label={currentStage.name}
        storageKey={`whu.stage-scroll.${tournamentId}.${selectedEventId || 'legacy'}.${currentStage.id}`}>
        {currentStage.draw_version ? <EntryDraw stage={currentStage} stages={visibleStages} user={user} manage /> :
          currentStage.type==='group' ? <fieldset disabled={resultsLocked}>
            <GroupEditor stageId={currentStage.id} players={stagePlayers} tournamentId={tournamentId} />
          </fieldset> : <fieldset disabled={resultsLocked}>
            <KnockoutEditor stageId={currentStage.id} players={stagePlayers} tournamentId={tournamentId} />
          </fieldset>}
      </StageViewport> : <p className="management-empty">当前项目暂无阶段，可点击「添加阶段」创建。</p>}

      {showStageManager && <Modal show centered scrollable onHide={savingOrder || deletingStageId?undefined:()=>setShowStageManager(false)}
        dialogClassName="tournament-builder management-dialog">
        <Modal.Header closeButton={!savingOrder && !deletingStageId}><Modal.Title as="h2">管理阶段</Modal.Title></Modal.Header>
        <Modal.Body>
          <p className="management-hint mb-3">拖动阶段，或用上下箭头调整顺序。</p>
          {resultsLocked && <p className="management-hint">最终成绩已确认，解锁后可调整阶段。</p>}
          <ul className="management-list">
            {visibleStages.map((stage,index)=><li key={stage.id}
              className={`management-row stage-manager-row${draggedStageId===stage.id?' is-dragging':''}`}
              onDragOver={event=>event.preventDefault()}
              onDrop={()=>!resultsLocked && !deletingStageId && handleStageDrop(stage.id)}>
              <span draggable={!resultsLocked && !savingOrder && !deletingStageId}
                className="stage-drag-handle" aria-hidden="true" title="拖动调整阶段顺序"
                onDragStart={event=>{setDraggedStageId(stage.id);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',String(stage.id));}}
                onDragEnd={()=>setDraggedStageId(null)}>⠿</span>
              <div className="management-row-content">
                <h3>{stage.name}</h3>
                <span className="small text-muted">{stage.type==='group'?'小组赛':'淘汰赛'}</span>
              </div>
              <div className="d-flex gap-1">
                <button type="button" className="tb-button management-secondary" aria-label={`上移${stage.name}`}
                  disabled={resultsLocked || savingOrder || !!deletingStageId || index===0} onClick={()=>moveStage(index,-1)}>↑</button>
                <button type="button" className="tb-button management-secondary" aria-label={`下移${stage.name}`}
                  disabled={resultsLocked || savingOrder || !!deletingStageId || index===visibleStages.length-1} onClick={()=>moveStage(index,1)}>↓</button>
                <button type="button" className="tb-button management-delete" disabled={resultsLocked || savingOrder || !!deletingStageId}
                  onClick={()=>deleteStage(stage.id)}>{deletingStageId===stage.id?'删除中…':'删除'}</button>
              </div>
            </li>)}
          </ul>
          {savingOrder && <p className="management-hint" role="status">正在保存顺序…</p>}
        </Modal.Body>
        <Modal.Footer>
          <button type="button" className="tb-button management-secondary" disabled={savingOrder || !!deletingStageId}
            onClick={()=>setShowStageManager(false)}>完成</button>
        </Modal.Footer>
      </Modal>}

    </div>
  );
}

// ==================== 小组赛编辑器 ====================

function GroupEditor({ stageId, players, tournamentId }) {
  const [groups, setGroups] = useState([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [allGroupMembers, setAllGroupMembers] = useState({});
  const [existingMatchCount, setExistingMatchCount] = useState(0);

  const authConfig = {
    headers: {
      Authorization: `Bearer ${localStorage.getItem('token')}`
    }
  };

  const loadAllData = async () => {
    const groupsRes = await axios.get(
      `/api/stages/${stageId}/groups`
    );

    const groupList = groupsRes.data;
    setGroups(groupList);

    const membersMap = {};

    for (const group of groupList) {
      const res = await axios.get(
        `/api/stages/groups/${group.id}/members`
      );

      membersMap[group.id] = res.data;
    }

    setAllGroupMembers(membersMap);
  };

  const [savingGroupOrder,setSavingGroupOrder]=useState(false);
  const moveGroup=async (index,offset)=>{
    const previous=groups.map(group=>group.id);
    const ids=previous.slice();
    [ids[index],ids[index+offset]]=[ids[index+offset],ids[index]];
    setSavingGroupOrder(true);
    try {
      const response=await axios.put(`/api/stages/${stageId}/group-order`,{ids,previous},authConfig);
      if (!response.data?.success) throw new Error('未收到组序保存确认');
      await loadAllData();
    } catch(error) {
      alert(error.response?.data?.error || '组序未保存，请确认后端已更新后重试');
    } finally {setSavingGroupOrder(false);}
  };

  const loadMatchCount = async () => {
    try {
      const res = await axios.get(
        `/api/matches/by-tournament/${tournamentId}`
      );

      const groupMatches = res.data.filter(match =>
        match.group_id &&
        String(match.stage_id) === String(stageId)
      );

      setExistingMatchCount(groupMatches.length);

    } catch (err) {
      console.error('加载对阵数量失败:', err);
    }
  };

  useEffect(() => {
    loadAllData();
    loadMatchCount();
  }, [stageId]);

  const addGroup = async () => {
    if (!newGroupName.trim()) return;

    try {
      await axios.post(
        `/api/stages/${stageId}/groups`,
        { name: newGroupName },
        authConfig
      );

      setNewGroupName('');
      await loadAllData();

    } catch (err) {
      alert(err.response?.data?.error || '添加小组失败');
    }
  };

  const deleteGroup = async groupId => {
    if (!window.confirm('确定删除该小组？')) return;

    try {
      await axios.delete(
        `/api/stages/groups/${groupId}`,
        authConfig
      );

      await loadAllData();
      await loadMatchCount();

    } catch (err) {
      alert(err.response?.data?.error || '删除小组失败');
    }
  };

  const doGenerate = async (showAlert = true) => {
    if (groups.length === 0) {
      if (showAlert) alert('请先添加小组和选手');
      return;
    }

    try {
      let totalCreated = 0;
      let totalSkipped = 0;

      for (const group of groups) {
        const members = allGroupMembers[group.id] || [];

        if (members.length < 2) continue;

        for (let i = 0; i < members.length; i++) {
          for (let j = i + 1; j < members.length; j++) {
            const p1 = members[i];
            const p2 = members[j];

            const allMatches = await axios.get(
              `/api/matches/by-tournament/${tournamentId}`
            );

            const exists = allMatches.data.find(match =>
              String(match.group_id) === String(group.id) &&
              String(match.stage_id) === String(stageId) &&
              (
                (
                  String(match.player1_id) === String(p1.player_id) &&
                  String(match.player2_id) === String(p2.player_id)
                ) ||
                (
                  String(match.player1_id) === String(p2.player_id) &&
                  String(match.player2_id) === String(p1.player_id)
                )
              )
            );

            if (!exists) {
              await axios.post(
                '/api/matches',
                {
                  stage_id: parseInt(stageId),
                  group_id: group.id,
                  round: 'group',
                  position: totalCreated + 1,
                  player1_id: p1.player_id,
                  player2_id: p2.player_id
                },
                authConfig
              );

              totalCreated++;

            } else {
              totalSkipped++;
            }
          }
        }
      }

      if (showAlert) {
        let message = `成功生成 ${totalCreated} 场新对阵`;

        if (totalSkipped > 0) {
          message += `，已跳过 ${totalSkipped} 场已有对阵`;
        }

        alert(message);
      }

      await loadMatchCount();

    } catch (err) {
      alert(
        '生成失败: ' +
        (err.response?.data?.error || err.message)
      );
    }
  };

  const handleRegenerateAll = async () => {
    if (!window.confirm(
      '⚠️ 确定要重新生成所有小组对阵吗？\n\n这将删除该阶段所有小组赛已有对阵及比分数据。'
    )) {
      return;
    }

    try {
      await axios.delete(
        `/api/matches/batch/group-matches/${stageId}`,
        authConfig
      );

      await doGenerate(false);

      alert('已清空并重新生成全部对阵');

      await loadMatchCount();

    } catch (err) {
      alert(
        '重新生成失败: ' +
        (err.response?.data?.error || err.message)
      );
    }
  };

  const handleButtonClick = () => {
    if (existingMatchCount > 0) {
      handleRegenerateAll();
    } else {
      doGenerate();
    }
  };

  return (
    <div>

      <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">

        <div
          className="input-group input-group-sm"
          style={{ maxWidth: 400 }}
        >
          <input
            className="form-control"
            placeholder="小组名"
            value={newGroupName}
            onChange={e => setNewGroupName(e.target.value)}
          />

          <button
            className="btn btn-outline-primary"
            onClick={addGroup}
          >
            添加小组
          </button>
        </div>

        <div className="d-flex align-items-center gap-2">

          <button
            className={`btn btn-sm ${
              existingMatchCount > 0
                ? 'btn-outline-danger'
                : 'btn-success'
            }`}
            onClick={handleButtonClick}
          >
            {existingMatchCount > 0
              ? '重新生成全部'
              : '一键生成对阵'}
          </button>

          <small className="text-muted">
            ({existingMatchCount}场)
          </small>

        </div>

      </div>

      {groups.map((group,index) => (
        <GroupItem
          key={group.id}
          group={group}
          players={players}
          allGroupMembers={allGroupMembers}
          onDelete={() => deleteGroup(group.id)}
          canMoveUp={!savingGroupOrder && index>0}
          canMoveDown={!savingGroupOrder && index<groups.length-1}
          onMove={offset=>moveGroup(index,offset)}
          onMembersChange={async()=>{await loadAllData();await loadMatchCount();}}
        />
      ))}

    </div>
  );
}

// ==================== 单个小组 ====================

function GroupItem({
  group,
  players,
  allGroupMembers,
  onDelete,
  canMoveUp,canMoveDown,onMove,
  onMembersChange
}) {
  const [members, setMembers] = useState([]);
  const [selectedPlayer, setSelectedPlayer] = useState('');

  const authConfig = {
    headers: {
      Authorization: `Bearer ${localStorage.getItem('token')}`
    }
  };

  useEffect(() => {
    setMembers(allGroupMembers[group.id] || []);
  }, [allGroupMembers, group.id]);

  const [editing,setEditing]=useState(false);
  const [saving,setSaving]=useState(false);
  const saveMembers=async ids=>{
    setSaving(true);
    try {
      const response=await axios.put(`/api/stages/groups/${group.id}/members`,
        {ids,previous:members.map(member=>member.player_id)},authConfig);
      if (!response.data?.success) throw new Error('未收到成员保存确认');
      setSelectedPlayer('');
      await onMembersChange();
    } catch(error) {alert(error.response?.data?.error || '成员未保存，请确认后端已更新后重试');}
    finally {setSaving(false);}
  };

  const usedPlayerIds = new Set();

  Object.values(allGroupMembers).forEach(memberList => {
    memberList.forEach(member => {
      usedPlayerIds.add(Number(member.player_id));
    });
  });

  const availablePlayers = players.filter(
    player => !usedPlayerIds.has(Number(player.id))
  );

  return (
    <div className="border rounded p-2 mb-2">

      <div className="d-flex justify-content-between align-items-center mb-2">

        <strong>
          {group.name} ({members.length}人)
        </strong>

        <div className="d-flex flex-wrap gap-1">
          <button type="button" className="btn btn-sm btn-outline-primary" aria-expanded={editing} onClick={()=>setEditing(value=>!value)}>{editing?'完成编辑':'编辑成员'}</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!canMoveUp} onClick={()=>onMove(-1)}>上移组</button>
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!canMoveDown} onClick={()=>onMove(1)}>下移组</button>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={onDelete}>删除小组</button>
        </div>

      </div>

{editing &&       <div className="input-group input-group-sm mb-2">

        <select
          className="form-select"
          value={selectedPlayer}
          onChange={e => setSelectedPlayer(e.target.value)}
        >
          <option value="">选择选手</option>

          {availablePlayers.map(player => (
            <option key={player.id} value={player.id}>
              {playerLabel(player)}
            </option>
          ))}
        </select>

        <button
          className="btn btn-success"
          onClick={()=>saveMembers([...members.map(member=>member.player_id),Number(selectedPlayer)])}
          disabled={!selectedPlayer || saving}
        >
          添加选手
        </button>

      </div>}

      <ul className="list-group list-group-flush">

        {members.map(member => (
          <li
            key={member.player_id}
            className="list-group-item d-flex justify-content-between align-items-center py-1"
          >
            <span className="stage-editor-member-copy">
              <strong>
                {member.player_name}
                {(players.find(player => Number(player.id) === Number(member.player_id))?.seed || member.player_seed)
                  ? <em>种子 {players.find(player => Number(player.id) === Number(member.player_id))?.seed || member.player_seed}</em>
                  : null}
              </strong>
              <small>
                {[
                  players.find(player => Number(player.id) === Number(member.player_id))?.gender,
                  players.find(player => Number(player.id) === Number(member.player_id))?.college,
                  players.find(player => Number(player.id) === Number(member.player_id))?.student_id
                    ? `学号 ${players.find(player => Number(player.id) === Number(member.player_id)).student_id}`
                    : null,
                  players.find(player => Number(player.id) === Number(member.player_id))?.phone
                    ? `电话 ${players.find(player => Number(player.id) === Number(member.player_id)).phone}`
                    : null
                ].filter(Boolean).join(' · ') || '暂无补充资料'}
              </small>
            </span>

            {editing && <button
              className="btn btn-sm btn-outline-danger py-0" disabled={saving}
              onClick={() => saveMembers(members.filter(item=>item.player_id!==member.player_id).map(item=>item.player_id))}
            >
              移除
            </button>}
          </li>
        ))}

        {members.length === 0 && (
          <li className="list-group-item text-muted py-1">
            暂无选手
          </li>
        )}

      </ul>

    </div>
  );
}

// ==================== 淘汰赛编辑器 ====================

function KnockoutEditor({ stageId, players, tournamentId }) {
  const [matches, setMatches] = useState([]);
  const [playerRankInfo, setPlayerRankInfo] = useState({});
  const [roundLabels, setRoundLabels] = useState({});
  const [hasThirdPlace, setHasThirdPlace] = useState(false);
  const [totalRounds, setTotalRounds] = useState(4);

  const authConfig = {
    headers: {
      Authorization: `Bearer ${localStorage.getItem('token')}`
    }
  };

  useEffect(() => {
    loadMatches();
    loadPlayerRankings();
    loadStageConfig();
  }, [stageId, tournamentId]);

  const loadMatches = async () => {
    try {
      const res = await axios.get(
        `/api/matches/by-tournament/${tournamentId}`
      );

      const stageMatches = res.data.filter(
        match => String(match.stage_id) === String(stageId)
      );

      setMatches(stageMatches);

      const mainRounds = [
        ...new Set(
          stageMatches
            .filter(match => match.round !== 'third_place')
            .map(match => Number(match.round))
        )
      ];

      if (mainRounds.length > 0) {
        setTotalRounds(Math.max(...mainRounds));
      }

    } catch (err) {
      console.error('加载淘汰赛对阵失败:', err);
    }
  };

  const loadStageConfig = async () => {
    try {
      const res = await axios.get(`/api/stages/${stageId}`);

      if (
        res.data.rounds_config &&
        Array.isArray(res.data.rounds_config)
      ) {
        const map = {};

        res.data.rounds_config.forEach(round => {
          map[String(round.round)] = round.label;
        });

        setRoundLabels(map);
      }

      setHasThirdPlace(!!res.data.has_third_place);

      if (res.data.total_rounds) {
        setTotalRounds(res.data.total_rounds);
      }

    } catch (err) {
      console.error('加载阶段配置失败:', err);
    }
  };

  const loadPlayerRankings = async () => {
    try {
      const stagesRes = await axios.get(
        `/api/stages/by-tournament/${tournamentId}`
      );

      const groupStages = stagesRes.data.filter(
        stage => stage.type === 'group'
      );

      const info = {};

      for (const stage of groupStages) {
        const groupsRes = await axios.get(
          `/api/stages/${stage.id}/groups`
        );

        for (const group of groupsRes.data) {
          const membersRes = await axios.get(
            `/api/stages/groups/${group.id}/members`
          );

          for (const member of membersRes.data) {
            info[member.player_id] = {
              stageName: stage.name,
              groupName: group.name,
              rank: member.final_rank
            };
          }
        }
      }

      setPlayerRankInfo(info);

    } catch (err) {
      console.error('加载排名信息失败:', err);
    }
  };

  const saveRoundLabel = (round, label) => {
    const newLabels = {
      ...roundLabels,
      [round]: label
    };

    setRoundLabels(newLabels);

    const config = Object.entries(newLabels)
      .filter(([, value]) => value)
      .map(([key, value]) => ({
        round: key,
        label: value
      }));

    axios.put(
      `/api/stages/${stageId}/rounds`,
      { rounds_config: config },
      authConfig
    ).catch(err => {
      console.error('保存轮次名称失败:', err);
    });
  };

  const saveTotalRounds = val => {
    setTotalRounds(val);

    axios.put(
      `/api/stages/${stageId}`,
      { total_rounds: val },
      authConfig
    ).catch(err => {
      console.error('保存总轮数失败:', err);
    });
  };

  const toggleThirdPlace = () => {
    const newVal = !hasThirdPlace;

    setHasThirdPlace(newVal);

    axios.put(
      `/api/stages/${stageId}`,
      { has_third_place: newVal },
      authConfig
    ).catch(err => {
      console.error('切换季军赛失败:', err);
    });
  };

  const getRoundLabel = round => {
    if (round === 'third_place') return '季军赛';

    return roundLabels[String(round)] || `第${round}轮`;
  };

  const formatPlayerLabel = player => {
    if (!player) return '';

    const labelParts = [playerLabel(player)];
    let label = labelParts.join(' · ');

    const info = playerRankInfo[player.id];

    if (info) {
      label += ` ${info.stageName}-${info.groupName}`;

      if (info.rank) {
        label += ` No.${info.rank}`;
      }
    }

    return label;
  };

  // 添加比赛
  const addMatch = async (round, position) => {
    try {
      await axios.post(
        '/api/matches',
        {
          stage_id: parseInt(stageId),
          round: String(round),
          position,
          player1_id: null,
          player2_id: null
        },
        authConfig
      );

      await loadMatches();

    } catch (err) {
      alert(err.response?.data?.error || '添加失败');
    }
  };

  // 更新比赛选手
  const updateMatchPlayers = async (
    matchId,
    player1Id,
    player2Id
  ) => {
    try {
      await axios.put(
        `/api/matches/${matchId}/players`,
        {
          player1_id: player1Id || null,
          player2_id: player2Id || null
        },
        authConfig
      );

      await loadMatches();

    } catch (err) {
      alert(err.response?.data?.error || '更新失败');
    }
  };

  // 删除比赛
  const deleteMatch = async matchId => {
    if (!window.confirm('确定删除该比赛？')) return;

    try {
      await axios.delete(
        `/api/matches/${matchId}`,
        authConfig
      );

      await loadMatches();

    } catch (err) {
      alert(err.response?.data?.error || '删除失败');
    }
  };

  // 初始化淘汰赛对阵表
  const initBracket = async () => {
    if (!window.confirm(
      `将自动生成 ${totalRounds} 轮共 ${Math.pow(2, totalRounds)} 个签位的淘汰赛对阵表，确定？`
    )) {
      return;
    }

    try {
      // 删除该阶段现有对阵
      const allMatches = await axios.get(
        `/api/matches/by-tournament/${tournamentId}`
      );

      const stageMatchIds = allMatches.data
        .filter(match => String(match.stage_id) === String(stageId))
        .map(match => match.id);

      for (const matchId of stageMatchIds) {
        await axios.delete(
          `/api/matches/${matchId}`,
          authConfig
        );
      }

      // 生成对阵
      for (let round = 1; round <= totalRounds; round++) {
        const matchCount = Math.pow(
          2,
          totalRounds - round
        );

        for (let position = 1; position <= matchCount; position++) {
          await axios.post(
            '/api/matches',
            {
              stage_id: parseInt(stageId),
              round: String(round),
              position,
              player1_id: null,
              player2_id: null
            },
            authConfig
          );
        }
      }

      await loadMatches();

      alert('对阵表初始化完成');

    } catch (err) {
      alert(
        '初始化失败: ' +
        (err.response?.data?.error || err.message)
      );
    }
  };

  const mainMatches = matches.filter(
    match => match.round !== 'third_place'
  );

  const thirdPlaceMatch = matches.find(
    match => match.round === 'third_place'
  );

  const mainRounds = [
    ...new Set(
      mainMatches.map(match => Number(match.round))
    )
  ].sort((a, b) => a - b);

  return (
    <div>

      {/* 配置区 */}

      <div className="mb-3 p-2 bg-light rounded">

        <div className="row g-2 align-items-end">

          <div className="col-auto">
            <label className="form-label small mb-0">
              签位数
            </label>

            <div className="d-flex align-items-center">

              <select
                className="form-select form-select-sm"
                value={Math.pow(2, totalRounds)}
                onChange={e => {
                  const slots = parseInt(e.target.value);
                  const rounds = Math.round(Math.log2(slots));
                  saveTotalRounds(rounds);
                }}
                style={{ width: 100 }}
              >
                <option value={4}>4签</option>
                <option value={8}>8签</option>
                <option value={16}>16签</option>
                <option value={32}>32签</option>
                <option value={64}>64签</option>
                <option value={128}>128签</option>
              </select>

              <span className="small text-muted ms-1">
                = {totalRounds}轮
              </span>

            </div>
          </div>

          <div className="col-auto">
            <button
              className="btn btn-sm btn-warning"
              onClick={initBracket}
            >
              初始化对阵表
            </button>
          </div>

          <div className="col-auto">
            <div className="form-check form-switch mb-0">

              <input
                className="form-check-input"
                type="checkbox"
                checked={hasThirdPlace}
                onChange={toggleThirdPlace}
                style={{
                  backgroundColor: hasThirdPlace
                    ? '#7B1FA2'
                    : undefined,
                  borderColor: hasThirdPlace
                    ? '#7B1FA2'
                    : undefined
                }}
              />

              <label className="form-check-label small">
                季军赛
              </label>

            </div>
          </div>

        </div>

        {/* 轮次命名 */}

        {mainRounds.length > 0 && (
          <div className="d-flex flex-wrap gap-2 mt-2">

            <span className="small text-muted align-self-center">
              轮次命名：
            </span>

            {mainRounds.map(round => (
              <div
                key={round}
                className="input-group input-group-sm"
                style={{ width: 160 }}
              >
                <span className="input-group-text">
                  第{round}轮
                </span>

                <input
                  className="form-control"
                  value={roundLabels[String(round)] || ''}
                  placeholder="如 1/8决赛"
                  onChange={e =>
                    saveRoundLabel(String(round), e.target.value)
                  }
                />
              </div>
            ))}

          </div>
        )}

      </div>

      {/* 各轮对阵编辑 */}

      {mainRounds.map(round => (
        <div key={round} className="mb-3">

          <h6>
            {getRoundLabel(round)}
            {' '}
            ({mainMatches.filter(
              match => Number(match.round) === round
            ).length}场)
          </h6>

          <table className="table table-sm">

            <thead>
              <tr>
                <th style={{ width: 50 }}>#</th>
                <th>选手A</th>
                <th>选手B</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>

            <tbody>

              {mainMatches
                .filter(match => Number(match.round) === round)
                .sort((a, b) => a.position - b.position)
                .map(match => (
                  <tr key={match.id}>

                    <td>{match.position}</td>

                    <td>
                      <select
                        className="form-select form-select-sm"
                        value={match.player1_id || ''}
                        onChange={e =>
                          updateMatchPlayers(
                            match.id,
                            e.target.value || null,
                            match.player2_id
                          )
                        }
                      >
                        <option value="">-- 待定 --</option>

                        {players.map(player => (
                          <option
                            key={player.id}
                            value={player.id}
                          >
                            {formatPlayerLabel(player)}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td>
                      <select
                        className="form-select form-select-sm"
                        value={match.player2_id || ''}
                        onChange={e =>
                          updateMatchPlayers(
                            match.id,
                            match.player1_id,
                            e.target.value || null
                          )
                        }
                      >
                        <option value="">-- 待定 --</option>

                        {players
                          .filter(player =>
                            player.id !== match.player1_id
                          )
                          .map(player => (
                            <option
                              key={player.id}
                              value={player.id}
                            >
                              {formatPlayerLabel(player)}
                            </option>
                          ))}
                      </select>
                    </td>

                    <td className="align-middle">
                      {match.status === 'finished'
                        ? '已结束'
                        : match.status === 'scheduled'
                          ? '未开始'
                          : match.status}
                    </td>

                    <td>
                      <button
                        className="btn btn-sm btn-danger"
                        onClick={() => deleteMatch(match.id)}
                      >
                        删除
                      </button>
                    </td>

                  </tr>
                ))}

            </tbody>

          </table>

        </div>
      ))}

      {/* 季军赛 */}

      {hasThirdPlace && (
        <div className="mb-3">

          <h6>🥉 季军赛</h6>

          {thirdPlaceMatch ? (

            <table className="table table-sm">

              <thead>
                <tr>
                  <th>选手A</th>
                  <th>选手B</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>

              <tbody>

                <tr>

                  <td>
                    <select
                      className="form-select form-select-sm"
                      value={thirdPlaceMatch.player1_id || ''}
                      onChange={e =>
                        updateMatchPlayers(
                          thirdPlaceMatch.id,
                          e.target.value || null,
                          thirdPlaceMatch.player2_id
                        )
                      }
                    >
                      <option value="">-- 待定 --</option>

                      {players.map(player => (
                        <option
                          key={player.id}
                          value={player.id}
                        >
                          {formatPlayerLabel(player)}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td>
                    <select
                      className="form-select form-select-sm"
                      value={thirdPlaceMatch.player2_id || ''}
                      onChange={e =>
                        updateMatchPlayers(
                          thirdPlaceMatch.id,
                          thirdPlaceMatch.player1_id,
                          e.target.value || null
                        )
                      }
                    >
                      <option value="">-- 待定 --</option>

                      {players
                        .filter(player =>
                          player.id !== thirdPlaceMatch.player1_id
                        )
                        .map(player => (
                          <option
                            key={player.id}
                            value={player.id}
                          >
                            {formatPlayerLabel(player)}
                          </option>
                        ))}
                    </select>
                  </td>

                  <td>
                    {thirdPlaceMatch.status === 'finished'
                      ? '✅ 已结束'
                      : '未开始'}
                  </td>

                  <td>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => deleteMatch(thirdPlaceMatch.id)}
                    >
                      删除
                    </button>
                  </td>

                </tr>

              </tbody>

            </table>

          ) : (

            <button
              className="btn btn-sm btn-outline-warning"
              onClick={async () => {
                try {
                  await axios.post(
                    '/api/matches',
                    {
                      stage_id: parseInt(stageId),
                      round: 'third_place',
                      position: 1,
                      player1_id: null,
                      player2_id: null
                    },
                    authConfig
                  );

                  await loadMatches();

                } catch (err) {
                  alert(err.response?.data?.error || '添加季军赛失败');
                }
              }}
            >
              添加季军赛
            </button>

          )}

        </div>
      )}

    </div>
  );
}
