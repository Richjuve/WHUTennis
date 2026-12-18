import {seededName} from './playerLabel';
import {supportsFixedCross,fixedCrossOrder,seededCrossDraw} from './crossHalfDraw.mjs';
import React, {useId,useState} from 'react';

function groupPlace(name,rank) {
  const label=name.trim().replace(/\s*组$/,'');
  return /^[a-z]$/i.test(label) ? label.toUpperCase()+rank : `${name}第 ${rank} 名`;
}

// Match the draw generator: fill each half independently and insert its byes first.
function withByes(ids,capacity) {
  return ids.flatMap((id,index)=>index<capacity-ids.length ? [id,null] : [id]);
}

export default function GroupQualification({groups,targets,busy,onConfirm,qualification}) {
  const previewId=useId();
  const [requestedCount,setCount]=useState(qualification?.count || 2);
  const [target,setTarget]=useState(qualification ? String(qualification.id) : '');
  const [third,setThird]=useState(!!qualification?.third);
  const [crossover,setCrossover]=useState(qualification?.seededCross ? 'seeded' : qualification?.fixedCross ? 'across' : 'adjacent');
  const [preview,setPreview]=useState(false);
  const [customOrder,setCustomOrder]=useState(null);

  const maxCount=Math.min(...groups.map(group=>group.rows.length));
  const count=Math.min(requestedCount,maxCount);
  const total=count*groups.length;
  const finished=groups.filter(group=>group.complete).length;
  const pendingTie=groups.some(group=>!group.decided && group.rows.some(row=>row.tied));
  const validSize=total>=2 && total<=128;
  const eligible=finished===groups.length && !pendingTie && validSize;
  const selectedTarget=qualification || targets.find(stage=>String(stage.id)===target);
  const defaults=[[],[]];
  const names=new Map();
  groups.forEach((group,index)=>group.rows.slice(0,count).forEach((row,rank)=>{
    names.set(row.id,`${groupPlace(group.name,rank+1)} · ${seededName(row.name,row.seed)}`);
    defaults[count===1 ? 0 : (index+rank)%2].push(row.id);
  }));
  const canCross=count===2 && supportsFixedCross(groups.length);
  const canStay=groups.length>=4;
  const canSeededCross=count===2 && groups.length===16;
  const seededCross=canSeededCross && crossover==='seeded';
  const seeded=seededCross ? seededCrossDraw(groups) : null;
  if (seeded) {
    defaults[0]=seeded.slots.slice(0,16);
    defaults[1]=seeded.slots.slice(16);
    seeded.seedByEntry.forEach((seed,id)=>names.set(id,`${names.get(id)} [淘汰种子 ${seed}]`));
  }
  const fixedCross=canCross && (crossover==='across' || !canStay);
  if (fixedCross) {
    const slots=fixedCrossOrder(groups);
    defaults[0]=slots.slice(0,groups.length);
    defaults[1]=slots.slice(groups.length);
  }
  const defaultOrder=defaults.flat();
  const revision=JSON.stringify([count,crossover,groups.map(group=>group.revision)]);
  const order=customOrder?.revision===revision ? customOrder.ids : defaultOrder;
  const split=Math.ceil(order.length/2);
  const top=new Set(order.slice(0,split));
  const invalidPlacement=count>=2 && groups.some(group=>top.has(group.rows[0].id)===top.has(group.rows[1].id));
  const capacity=validSize ? 2**Math.ceil(Math.log2(total))/2 : 0;

  function swap(index,id) {
    const ids=order.slice();
    const other=ids.indexOf(id);
    if (other<0) return;
    [ids[index],ids[other]]=[ids[other],ids[index]];
    setCustomOrder({ids,revision});
  }

  return <section className="whu-qualify" aria-label="小组出线">
    <header className="whu-qualify-header">
      <h5>小组出线</h5>
      <span className="whu-qualify-status">已完赛 {finished} / {groups.length} 组</span>
    </header>
    <fieldset disabled={busy} className="whu-qualify-fields">
      <label>每组出线
        <select className="form-select" value={count} disabled={!maxCount} onChange={event=>{
          setCount(Number(event.target.value)); setCustomOrder(null);
        }}>
          {maxCount===0 && <option value={0}>暂无可出线选手</option>}
          {Array.from({length:maxCount},(_,i)=><option key={i+1} value={i+1}>前 {i+1} 名</option>)}
        </select>
      </label>
      <label>进入淘汰阶段
        <select className="form-select" value={selectedTarget ? String(selectedTarget.id) : ''} disabled={!!qualification} onChange={event=>setTarget(event.target.value)}>
          <option value="">{targets.length ? '请选择阶段' : '请先建立淘汰阶段'}</option>
          {(qualification ? [qualification] : targets).map(stage=><option key={stage.id} value={stage.id}>{stage.name}</option>)}
        </select>
      </label>
      <div className="whu-qualify-third">
        <label className="form-check form-switch">
          <input className="form-check-input" type="checkbox" disabled={total<4}
            checked={total>=4 && third} onChange={event=>setThird(event.target.checked)} /> 安排季军赛
        </label>
        {total<4 && <small>至少需要 4 个出线单位</small>}
      </div>
      {canCross && <label className="whu-qualify-crossover">首轮交叉方式
        <select className="form-select" value={seededCross?'seeded':fixedCross?'across':'adjacent'} onChange={event=>{
          setCrossover(event.target.value); setCustomOrder(null);
        }}>
          {canStay && <option value="adjacent">同半区交叉</option>}
          <option value="across">跨半区交叉</option>
          {canSeededCross && <option value="seeded">种子分档交叉</option>}
        </select>
        <small>{seededCross ? '按小组最终名次取前两名。组第一按原种子优先排序，其余按组序补齐；各组第二进入本组第一对面半区。' : fixedCross ? '两侧交叉配对，下半区按上半区的反向顺序排入对应对阵。'
          : `${groups[0].name}第 1 对 ${groups[1].name}第 2，各相邻组依次配对。`}</small>
      </label>}
    </fieldset>
    {preview && eligible && <div id={previewId} className="whu-qualify-preview">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <strong>首轮签位</strong>
        {customOrder?.revision===revision && <button type="button" className="btn btn-sm btn-outline-secondary"
          disabled={busy} onClick={()=>setCustomOrder(null)}>恢复所选规则</button>}
      </div>
      <p className="small mb-2">选择另一位选手即可交换签位。{count>=2 && '同组第 1、2 名须分处上下半区。'}{seededCross && '手动交换可能改变种子原有的分区。'}</p>
      <div className="whu-qualify-halves">
        {[order.slice(0,split),order.slice(split)].map((half,halfIndex)=>{
          const slots=withByes(half,capacity);
          const halfName=halfIndex===0?'上半区':'下半区';
          return <section key={halfName} className="whu-qualify-half">
            <h6>{halfName}</h6>
            {Array.from({length:slots.length/2},(_,index)=><div className="whu-qualify-pair" key={index}>
              <span className="small text-muted">第 {halfIndex*capacity/2+index+1} 场</span>
              {slots.slice(index*2,index*2+2).map((id,side)=>id===null
                ? <span className="whu-qualify-bye" key={side}>轮空</span>
                : <select className="form-select" key={side} value={id} disabled={busy}
                    aria-label={`${halfName}第 ${index+1} 场签位 ${side+1}`}
                    onChange={event=>swap(order.indexOf(id),Number(event.target.value))}>
                    {defaultOrder.map(candidate=><option value={candidate} key={candidate}>{names.get(candidate)}</option>)}
                  </select>)}
            </div>)}
          </section>;
        })}
      </div>
    </div>}
    <footer className="whu-qualify-footer">
      <div>
        <strong>预计出线 {total} 个参赛单位</strong>
        <small>确认后锁定小组成绩，并生成淘汰签表。</small>
      </div>
      <div className="whu-qualify-actions">
        <button type="button" className="btn btn-outline-primary" disabled={!eligible || busy}
          aria-expanded={preview && eligible} aria-controls={previewId}
          onClick={()=>setPreview(value=>!value)}>{preview && eligible?'收起签表':'预览签位'}</button>
        <button type="button" className="btn btn-primary" disabled={busy || !eligible || !selectedTarget || invalidPlacement}
          onClick={()=>onConfirm({count,target:selectedTarget.id,third:total>=4 && third,slots:order,fixedCross,seededCross,redraw:qualification?.revision,previous:groups.map(group=>group.revision)})}>
          {qualification?'重新生成淘汰签表':'确认出线并生成签表'}
        </button>
      </div>
      {(finished!==groups.length || pendingTie || !validSize || invalidPlacement) && <p className="whu-qualify-hint" role="status">
        {finished!==groups.length ? '全部小组完赛后可预览签表。' : pendingTie ? '请先到排名页确认同分次序。' : !validSize ? '淘汰签表需要 2–128 个参赛单位。' : '请调整签位，让同组第 1、2 名分处上下半区。'}
      </p>}
    </footer>
  </section>;
}
