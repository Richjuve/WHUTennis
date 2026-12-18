import RefreshButton from './RefreshButton';
import {seededName} from './playerLabel';
import React,{useCallback,useEffect,useState} from 'react';
import axios from 'axios';
import {Modal,Form,Button} from 'react-bootstrap';
import './ScheduleBoard.css';

const config = () => ({headers:{Authorization:`Bearer ${localStorage.getItem('token')}`}});
export const chinaDate = () => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
const pairing = m => `${seededName(m.side_a || '待定',m.seed_a,m.original_seed_a)} · ${seededName(m.side_b || '待定',m.seed_b,m.original_seed_b)}`;
const venueSuggestions = ['信息学部','桂园','工学部'];

function ScheduleEditor({row,date,busy,error,onClose,onSave,onRemove}) {
  const [details,setDetails]=useState({
    date:row.starts_at?.slice(0,10) || date || chinaDate(),
    start:row.starts_at?.slice(11) || '', end:row.ends_at?.slice(11) || '',
    venue:row.venue || '', court:row.court || row.prior_court || '', referee:row.referee || row.prior_referee || '',
    published:!!row.published
  });
  function field(id,label,type='text',options={}) {
    return <Form.Group controlId={`schedule-${id}`} className="mb-2">
      <Form.Label>{label}</Form.Label>
      <Form.Control {...options} type={type} value={details[id]} onChange={e=>setDetails({...details,[id]:e.target.value})}/>
    </Form.Group>;
  }
  function submit(e) {
    e.preventDefault();
    onSave({
      starts_at:details.date+'T'+details.start,ends_at:details.date+'T'+details.end,
      venue:details.venue,court:details.court,referee:details.referee,published:details.published
    });
  }
  return <Modal show onHide={busy?undefined:onClose} centered>
    <Form onSubmit={submit}>
      <Modal.Header closeButton={!busy}><Modal.Title>{row.starts_at?'调整赛程':'安排比赛'}</Modal.Title></Modal.Header>
      <Modal.Body>
        <p className="fw-semibold mb-1">{pairing(row)}</p>
        <p className="text-muted small">#{row.match_number} · {row.event || '历史项目'} · {row.stage}</p>
        {error && <div className="alert alert-warning" role="alert">{error}</div>}
        <fieldset disabled={busy}>
          {field('date','比赛日期（北京时间）','date',{required:true})}
          <div className="schedule-fields">
            {field('start','开赛时间','time',{required:true})}
            {field('end','预计结束','time',{required:true})}
            {field('venue','场区','text',{required:true,list:'schedule-venues',placeholder:'如 桂园'})}
            {field('court','球场','text',{required:true,placeholder:'如 1号场'})}
          </div>
          <datalist id="schedule-venues">{venueSuggestions.map(venue=><option value={venue} key={venue}/>)}</datalist>
          {field('referee','裁判（选填）')}
          <Form.Check id="schedule-publish" label="向选手公布这场赛程" checked={details.published}
            onChange={e=>setDetails({...details,published:e.target.checked})}/>
          {row.published && !details.published && <p className="small text-muted mt-1 mb-0">保存为草稿后，这场赛程会从公开页面撤下。</p>}
        </fieldset>
      </Modal.Body>
      <Modal.Footer>
        {row.starts_at && <Button className="me-auto" variant="outline-danger" disabled={busy} onClick={()=>window.confirm('撤下该场的时间和场地？') && onRemove()}>撤下赛程</Button>}
        <Button variant="secondary" disabled={busy} onClick={onClose}>取消</Button>
        <Button type="submit" disabled={busy}>{busy?'正在保存…':details.published?'保存并公布':'保存草稿'}</Button>
      </Modal.Footer>
    </Form>
  </Modal>;
}

export default function ScheduleBoard({tournamentId,eventId,manage=false}) {
  const endpoint=`/api/schedule/${tournamentId}`;
  const [rows,setRows]=useState(null), [error,setError]=useState('');
  const [date,setDate]=useState(''), [status,setStatus]=useState(manage?'unscheduled':'scheduled');
  const [project,setProject]=useState(eventId || ''), [venue,setVenue]=useState(''), [query,setQuery]=useState('');
  const [editing,setEditing]=useState(null), [editError,setEditError]=useState(''), [busy,setBusy]=useState(false);
  const load=useCallback(async(reportFailure=false)=>{
    try {
      const {data}=await axios.get(manage?endpoint:endpoint+'/public',manage?config():undefined);
      setRows(Array.isArray(data)?data:[]);
      setError('');
    } catch(e) {
      if (!manage && e.response?.status===404) setRows([]);
      else {setError('赛程读取失败，请刷新重试。');if(reportFailure)throw e;}
    }
  },[endpoint,manage]);
  useEffect(()=>{load();},[load]);

  async function save(details) {
    setBusy(true); setEditError('');
    try {
      const url=endpoint+'/'+editing.id;
      if (details) await axios.put(url,details,config());
      else await axios.delete(url,config());
      setStatus(details?'scheduled':'unscheduled');
      setDate(details?.starts_at.slice(0,10) || '');
      setVenue('');
      setEditing(null);
      await load();
    } catch(e) {setEditError(e.response?.data?.error || '保存失败，请刷新后重试。');}
    finally {setBusy(false);}
  }

  const schedule=rows || [];
  const dates=[...new Set(schedule.map(m=>m.starts_at?.slice(0,10)).filter(Boolean))];
  const projects=[...new Map(schedule.map(m=>[String(m.event_id || 'legacy'),m.event || '历史阶段']))];
  const scoped=project ? schedule.filter(m=>String(m.event_id || 'legacy')===project) : schedule;
  const venues=[...new Set(schedule.map(m=>m.venue).filter(Boolean))];
  const visible=scoped.filter(m=>{
    if (!`${pairing(m)} #${m.match_number}`.toLowerCase().includes(query.trim().toLowerCase())) return false;
    if (manage && status==='unscheduled') return !m.starts_at && m.status!=='finished';
    if (manage && status==='draft') return m.starts_at && !m.published && (!date || m.starts_at.startsWith(date)) && (!venue || m.venue===venue);
    return m.starts_at && (!date || m.starts_at.startsWith(date)) && (!venue || m.venue===venue);
  });
  const sections = manage && status==='unscheduled' ? [{title:'待排比赛',items:visible}] :
    [...new Set(visible.map(m=>m.starts_at.slice(0,10)))].map(day=>({title:day,items:visible.filter(m=>m.starts_at.startsWith(day))}));

  return <section className={`schedule-board ${manage?'tb-panel':''}`}>
    <header className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
      <div><h3 className="mb-1">赛程与场地</h3><small className="text-muted">北京时间</small></div>
      <RefreshButton label="刷新赛程与场地" disabled={busy} onRefresh={()=>load(true)} />
    </header>
    {error && <p role="alert" className="alert alert-warning">{error}</p>}
    {manage && <div className="schedule-tabs mb-3" role="group" aria-label="排赛状态">
      {[
        ['scheduled','已排',scoped.filter(m=>m.starts_at).length],
        ['unscheduled','待排',scoped.filter(m=>!m.starts_at && m.status!=='finished').length],
        ['draft','草稿',scoped.filter(m=>m.starts_at && !m.published).length]
      ].map(([value,label,n])=><button type="button" key={value} aria-pressed={status===value}
        className={`btn btn-sm ${status===value?'btn-primary':'btn-outline-secondary'}`}
        onClick={()=>{setStatus(value);setDate('');setVenue('');}}>{label} · {n}</button>)}
    </div>}
    {(manage || schedule.length>0) && <div className="schedule-filters mb-3">
      <Form.Select aria-label="项目" value={project} onChange={e=>setProject(e.target.value)}>
        <option value="">全部项目</option>{project && !projects.some(([id])=>id===project) && <option value={project}>当前项目（暂无对阵）</option>}{projects.map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </Form.Select>
      {status!=='unscheduled' && <>
        <Form.Select aria-label="日期" value={date} onChange={e=>setDate(e.target.value)}>
          <option value="">全部日期</option>{dates.map(d=><option key={d}>{d}</option>)}
        </Form.Select>
        <Form.Select aria-label="场区" value={venue} onChange={e=>setVenue(e.target.value)}>
          <option value="">全部场区</option>{venues.map(v=><option key={v}>{v}</option>)}
        </Form.Select>
      </>}
      <Form.Control aria-label="搜索比赛" placeholder="搜索选手或比赛编号" value={query} onChange={e=>setQuery(e.target.value)}/>
    </div>}
    {sections.map(section=><div key={section.title} className="mb-3">
      {!!section.items.length && <h4 className="schedule-date">{section.title}</h4>}
      {section.items.map(m=><article key={m.id} className="schedule-row">
        <div className="schedule-time"><strong>{m.starts_at?`${m.starts_at.slice(11)}–${m.ends_at.slice(11)}`:'待排'}</strong>
          <span>{m.venue ? `${m.venue} · ${m.court}` : m.prior_court ? `旧记录 · ${m.prior_court}` : ''}</span></div>
        <div className="schedule-match"><strong>{pairing(m)}</strong>
          <span>#{m.match_number} · {[m.event,m.stage,m.group_name].filter(Boolean).join(' · ')}</span></div>
        {manage && <div className="schedule-actions">
          <span>{m.starts_at?(m.published?'已公布':'草稿'):m.status==='finished'?'已完赛':''}{m.referee ? ` · ${m.referee}` : ''}</span>
          <Button size="sm" variant="outline-primary" disabled={!m.side_a || !m.side_b} onClick={()=>{setEditing(m);setEditError('');}}>
            {m.starts_at?'调整':m.side_a && m.side_b?'排赛':'等待签位'}
          </Button>
        </div>}
      </article>)}
    </div>)}
    {!visible.length && !error && <p className="text-muted mb-0">{!rows?'正在读取赛程…':!manage && !schedule.length?'暂无已公布的赛程。':
      manage && !schedule.length?'生成对阵后，可在此安排比赛。':'当前筛选下没有比赛。'}</p>}
    {editing && <ScheduleEditor row={editing} date={date} busy={busy} error={editError} onClose={()=>setEditing(null)} onSave={save} onRemove={()=>save(null)}/>}
  </section>;
}
