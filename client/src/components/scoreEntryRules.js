export function checkScore(sets,config={},special=false,winner=null) {
  if(special && ![1,2].includes(winner))return {error:'请先选择弃权方或退赛方。'};
  const filled=sets.filter(pair=>pair.some(v=>String(v)!==''));
  if(!filled.length)return special?{side:winner}:{error:'请填写双方比分。'};
  const wins=[0,0],needed=Math.ceil((config.bestOfSets||3)/2);
  const tb=(a,b,target)=>Math.max(a,b)>=target && Math.max(a,b)===Math.max(target,Math.min(a,b)+2);
  for(let i=0;i<sets.length;i++){
    const pair=sets[i];if(pair.every(v=>String(v)==='')){if(sets.slice(i+1).some(p=>p.some(v=>String(v)!=='')))return {error:'请按顺序录入，不要跳过中间的盘。'};continue;}
    if(!pair.every(v=>/^\d{1,3}(?:\(\d{1,3}\))?$/.test(String(v))))return {error:`第 ${i+1} 盘请完整填写双方非负整数比分；抢七小分可写为 7(5)。`};
    const [a,b]=pair.map(v=>parseInt(v,10));
    if(special)continue;
    if(Math.max(...wins)>=needed)return {error:'比赛已决出胜者，请移除后续盘分。'};
    if(config.format==='match_tiebreak'){
      if(!tb(a,b,Number(config.target||10)))return {error:`Tie-Break 需达到 ${config.target||10} 分并净胜 2 分。`};
      return {side:a>b?1:2};
    }
    const deciding=config.decidingSet?.mode==='super_tiebreak' && needed>1 && wins.every(w=>w===needed-1);
    const n=Number(config.gamesPerSet||6),trigger=n===4?3:n;
    const valid=config.team ? Math.max(a,b)===2 && Math.min(a,b)<2 : deciding?tb(a,b,config.decidingSet.target||10):
      Math.max(a,b)===Math.max(n,Math.min(a,b)+2)&&(config.setTiebreak?.enabled===false||Math.min(a,b)<trigger)||
      config.setTiebreak?.enabled!==false&&Math.max(a,b)===trigger+1&&Math.min(a,b)===trigger;
    if(!valid)return {error:`第 ${i+1} 盘尚未结束，或比分不符合本场赛制。`};
    wins[a>b?0:1]++;
  }
  if(special)return {side:winner};
  return Math.max(...wins)===needed?{side:wins[0]>wins[1]?1:2}:{error:'尚未达到获胜所需盘数。'};
}
