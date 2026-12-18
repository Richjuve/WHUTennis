import React,{useEffect,useRef,useState} from 'react';
import './RefreshButton.css';
export default function RefreshButton({onRefresh,disabled=false,label='刷新数据'}) {
  const [state,setState]=useState('idle');const running=useRef(false),timer=useRef(),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;clearTimeout(timer.current);};},[]);
  const feedback={idle:label,loading:'正在刷新',success:'已更新',error:'刷新失败，点击重试'}[state];
  async function refresh(){
    if(running.current)return;running.current=true;clearTimeout(timer.current);setState('loading');
    try {await onRefresh();if(mounted.current)setState('success');}
    catch {if(mounted.current)setState('error');}
    finally {running.current=false;if(mounted.current)timer.current=setTimeout(()=>setState('idle'),2000);}
  }
  return <span className="whu-refresh-control"><button type="button" className={`whu-refresh-icon is-${state}`} disabled={disabled||state==='loading'} aria-label={feedback} title={feedback} aria-busy={state==='loading'} onClick={refresh}>
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {state==='success'?<path d="m5 12 4 4L19 6"/>:state==='error'?<><path d="M12 5v9"/><path d="M12 18h.01"/></>:<><path d="M20 7v5h-5"/><path d="M4 17v-5h5"/><path d="M5.3 8a7 7 0 0 1 11.5-2L20 9M4 15l3.2 3A7 7 0 0 0 18.7 16"/></>}
    </svg>
  </button><span className="visually-hidden" role="status" aria-live="polite">{state==='idle'?'':feedback}</span></span>;
}
