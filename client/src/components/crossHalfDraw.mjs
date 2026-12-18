// Used by both the preview and the server when generating the fixed draw.
function supportsFixedCross(groupCount) {
  return Number.isInteger(groupCount) && groupCount>=2 && groupCount<=64 &&
    (groupCount & (groupCount-1))===0;
}

function fixedCrossOrder(groups) {
  const letters=Array.from({length:groups.length},(_,index)=>String.fromCharCode(65+index));
  const named=groups.length<=26 ? letters.map(letter=>groups.find(group=>
    String(group.name || '').trim().replace(/\s*组$/,'').toUpperCase()===letter)) : [];
  const ordered=named.length && named.every(Boolean) ? named : groups;
  const half=groups.length/2;
  const offset=Math.floor(half/2);
  const pairs=ordered.slice(0,half).map((group,index)=>[group,ordered[half+(index+offset)%half]]);
  const upper=pairs.flatMap(([a,b])=>[a.rows[0].id,b.rows[1].id]);
  const lower=pairs.slice().reverse().flatMap(([a,b])=>[b.rows[0].id,a.rows[1].id]);
  return [...upper,...lower];
}

// One published 32-draw skeleton. Consecutive numbers here are separate
// first-round matches. Each winner plays a runner-up from the other half.
const seedSlots32 = [1,16,9,8,4,13,12,5,6,11,14,3,7,10,15,2];

function seededCrossDraw(groups) {
  const seedValue = group => {
    const seed=Number(group.rows[0].seed);
    return Number.isSafeInteger(seed) && seed>0 ? seed : Infinity;
  };
  const prioritized=groups.slice().sort((a,b)=>seedValue(a)-seedValue(b));
  const ordered=seedSlots32.map(seed=>prioritized[seed-1]);
  const upper=ordered.slice(0,8), lower=ordered.slice(8);
  const seedByEntry=new Map(prioritized.map((group,index)=>[group.rows[0].id,index+1]));
  // Pair the halves in reverse order, avoiding a group rematch before the final.
  const slots=[
    ...upper.flatMap((group,i)=>[group.rows[0].id,lower[7-i].rows[1].id]),
    ...lower.flatMap((group,i)=>[group.rows[0].id,upper[7-i].rows[1].id])
  ];
  return {slots,seedByEntry};
}

export {supportsFixedCross,fixedCrossOrder,seededCrossDraw};
