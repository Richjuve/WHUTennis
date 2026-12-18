import {seededName} from './playerLabel';
import React, { useState, useEffect } from 'react';
import { Modal, Button, Form } from 'react-bootstrap';
import axios from 'axios';
import MatchDetails from './MatchDetails';
import {checkScore} from './scoreEntryRules';
import './ScoreModal.css';

export default function ScoreModal({ match, tournamentConfig, show, onHide, onSaved, user, saveResult, readOnly = false, allowClear = true, startEditing = false, internal = false }) {
  const scoringConfig = (() => {
    try {
      if (match?.scoring_config_snapshot) return JSON.parse(match.scoring_config_snapshot);
      if (match?.effective_scoring_config) return match.effective_scoring_config;
      return tournamentConfig || {};
    } catch (e) { return tournamentConfig || {}; }
  })();
  const isMatchTiebreak = scoringConfig.format === 'match_tiebreak';
  const bestOfSets = isMatchTiebreak ? 1 : (scoringConfig.bestOfSets || tournamentConfig?.bestOfSets || 3);
  const [sets, setSets] = useState(Array.from({ length: bestOfSets }, () => ['', '']));
  const [walkover, setWalkover] = useState(false);
  const [walkoverType, setWalkoverType] = useState('wo');
  const [winnerWalkover, setWinnerWalkover] = useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const [info,setInfo]=useState(null);
  const [court, setCourt] = useState('');
  const [referee, setReferee] = useState('');
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState(false);
  const [hasExistingScore, setHasExistingScore] = useState(false);
  const [detailMatchId,setDetailMatchId] = useState(match?.id);

  useEffect(() => {
    if (show && match) {
      setDetailMatchId(match.id);setError('');setWinnerWalkover(null);
      const emptySets = Array.from({ length: bestOfSets }, () => ['', '']);
      let validScore = false;

      if (match.score_detail) {
        try {
          const detail = JSON.parse(match.score_detail);

          if (detail.walkover) {
            // W/O 或 RET
            setWalkover(true);
            setWalkoverType(detail.walkoverType || 'wo');
            setWinnerWalkover(detail.winnerWalkover || null);
            if (detail.walkoverType === 'ret' && detail.sets && detail.sets.length > 0) {
              const loadedSets = emptySets.map((_, i) =>
                detail.sets[i] ? [detail.sets[i][0] ?? '', detail.sets[i][1] ?? ''] : ['', '']
              );
              setSets(loadedSets);
            } else {
              setSets(emptySets);
            }
            validScore = true;
          } else if (detail.format === 'match_tiebreak' && detail.score) {
            setSets([[String(detail.score[0] ?? ''), String(detail.score[1] ?? '')]]);
            setWalkover(false);
            validScore = true;
          } else if (detail.sets && detail.sets.length > 0) {
            // 正常比赛有比分
            const loadedSets = emptySets.map((_, i) =>
              detail.sets[i] ? [detail.sets[i][0] ?? '', detail.sets[i][1] ?? ''] : ['', '']
            );
            setSets(loadedSets);
            setWalkover(false);
            validScore = true;
          } else {
            // sets 为空数组 → 视为无效数据
            setSets(emptySets);
            setWalkover(false);
            validScore = false;
          }
        } catch (e) {
          setSets(emptySets);
          setWalkover(false);
          validScore = false;
        }
      } else {
        setSets(emptySets);
        setWalkover(false);
        validScore = false;
      }

      setCourt(match.court || '');
      setReferee(match.referee_name || '');
      setNotes(match.notes || '');
      setHasExistingScore(validScore);
      // ✅ 关键修复：没有有效比分时，直接进入编辑模式
      setEditing(!readOnly && (startEditing || !validScore));
    }
  }, [show, match, bestOfSets, readOnly, startEditing]);

  useEffect(()=>{
    if(!show||!match)return;
    const controller=new AbortController();setInfo(null);
    axios.get(`/api/matches/${match.id}/detail`,{signal:controller.signal,params:internal?{internal:1}:undefined,headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}})
      .then(({data})=>setInfo(data)).catch(()=>{});
    return ()=>controller.abort();
  },[show,match?.id,internal]);

  const handleSetChange = (setIndex, playerIdx, value) => {
    const newSets = sets.map(pair=>pair.slice());
    newSets[setIndex][playerIdx] = value;setError('');
    setSets(newSets);
  };

  const submit = async () => {
    if(saving)return;
    setError('');
    const checked=walkover&&walkoverType==='wo'?checkScore([],scoringConfig,true,winnerWalkover):checkScore(sets,{...scoringConfig,bestOfSets,team:match.match_type==='team'},walkover,winnerWalkover);
    if(checked.error){setError(checked.error);return;}
    let scoreDetail;
    if (walkover) {
      const setsData = walkoverType==='ret'?sets.filter(s => s[0] !== '' || s[1] !== ''):[];
      scoreDetail = JSON.stringify({
        walkover: true,
        winnerWalkover,
        walkoverType,
        sets: setsData.length > 0 ? setsData : undefined
      });
    } else if (isMatchTiebreak) {
      scoreDetail = JSON.stringify({
        format: 'match_tiebreak',
        score: [sets[0][0], sets[0][1]],
        target: scoringConfig.target || 10,
        winBy: scoringConfig.winBy || 2
      });
    } else {
      scoreDetail = JSON.stringify({ sets: sets.filter(s => s[0] !== '' || s[1] !== '') });
    }

    setSaving(true);
    try {
      const payload = {
        score_detail: scoreDetail,
        court: court || null,
        referee_name: referee || null,
        notes: notes || null,
        status: 'finished',
        walkover_type: walkover ? walkoverType : null
      };
      if (saveResult) {
        const response=await saveResult(payload);
        if (response?.data?.qualificationReset) {
          alert('比分已更正。小组排名发生变化，原淘汰签表已撤回，请到「对阵与签表」重新确认小组出线。');
        }
      } else await axios.put(`/api/matches/${match.id}`, payload, {headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || '保存失败，输入已保留，请重试。');
    } finally {setSaving(false);}
  };

  const clearScore = async () => {
    if(saving)return;
    if (!window.confirm('确定清空该场比赛的所有比分和录入信息吗？此操作不可恢复。')) return;
    setSaving(true);
    try {
      const payload = {
        score_detail: null,
        court: null,
        referee_name: null,
        notes: null,
        status: 'scheduled',
        walkover_type: null
      };
      if (saveResult) await saveResult(payload);
      else await axios.put(`/api/matches/${match.id}`,payload,{headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || '清空失败');
    } finally {setSaving(false);}
  };

  const mode=!walkover?'normal':walkoverType;
  const names=[1,2].map(i=>seededName(match[`player${i}_name`],match[`player${i}_seed`],match[`player${i}_original_seed`]));
  const hasInput=sets.some(p=>p.some(v=>String(v)!==''));
  const checked=mode==='wo'?checkScore([],scoringConfig,true,winnerWalkover):checkScore(sets,{...scoringConfig,bestOfSets,team:match.match_type==='team'},walkover,winnerWalkover);

  return (
    <Modal
      show={show}
      onHide={saving?undefined:onHide}
      size="lg"
      dialogClassName="score-entry-dialog"
      centered
      contentClassName={editing?"score-entry-modal is-editing":"score-entry-modal"}
    >
      <Modal.Header closeButton={!saving} className="border-0 pb-0">
        <Modal.Title className="fw-bold" style={{ color: '#7B1FA2' }}>
          {editing ? hasExistingScore?'更正比赛结果':'录入比赛结果' : '比赛详情'}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body className="pt-2">
        {!editing ? (
          <MatchDetails match={match} matchId={detailMatchId ?? match.id} onNavigate={setDetailMatchId}
            scoringConfig={scoringConfig} internal={internal} notes={notes} />
        ) : (
          <>
            <div className="score-entry-context">{[match.match_number&&`#${match.match_number}`,info?.event||match.event,info?.group_name||info?.round_name||match.stage].filter(Boolean).join(' · ')}</div>
            <div className="score-entry-rule">{isMatchTiebreak?`Tie-Break · 先到 ${scoringConfig.target||10} 分`: `${bestOfSets===1?'一盘制':bestOfSets===3?'三盘两胜':'五盘三胜'} · 每盘 ${scoringConfig.gamesPerSet||6} 局`}</div>
            <fieldset disabled={saving} className="score-entry-fieldset">
              <legend>结束方式</legend>
              <div className="score-entry-modes" role="group" aria-label="结束方式">{[['normal','正常完赛'],['wo','弃权 W/O'],['ret','退赛 RET']].map(([value,label])=><button type="button" key={value} aria-pressed={mode===value} onClick={()=>{setWalkover(value!=='normal');if(value!=='normal')setWalkoverType(value);setError('');}}>{label}</button>)}</div>
              <div className="score-entry-workspace">
                <div className="score-entry-party">
                  {walkover?<><span className="score-entry-label">选择{walkoverType==='wo'?'弃权方':'退赛方'}</span><div className="score-entry-parties">{names.map((name,i)=><button type="button" key={i} aria-pressed={winnerWalkover===2-i} onClick={()=>{setWinnerWalkover(2-i);setError('');}}><strong>{name}</strong><small>{winnerWalkover===2-i?(walkoverType==='wo'?'弃权':'退赛'):'选择此方'}</small></button>)}</div></>:<p>按双方姓名逐盘填写比分，系统自动判断胜者。</p>}
                </div>
                {mode==='wo'?<div className="score-entry-wo"><span>W/O</span><strong>本场无需录入比分</strong><p>选择弃权方后，对方将获胜。已输入的比分草稿保留，但不会随 W/O 提交。</p></div>:<div className="score-entry-board"><table aria-label="录入比分"><thead><tr><th>参赛选手</th>{sets.map((_,i)=><th key={i}>{isMatchTiebreak?'Tie-Break':scoringConfig.decidingSet?.mode==='super_tiebreak'&&i===bestOfSets-1?'决胜抢十':`第 ${i+1} 盘`}</th>)}</tr></thead><tbody>{names.map((name,player)=><tr key={player}><th scope="row"><strong>{name}</strong>{(info||match)[`player${player+1}_college`]&&<small>{(info||match)[`player${player+1}_college`]}</small>}</th>{sets.map((pair,i)=><td key={i}><input aria-label={`${name} 第 ${i+1} 盘比分`} inputMode="numeric" type="text" maxLength={8} className="whu-set-score" value={pair[player]} placeholder="—" onChange={e=>handleSetChange(i,player,e.target.value.trim())}/></td>)}</tr>)}</tbody></table><p className="score-entry-hint">{mode==='ret'?'保留退赛时的实际比分，允许未完成盘；尚无比分可留空。':'抢七小分可按 7(5) 格式填写；未进行的盘留空。'}</p></div>}
              </div>
              <div className={`score-entry-preview ${checked.side?'is-ready':''}`} aria-live="polite">{checked.side?<><strong>{names[checked.side-1]} {mode==='wo'?'获胜 W/O':'获胜'}</strong><span>{mode==='ret'?`${names[2-checked.side]} RET. · `:''}{mode!=='wo'&&sets.filter(p=>p.some(v=>String(v)!=='')).map(p=>p.join('–')).join('，')}</span></>:<span>{walkover?'请先选择弃权方或退赛方':'填写完整比分后显示赛果预览'}</span>}</div>
              {error&&<p role="alert" className="score-entry-error">{error}</p>}
              {!error&&hasInput&&checked.error&&<p className="score-entry-validation">{checked.error}</p>}
              <details className="score-entry-info"><summary>比赛信息 · 场地、裁判与备注</summary><div className="score-entry-info-fields"><Form.Group controlId="score-court"><Form.Label>场地</Form.Label><Form.Control value={court} onChange={e=>setCourt(e.target.value)} placeholder="如 1号场"/></Form.Group><Form.Group controlId="score-referee"><Form.Label>裁判</Form.Label><Form.Control value={referee} onChange={e=>setReferee(e.target.value)} placeholder="裁判姓名"/></Form.Group></div><Form.Group controlId="score-notes"><Form.Label>内部备注</Form.Label><Form.Control as="textarea" rows={2} value={notes} onChange={e=>setNotes(e.target.value)}/></Form.Group></details>
            </fieldset>
          </>
        )}
      </Modal.Body>
      <Modal.Footer className="border-0 pt-0">
        {editing ? (
          <>
            {hasExistingScore && allowClear && (
              <Button variant="outline-danger" disabled={saving} onClick={clearScore} className="rounded-3 px-4 me-auto">
                清空比分
              </Button>
            )}
            <Button variant="light" disabled={saving} onClick={()=>hasExistingScore?setEditing(false):onHide()} className="rounded-3 px-4">取消</Button>
            <Button variant="primary" disabled={saving} onClick={submit} className="rounded-3 px-4">{saving?<><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>保存中…</>:hasExistingScore?'保存更正':'保存比分'}</Button>
          </>
        ) : (
          <>
            <Button variant="light" onClick={onHide} className="rounded-3 px-4">关闭</Button>
            {!readOnly && detailMatchId===match.id && <Button variant="warning" onClick={() => setEditing(true)} className="rounded-3 px-4">编辑</Button>}
          </>
        )}
      </Modal.Footer>
    </Modal>
  );
}
