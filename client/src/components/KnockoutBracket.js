import {MatchResult} from './MatchPresentation';
import React, { useEffect, useState } from 'react';
import axios from 'axios';
import ScoreModal from './ScoreModal';

export default function KnockoutBracket({ stageId, matches, user, onUpdate, tournamentConfig }) {
  const [showModal, setShowModal] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState(null);
  const [roundLabels, setRoundLabels] = useState({});
  const [hasThirdPlace, setHasThirdPlace] = useState(false);

  useEffect(() => {
    axios.get(`/api/stages/${stageId}`).then(res => {
      if (res.data.rounds_config) {
        const map = {};
        res.data.rounds_config.forEach(r => { map[r.round] = r.label; });
        setRoundLabels(map);
      }
      setHasThirdPlace(!!res.data.has_third_place);
    }).catch(err => console.error('加载阶段配置失败:', err));
  }, [stageId]);

  const getRoundLabel = (round) => {
    if (round === 'third_place') return '季军赛';
    return roundLabels[String(round)] || `第${round}轮`;
  };

  const mainMatches = matches.filter(m => m.round !== 'third_place');
  const thirdPlaceMatch = matches.find(m => m.round === 'third_place');
  const rounds = [...new Set(mainMatches.map(m => m.round))].sort((a, b) => Number(a) - Number(b));

  const handleSelectMatch = (match) => {
    setSelectedMatch(match);
    setShowModal(true);
  };

  return (
    <div>
      {rounds.map(round=> <section key={round} className="mb-3">
        <h5>{getRoundLabel(round)}</h5>
        <div className="whu-result-grid">
          {mainMatches.filter(match=>match.round===round).sort((a,b)=>a.position-b.position)
            .map(match=><MatchResult key={match.id} match={match} onSelect={handleSelectMatch} />)}
        </div>
      </section>)}
      {hasThirdPlace && thirdPlaceMatch && <section className="mb-3">
        <h5>季军赛</h5>
        <div className="whu-result-grid"><MatchResult match={thirdPlaceMatch} onSelect={handleSelectMatch} /></div>
      </section>}
      {selectedMatch && (
        <ScoreModal readOnly={!user || !selectedMatch.player1_id || !selectedMatch.player2_id} match={selectedMatch} tournamentConfig={tournamentConfig} show={showModal}
          onHide={() => setShowModal(false)} onSaved={() => { setShowModal(false); onUpdate(); }} user={user} />
      )}
    </div>
  );
}