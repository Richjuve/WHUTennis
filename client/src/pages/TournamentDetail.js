import {TournamentStatistics} from '../components/TennisStatistics';
import ScheduleBoard from '../components/ScheduleBoard';
import EntryDraw from '../components/EntryDraw';
import './TournamentDetail.css';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { Tab, Tabs } from 'react-bootstrap';

import KnockoutBracket from '../components/KnockoutBracket';
import GroupStandings from '../components/GroupStandings';
import { useAuth } from '../context/AuthContext';

const eventTypeMeta = {
  mens_singles: { label: '男子单打', icon: '🎾' },
  womens_singles: { label: '女子单打', icon: '🎾' },
  open_doubles: { label: '男女不限双打', icon: '👥' },
  team: { label: '院系团体赛', icon: '🏆' },
  custom: { label: '自定义项目', icon: '🎾' },
};

const getEventTypeName = (event) => {
  return eventTypeMeta[event.event_type]?.label || '赛事项目';
};

const getTournamentTypeName = (type) => {
  if (type === 'freshman') return '迎新赛';
  if (type === 'championship') return '校赛';
  return '校园赛事';
};

export default function TournamentDetail() {
  const { id } = useParams();
  const { user } = useAuth();

  const [tournament, setTournament] = useState(null);
  const [events, setEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(null);

  const [stages, setStages] = useState([]);
  const [matches, setMatches] = useState([]);
  const [eventView,setEventView]=useState('draw');

  const [loading, setLoading] = useState(true);
  const [stageLoading, setStageLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [stageError, setStageError] = useState('');

  const [notFound, setNotFound] = useState(false);

  const [activeTab, setActiveTab] = useState('');

  // 防止快速切换项目时，旧请求覆盖新项目的数据
  const requestSequence = useRef(0);

  const authHeaders = () => {
    const token = localStorage.getItem('token');

    return token
      ? { Authorization: `Bearer ${token}` }
      : {};
  };

  // 获取指定项目的比赛阶段
  const loadEventStages = async (eventId) => {
    const currentRequest = ++requestSequence.current;

    setStageLoading(true);
    setStageError('');
    setStages([]);
    setActiveTab('');

    try {
      const res = await axios.get(
        `/api/stages/by-event/${eventId}`
      );

      if (currentRequest !== requestSequence.current) return;

      const stageRows = Array.isArray(res.data)
        ? res.data
        : [];

      setStages(stageRows);

    } catch (err) {
      if (currentRequest !== requestSequence.current) return;

      console.error('加载赛事项目阶段失败:', err);

      setStages([]);
      setStageError(
        err.response?.data?.error ||
        '无法加载该项目的比赛阶段，请检查服务器连接。'
      );

    } finally {
      if (currentRequest === requestSequence.current) {
        setStageLoading(false);
      }
    }
  };

  // 加载赛事数据
  const load = async () => {
    setLoading(true);
    setLoadError('');
    setNotFound(false);

    try {
      const headers = authHeaders();

      // 先加载赛事基本信息
      const tournamentRes = await axios.get(
        `/api/tournaments/${id}`,
        { headers }
      );

      const tournamentData = tournamentRes.data;
      setTournament(tournamentData);

      // 同时加载项目、比赛和选手
      const [eventResult, matchResult] =
        await Promise.allSettled([
          axios.get(`/api/events/by-tournament/${id}`),
          axios.get(`/api/matches/by-tournament/${id}`),
        ]);

      // 比赛
      if (matchResult.status === 'fulfilled') {
        setMatches(
          Array.isArray(matchResult.value.data)
            ? matchResult.value.data
            : []
        );
      } else {
        setMatches([]);
        console.error('加载比赛失败:', matchResult.reason);
      }

      // 赛事项目
      if (eventResult.status === 'fulfilled') {
        const eventRows = Array.isArray(eventResult.value.data)
          ? eventResult.value.data
          : [];

        setEvents(eventRows);

        if (eventRows.length > 0) {
          const firstEvent = eventRows[0];

          setSelectedEventId(firstEvent.id);

          await loadEventStages(firstEvent.id);

        } else {
          // 兼容没有创建 Event 的旧赛事
          setSelectedEventId(null);
          setStageLoading(true);

          try {
            const stageRes = await axios.get(
              `/api/stages/by-tournament/${id}`
            );

            const stageRows = Array.isArray(stageRes.data)
              ? stageRes.data
              : [];

            setStages(stageRows);

          } catch (err) {
            setStages([]);
            setStageError('无法加载比赛阶段，请检查服务器连接。');

          } finally {
            setStageLoading(false);
          }
        }

      } else {
        // 赛事项目接口不可用时，保留旧赛事阶段展示方式
        console.error('加载赛事项目失败:', eventResult.reason);

        setEvents([]);
        setSelectedEventId(null);

        try {
          const stageRes = await axios.get(
            `/api/stages/by-tournament/${id}`
          );

          setStages(
            Array.isArray(stageRes.data)
              ? stageRes.data
              : []
          );

        } catch (err) {
          setStages([]);
          setStageError('无法加载比赛阶段，请检查服务器连接。');
        }
      }

    } catch (err) {
      console.error('加载赛事详情失败:', err);

      if (err.response?.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(
          err.response?.data?.error ||
          '赛事加载失败，请检查网络或服务器。'
        );
      }

    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();

    return () => {
      requestSequence.current += 1;
    };
  }, [id]);

  // 点击赛事项目
  const selectEvent = async (eventId) => {
    if (eventId === selectedEventId) return;

    setSelectedEventId(eventId);

    await loadEventStages(eventId);
  };

  // 赛事阶段标签
  const stageTabs = useMemo(() => {
    return stages.filter(stage =>
      stage.type === 'group' ||
      stage.type === 'knockout'
    );
  }, [stages]);

  // 阶段变化后，自动选择第一个可用阶段
  useEffect(() => {
    if (stageTabs.length > 0) {
      setActiveTab(`stage-${stageTabs[0].id}`);
    } else {
      setActiveTab('no-stages');
    }
  }, [stages, user]);

  if (notFound) {
    return (
      <div className="container mt-4">
        <div className="alert alert-warning text-center">
          比赛不存在或未公开
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="text-center mt-5">
        <div
          className="spinner-border"
          style={{ color: '#7B1FA2' }}
          role="status"
        />
        <div className="text-muted mt-3">
          正在加载赛事...
        </div>
      </div>
    );
  }

  if (loadError || !tournament) {
    return (
      <div className="container mt-4">
        <div className="alert alert-warning text-center">
          {loadError || '赛事信息不存在'}
          <div>
            <button
              className="btn btn-sm btn-outline-secondary mt-3"
              onClick={load}
            >
              重新加载
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container-fluid px-3 px-md-4 pb-5">

      {/* =========================
          赛事标题
      ========================= */}

      <div className="whu-detail-header mb-4">

        <div
          className="text-uppercase small fw-bold mb-2"
          style={{
            color: '#8B5AA7',
            letterSpacing: '0.08em'
          }}
        >
          {tournament.season_year || '校园赛事'}
          {' · '}
          {getTournamentTypeName(tournament.tournament_type)}
        </div>

        <h3
          className="fw-bold mb-2"
          style={{ color: '#32134D' }}
        >
          {tournament.name}
        </h3>

        <div
          className="text-muted small"
        >
          WHU TENNIS · TOURNAMENT CENTER
        </div>

      </div>

      <div className="tennis-stat-segments tennis-event-views mb-4" aria-label="赛事视图">
        <button type="button" aria-pressed={eventView==='draw'} onClick={()=>setEventView('draw')}>对阵与赛果</button>
        <button type="button" aria-pressed={eventView==='schedule'} onClick={()=>setEventView('schedule')}>赛程与场地</button>
        <button type="button" aria-pressed={eventView==='data'} onClick={()=>setEventView('data')}>赛事数据</button>
      </div>
      {eventView==='data' ? <TournamentStatistics key={id} tournamentId={id} /> : eventView==='schedule' ? <ScheduleBoard key={id} tournamentId={id} /> : <>
      {/* =========================
          赛事项目选择
      ========================= */}

      {events.length > 0 && (
        <section className="mb-4">

          <div className="d-flex justify-content-between align-items-center mb-3">

            <div>
              <div
                className="small fw-bold"
                style={{
                  color: '#9A65B9',
                  letterSpacing: '0.1em'
                }}
              >
                EVENT CATEGORIES
              </div>

              <h5
                className="fw-bold mb-0 mt-1"
                style={{ color: '#32134D' }}
              >
                赛事项目
              </h5>
            </div>

            <span className="text-muted small">
              共 {events.length} 个项目
            </span>

          </div>

          <div className="whu-event-selector">

            {events.map(event => {
              const selected = selectedEventId === event.id;
              const meta = eventTypeMeta[event.event_type] || {
                icon: '🎾',
                label: '赛事项目'
              };

              return (
                <button
                  key={event.id}
                  type="button"
                  className={`whu-event-option ${selected ? 'active' : ''}`}
                  onClick={() => selectEvent(event.id)}
                  aria-pressed={selected}
                >

                  <span className="whu-event-option-icon">
                    {meta.icon}
                  </span>

                  <span className="whu-event-option-content">

                    <strong>{event.name}</strong>

                    <small>{meta.label}</small>

                  </span>

                  {selected && (
                    <span className="whu-event-selected-mark">
                      ✓
                    </span>
                  )}

                </button>
              );
            })}

          </div>

        </section>
      )}

      {/* =========================
          比赛阶段
      ========================= */}

      <section>

        <div className="d-flex justify-content-between align-items-center mb-3">

          <div>
            <div
              className="small fw-bold"
              style={{
                color: '#9A65B9',
                letterSpacing: '0.1em'
              }}
            >
              MATCH CENTER
            </div>

            <h5
              className="fw-bold mb-0 mt-1"
              style={{ color: '#32134D' }}
            >
              {events.length > 0
                ? events.find(e => e.id === selectedEventId)?.name || '比赛阶段'
                : '比赛阶段'}
            </h5>
          </div>

          {stageTabs.length > 0 && (
            <span className="text-muted small">
              {stageTabs.length} 个阶段
            </span>
          )}

        </div>

        {stageLoading ? (

          <div className="text-center py-5">
            <div
              className="spinner-border spinner-border-sm"
              style={{ color: '#7B1FA2' }}
              role="status"
            />
            <div className="text-muted small mt-2">
              正在切换赛事项目...
            </div>
          </div>

        ) : stageError ? (

          <div className="alert alert-warning">
            {stageError}
            <button
              className="btn btn-sm btn-outline-secondary ms-3"
              onClick={() => {
                if (selectedEventId) {
                  loadEventStages(selectedEventId);
                } else {
                  load();
                }
              }}
            >
              重试
            </button>
          </div>

        ) : (

          <>
            {tournament ? (

              <Tabs
                activeKey={activeTab}
                onSelect={key => setActiveTab(key || '')}
                className="whu-detail-stage-tabs mb-3"
              >

                {stageTabs.map(stage => (

                  <Tab
                    key={stage.id}
                    eventKey={`stage-${stage.id}`}
                    title={
                      stage.type === 'group'
                        ? `📊 ${stage.name || '小组赛'}`
                        : `🏆 ${stage.name || '淘汰赛'}`
                    }
                  >

                    <div className="pt-3">

                      {!!events.find(event=>event.id===selectedEventId)?.results_locked &&
                        <p className="tb-count-chip d-inline-block">最终成绩已确认</p>}
                      {stage.draw_version ? <EntryDraw stage={stage} stages={stages} user={user} /> : stage.type === 'group' ? (

                        <GroupStandings
                          stageId={stage.id}
                          matches={matches.filter(
                            match => Number(match.stage_id) === Number(stage.id)
                          )}
                          tournamentConfig={tournament.scoring_config}
                        />

                      ) : (

                        <KnockoutBracket
                          stageId={stage.id}
                          matches={matches.filter(
                            match => Number(match.stage_id) === Number(stage.id)
                          )}
                          tournamentConfig={tournament.scoring_config}
                        />

                      )}

                    </div>

                  </Tab>

                ))}

                {stageTabs.length === 0 && (
                  <Tab eventKey="no-stages" title="📋 比赛阶段">
                    <div className="whu-detail-empty mt-3">
                      <div className="whu-detail-empty-icon">🎾</div>
                      <h6>该项目暂未编排比赛阶段</h6>
                      <p>管理员可以在后台为该项目添加比赛阶段。</p>
                    </div>
                  </Tab>
                )}

              </Tabs>

            ) : (

              <div className="whu-detail-empty">

                <div className="whu-detail-empty-icon">
                  🎾
                </div>

                <h6>该赛事项目暂未编排比赛阶段</h6>

                <p>
                  管理员可以在后台为该项目添加小组赛、淘汰赛或其他比赛阶段。
                </p>



              </div>

            )}

            {/* 没有赛事项目的旧赛事兼容 */}

            {events.length === 0 && stageTabs.length === 0 && (
              <div className="whu-detail-empty">
                <div className="whu-detail-empty-icon">
                  🎾
                </div>
                <h6>暂无比赛阶段</h6>
                <p>这场赛事目前还没有编排小组赛或淘汰赛。</p>
              </div>
            )}

          </>
        )}

      </section>
      </>}

    </div>
  );
}
