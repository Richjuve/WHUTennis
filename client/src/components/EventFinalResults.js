import React, {useState} from 'react';
import {Modal} from 'react-bootstrap';
import axios from 'axios';

const auth=()=>({headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
const localTime=value=>value ? new Intl.DateTimeFormat('zh-CN',{
  timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
}).format(new Date(value.replace(' ','T')+'Z')) : '';

export default function EventFinalResults({events,admin,onChanged}) {
  const [preview,setPreview]=useState(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(null);
  const [busy,setBusy]=useState(false);

  async function inspect(event) {
    setError('');
    setLoading(event.id);
    try {
      const {data}=await axios.get(`/api/events/${event.id}/results-status`,auth());
      setPreview(data);
    } catch(err) {setError(err.response?.data?.error || '最终成绩读取失败，请重试。');}
    finally {setLoading(null);}
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await axios.post(`/api/events/${preview.event.id}/results/${preview.event.results_locked?'unlock':'confirm'}`,
        {previous:preview.revision},auth());
      setPreview(null);
      await onChanged();
    } catch(err) {setError(err.response?.data?.error || '保存失败，请重新查看项目成绩。');}
    finally {setBusy(false);}
  }

  if (!events.length) return null;
  return <section className="event-final-results mb-3" aria-label="项目最终成绩">
    <h3 className="h6 mb-2">项目最终成绩</h3>
    {events.map(event=><div key={event.id} className="event-final-row">
      <strong>{event.name}</strong>
      <span className="small text-muted">{event.results_locked ? '最终成绩已确认' : '尚未确认'}</span>
      {admin && <button type="button" className="btn btn-sm btn-outline-primary ms-auto" disabled={loading!==null}
        onClick={()=>inspect(event)}>{loading===event.id?'正在读取…':event.results_locked?'解锁成绩':'确认最终成绩'}</button>}
    </div>)}
    {error && !preview && <p role="alert" className="alert alert-warning mt-2 mb-0">{error}</p>}
    {preview && <Modal show centered scrollable onHide={busy?undefined:()=>{setPreview(null);setError('');}}
      dialogClassName="tournament-builder management-dialog">
      <Modal.Header closeButton={!busy}><Modal.Title as="h2">
        {preview.event.results_locked?'解锁成绩':'确认最终成绩'} · {preview.event.name}
      </Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <p role="alert" className="alert alert-warning">{error}</p>}
        {preview.event.results_locked ?
          <p>解锁后管理员可以更正已完成的成绩，工作人员可以继续录入未完成的场次。更正完毕后可再次确认最终成绩。</p> :
          <p>确认后该项目的成绩、排名和签表将锁定。后续更正需要管理员先解锁。</p>}
        {!preview.event.results_locked && preview.blockers.length>0 && <div className="alert alert-warning">
          <p className="fw-semibold mb-1">请先完成以下事项</p>
          <ul className="mb-0">{preview.blockers.map(item=><li key={item}>{item}</li>)}</ul>
        </div>}
        {preview.placings.map((placing,index)=><div className="mb-3" key={index}>
          <h3 className="h6">{placing.stage}</h3>
          <dl className="row mb-0">
            <dt className="col-3">冠军</dt><dd className="col-9">{placing.champion}</dd>
            <dt className="col-3">亚军</dt><dd className="col-9">{placing.runnerUp}</dd>
            {placing.third && <><dt className="col-3">季军</dt><dd className="col-9">{placing.third}</dd></>}
          </dl>
        </div>)}
        {preview.rankings.length>0 && <details className="mb-3">
          <summary className="fw-semibold">小组最终排名</summary>
          {preview.rankings.map((ranking,index)=><div key={index} className="mt-2">
            <h3 className="h6">{ranking.stage} · {ranking.group}</h3>
            <ol>{ranking.rows.map(row=><li key={row.rank}>{row.name}</li>)}</ol>
          </div>)}
        </details>}
        {preview.logs.length>0 && <div className="event-final-history">
          <h3 className="h6">操作记录</h3>
          <ul className="list-unstyled small text-muted mb-0">
            {preview.logs.map(log=><li key={log.id}>{localTime(log.created_at)} · {log.operator_name} · {log.action==='confirm'?'确认最终成绩':'解锁成绩'}</li>)}
          </ul>
        </div>}
      </Modal.Body>
      <Modal.Footer>
        <button type="button" className="tb-button management-secondary" disabled={busy} onClick={()=>{setPreview(null);setError('');}}>取消</button>
        <button type="button" className="tb-button tb-button-primary"
          disabled={busy || (!preview.event.results_locked && preview.blockers.length>0)} onClick={submit}>
          {busy?'正在保存…':preview.event.results_locked?'确认解锁':'确认最终成绩'}
        </button>
      </Modal.Footer>
    </Modal>}
  </section>;
}
