import {GroupMatrix, GroupNavigation, useGroupView} from './MatchPresentation';
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import ScoreModal from './ScoreModal';

export default function GroupStandings({ stageId, matches, user, onUpdate, tournamentConfig }) {
  const [groups, setGroups] = useState([]);
  const groupView=useGroupView(stageId,groups);
  const [groupMembers, setGroupMembers] = useState({});
  const [rankings, setRankings] = useState({});
  const [showModal, setShowModal] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState(null);
  const [gamesPerSet, setGamesPerSet] = useState(6);
  const [stageBestOfSets, setStageBestOfSets] = useState(null);

  useEffect(() => {
    axios.get(`/api/stages/${stageId}`).then(res => {
      setGamesPerSet(res.data.games_per_set || 6);
      setStageBestOfSets(res.data.scoring_config?.bestOfSets || null);
    });
    axios.get(`/api/stages/${stageId}/groups`).then(res => {
      setGroups(res.data);
      res.data.forEach(group => {
        axios.get(`/api/stages/groups/${group.id}/members`).then(r => {
          const members = r.data;
          setGroupMembers(prev => ({ ...prev, [group.id]: members }));
          const sorted = [...members].sort((a, b) => {
            if (a.final_rank && b.final_rank) return a.final_rank - b.final_rank;
            if (a.final_rank) return -1;
            if (b.final_rank) return 1;
            return 0;
          });
          const initRank = sorted.map((m, idx) => ({
            player_id: m.player_id,
            rank: m.final_rank || (idx + 1)
          }));
          setRankings(prev => ({ ...prev, [group.id]: initRank }));
        });
      });
    });
  }, [stageId]);

  const calcPlayerStats = (playerId, groupId, bestOfSets) => {
    const playerMatches = matches.filter(m =>
      m.group_id === groupId &&
      (m.player1_id === playerId || m.player2_id === playerId) &&
      m.status === 'finished' && m.score_detail
    );
    let winSets = 0, lostSets = 0, winGames = 0, lostGames = 0;
    let winMatches = 0, lostMatches = 0;

    playerMatches.forEach(m => {
      try {
        const detail = JSON.parse(m.score_detail);
        // ✅ 跳过 sets 为空的无效记录
        if (!detail.walkover && (!detail.sets || detail.sets.length === 0)) return;
        const isPlayer1 = m.player1_id === playerId;

        let iWin;
        if (detail.walkover) {
          const winnerWalkover = detail.winnerWalkover;
          iWin = (winnerWalkover === 1 && isPlayer1) || (winnerWalkover === 2 && !isPlayer1);
        } else {
          iWin = m.winner_id === playerId;
        }

        if (iWin) winMatches++;
        else lostMatches++;

        if (detail.walkover) {
          if (detail.walkoverType === 'ret') {
            const setsToWin = Math.ceil(bestOfSets / 2);
            if (iWin) winSets += setsToWin;
            else lostSets += setsToWin;
            return;
          } else {
            if (iWin) {
              winSets += 1;
              winGames += gamesPerSet;
            } else {
              lostSets += 1;
              lostGames += gamesPerSet;
            }
            return;
          }
        }

        if (detail.sets) {
          detail.sets.forEach(set => {
            const rawG1 = String(set[0]).replace(/\(.*\)/, '');
            const rawG2 = String(set[1]).replace(/\(.*\)/, '');
            const g1 = parseInt(rawG1) || 0;
            const g2 = parseInt(rawG2) || 0;
            if (isNaN(g1) || isNaN(g2)) return;
            const myGames = isPlayer1 ? g1 : g2;
            const oppGames = isPlayer1 ? g2 : g1;
            winGames += myGames;
            lostGames += oppGames;
            if (myGames > oppGames) winSets++;
            else lostSets++;
          });
        }
      } catch(e) {}
    });

    const totalSets = winSets + lostSets;
    const totalGames = winGames + lostGames;
    return {
      winMatches, lostMatches,
      winSets, lostSets,
      setWinRate: totalSets > 0 ? ((winSets / totalSets) * 100).toFixed(1) + '%' : '-',
      winGames, lostGames,
      gameWinRate: totalGames > 0 ? ((winGames / totalGames) * 100).toFixed(1) + '%' : '-'
    };
  };

  const moveRank = (groupId, playerId, direction) => {
    const current = [...(rankings[groupId] || [])];
    const index = current.findIndex(r => r.player_id === playerId);
    if (index === -1) return;
    if (direction === 'up' && index > 0) {
      [current[index-1], current[index]] = [current[index], current[index-1]];
    } else if (direction === 'down' && index < current.length - 1) {
      [current[index], current[index+1]] = [current[index+1], current[index]];
    } else return;
    const updated = current.map((r, i) => ({ ...r, rank: i + 1 }));
    setRankings({ ...rankings, [groupId]: updated });
    axios.put(`/api/stages/groups/${groupId}/rank`, { rankings: updated }, {
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    }).catch(err => console.error(err));
  };

  const handleMatchClick = (match) => {
    if (!match.id) return;
    setSelectedMatch(match);
    setShowModal(true);
  };

  const getGroupMatches = (groupId) => matches.filter(m => m.group_id === groupId);

  return (
    <div>
      <GroupNavigation groups={groups} {...groupView} />
      {groups.filter(group=>group.id===groupView.group?.id).map(group => {
        const groupMatches = getGroupMatches(group.id);
        return (
          <div key={group.id} className="card mb-4 border-0 shadow-sm" style={{ borderRadius: 16 }}>
            <div className="card-header bg-white border-0 pt-3 pb-2">
              <h6 className="fw-bold mb-0" style={{ color: '#333', fontSize: '1.2rem'}}>{group.name}</h6>
              {groupView.view==='matches' && groupMatches.length === 0 && (
                <small className="text-muted">请先在管理后台生成对阵</small>
              )}
            </div>

            {groupView.view==='matches' ? <div className="px-3 pb-3">
              <GroupMatrix members={(groupMembers[group.id] || []).map(member=>({id:member.player_id,name:member.player_name,seed:member.player_seed}))}
                matches={groupMatches} onSelect={handleMatchClick} />
            </div> : (
            <div className="card-footer bg-white border-0 px-3 pb-3">
              <h6 className="fw-bold mb-2" style={{ color: '#333', fontSize: '1.2rem'}}>当前排名</h6>
              <div className="table-responsive whu-ranking-scroll" tabIndex={0} role="region" aria-label="小组排名">
                <table className="whu-ranking-table align-middle">
                  <thead style={{ fontSize: 'var(--whu-text-label)' }}>
                    <tr>
                      <th className="text-center text-nowrap">#</th>
                      <th className="text-nowrap">选手</th>
                      <th className="text-center text-nowrap">胜负场</th>
                      <th className="text-center text-nowrap">胜负盘</th>
                      <th className="text-center text-nowrap">胜盘率</th>
                      <th className="text-center text-nowrap">胜负局</th>
                      <th className="text-center text-nowrap">胜局率</th>
                      {user && <th className="text-center text-nowrap">调整</th>}
                    </tr>
                  </thead>
                  <tbody style={{ fontSize: 'var(--whu-text-body)' }}>
                    {[...(groupMembers[group.id] || [])]
                      .sort((a, b) => {
                        const ra = rankings[group.id]?.find(r => r.player_id === a.player_id)?.rank || 999;
                        const rb = rankings[group.id]?.find(r => r.player_id === b.player_id)?.rank || 999;
                        return ra - rb;
                      })
                      .map(member => {
                        const currentRank = rankings[group.id]?.find(r => r.player_id === member.player_id)?.rank || '-';
                        const stats = calcPlayerStats(member.player_id, group.id, stageBestOfSets || tournamentConfig?.bestOfSets || 3);
                        return (
                          <tr key={member.player_id}>
                            <td className="text-center fw-bold text-nowrap" style={{ color: '#7B1FA2' }}>{currentRank}</td>
                            <td className="text-nowrap"><span className="whu-cell-name" title={member.player_name}>{member.player_name}</span>{member.player_seed ? `[${member.player_seed}]` : ''}</td>
                            <td className="text-center text-nowrap">{stats.winMatches}-{stats.lostMatches}</td>
                            <td className="text-center text-nowrap">{stats.winSets}-{stats.lostSets}</td>
                            <td className="text-center text-nowrap">{stats.setWinRate}</td>
                            <td className="text-center text-nowrap">{stats.winGames}-{stats.lostGames}</td>
                            <td className="text-center text-nowrap">{stats.gameWinRate}</td>
                            {user && (
                              <td className="text-center text-nowrap">
                                <button className="btn btn-sm btn-outline-secondary me-1 py-0 px-1" onClick={() => moveRank(group.id, member.player_id, 'up')}>↑</button>
                                <button className="btn btn-sm btn-outline-secondary py-0 px-1" onClick={() => moveRank(group.id, member.player_id, 'down')}>↓</button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
            )}
          </div>
        );
      })}

      {selectedMatch && (
        <ScoreModal
          readOnly={!user}
          match={selectedMatch}
          tournamentConfig={tournamentConfig}
          show={showModal}
          onHide={() => setShowModal(false)}
          onSaved={() => { setShowModal(false); onUpdate(); }}
          user={user}
        />
      )}
    </div>
  );
}