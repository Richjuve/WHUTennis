import React, {useRef,useState} from 'react';
import axios from 'axios';

export default function RosterImport({event,config,onImported,onBusyChange}) {
  const input=useRef();
  const [file,setFile]=useState(null);
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  async function download() {
    try {
      const {data}=await axios.get(`/api/entries/template/${event.id}`,{...config(),responseType:'blob'});
      const url=URL.createObjectURL(data);
      const link=document.createElement('a');
      link.href=url; link.download=`${event.name}-报名模板.xlsx`; link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {setResult({error:'模板下载失败，请重新登录或刷新。'});}
  }
  async function upload(selected,mode) {
    setBusy(true);onBusyChange?.(true);setResult(null);
    const data=new FormData();
    data.append('file',selected); data.append('event_id',event.id); data.append('mode',mode);
    try {
      const response=await axios.post('/api/entries/import',data,config());
      setResult(response.data);
      if (mode==='commit') await onImported(response.data);
    } catch(error) {
      setResult(error.response?.data || {error:'上传失败，请重试。'});
    } finally {setBusy(false);onBusyChange?.(false);}
  }
  const unit=event.event_type==='open_doubles'?'每行一组固定双打':event.event_type==='team'?'每行一名队员，按学院建队':'每行一名选手';
  return <div className="roster-import">
    <p className="small text-muted my-2">{unit}。姓名、学号、性别、学院必填，电话选填。导入会匹配选手档案、登记本届赛事并完成本项目报名。请保留模板的“填写说明”页。</p>
    <div className="d-flex flex-wrap gap-2 align-items-center">
      <button type="button" className="btn btn-sm btn-outline-primary" onClick={download} disabled={busy}>下载本项目模板</button>
      <input ref={input} hidden type="file" accept=".xlsx" onChange={e=>{
        const selected=e.target.files?.[0];
        e.target.value='';
        if (selected) {setFile(selected); upload(selected,'preview');}
      }}/>
      <button type="button" className="btn btn-sm btn-primary" onClick={()=>input.current.click()} disabled={busy}>{busy?'处理中…':'上传并预检'}</button>
      {file && <span className="small text-break">{file.name}</span>}
    </div>
    {result && <div className={`alert mt-3 mb-0 ${result.error?'alert-warning':'alert-success'}`} role="status">
      {result.error || result.message}
      {result.issues?.length>0 && <ul className="mb-0 mt-1">{result.issues.map(issue=><li key={issue}>{issue}</li>)}</ul>}
      {result.skippedNames?.length>0 && <details className="mt-1"><summary>查看已登记记录</summary><ul className="mb-0">{result.skippedNames.map(name=><li key={name}>{name}</li>)}</ul></details>}
      {result.preview && result.createdCount>0 && <div className="mt-2"><button type="button" className="btn btn-sm btn-success" disabled={busy} onClick={()=>upload(file,'commit')}>确认导入到{event.name}</button></div>}
    </div>}
  </div>;
}
