import {useEffect,useState} from 'react';

const tabs=['entries','stages','schedule','results'];
const valid=value=>tabs.includes(value);
export default function useWorkspaceTab(userId,tournamentId,requestedView) {
  const key=userId && tournamentId ? `whu.workspace.tab.${userId}.${tournamentId}` : null;
  const context=JSON.stringify([key,requestedView]);
  const read=()=>{
    if(valid(requestedView))return requestedView;
    try {const saved=key && localStorage.getItem(key);if(valid(saved))return saved;} catch {}
    return 'entries';
  };
  const [selection,setSelection]=useState(()=>({context,tab:read()}));
  const tab=selection.context===context ? selection.tab : read();
  useEffect(()=>{
    if(!key)return;
    try {localStorage.setItem(key,tab==='ties'?'entries':tab);} catch {}
  },[key,tab]);
  const select=value=>{
    if(valid(value)||value==='ties')setSelection({context,tab:value});
  };
  return [tab,select];
}
