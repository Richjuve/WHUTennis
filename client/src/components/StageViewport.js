import React,{useLayoutEffect,useRef} from 'react';

// A stable-height pane avoids moving the document when stages have different lengths.
export default function StageViewport({storageKey,stageId,label,children}) {
  const viewport=useRef(null);
  const content=useRef(null);

  useLayoutEffect(()=>{
    const pane=viewport.current;
    const saved=Number(sessionStorage.getItem(storageKey));
    const target=Number.isFinite(saved) && saved>0 ? saved : 0;
    let restoring=true;
    let frame;
    const save=()=>sessionStorage.setItem(storageKey,String(pane.scrollTop));
    const restore=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        if (!restoring) return;
        const maximum=Math.max(0,pane.scrollHeight-pane.clientHeight);
        pane.scrollTop=Math.min(target,maximum);
        if (maximum>=target) restoring=false;
      });
    };
    const interact=()=>{
      restoring=false;
      save();
    };
    const scroll=()=>{if (!restoring) save();};
    pane.addEventListener('scroll',scroll,{passive:true});
    pane.addEventListener('wheel',interact,{passive:true});
    pane.addEventListener('touchstart',interact,{passive:true});
    pane.addEventListener('pointerdown',interact);
    pane.addEventListener('keydown',interact);
    const observer=new ResizeObserver(restore);
    observer.observe(content.current);
    restore();
    return ()=>{
      cancelAnimationFrame(frame);
      observer.disconnect();
      pane.removeEventListener('scroll',scroll);
      pane.removeEventListener('wheel',interact);
      pane.removeEventListener('touchstart',interact);
      pane.removeEventListener('pointerdown',interact);
      pane.removeEventListener('keydown',interact);
      if (!restoring) save();
    };
  },[storageKey]);

  return <section ref={viewport} id={`stage-panel-${stageId}`} role="tabpanel"
    aria-labelledby={`stage-tab-${stageId}`} aria-label={label} tabIndex={0}
    className="stage-viewport">
    <div ref={content} className="stage-viewport-content">{children}</div>
  </section>;
}
